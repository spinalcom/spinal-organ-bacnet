/*
 * Lecture des objets en lot : file parallèle (verrou par routeur MS/TP), relance, modes et Database_Revision.
 */
const assert = require("node:assert/strict");
const { test } = require("node:test");
const { Model } = require("spinal-core-connectorjs_type");
const { BACNET_VALUES_STATE } = require("spinal-model-bacnet");
const { SpinalBmsEndpoint, SpinalBmsEndpointGroup } = require("spinal-model-bmsnetwork");
const reader = require("../../dist/modules/SpinalObjectReader");
const { SpinalDevice } = require("../../dist/modules/SpinalDevice");
const BacnetUtilities = require("../../dist/utilities/BacnetUtilities").default;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function valueModel(mode) {
	const model = new Model();
	model.add_attr({ state: BACNET_VALUES_STATE.wait, progress: 0, sensor: [0, 1, 2] });
	if (mode) model.add_attr({ mode });
	model.changeState = (state) => model.state.set(state);
	return model;
}

function deviceNode({ endpoints = 0, revision } = {}) {
	const info = new Model();
	info.add_attr({ name: "dev" });
	if (revision !== undefined) info.add_attr({ databaseRevision: revision });
	const endpointNodes = Array.from({ length: endpoints }, () => ({}));
	const group = { getChildren: async (rel) => (rel[0] === SpinalBmsEndpoint.relationName ? endpointNodes : []) };
	return {
		info,
		getChildren: async (rel) => (rel[0] === SpinalBmsEndpointGroup.relationName ? (endpoints ? [group] : []) : []),
	};
}

const job = (deviceId, address, extra = {}) => ({ device: { deviceId, address, name: `D${deviceId}`, SADR: extra.SADR || "" }, node: deviceNode(extra), context: {}, model: valueModel(extra.mode) });

test("file : N lectures en parallèle, une seule à la fois derrière un même routeur MS/TP", async () => {
	let running = 0;
	let maxRunning = 0;
	const routerRunning = new Map();
	let maxSameRouter = 0;
	const queue = new reader.ObjectReadQueue(
		async (j) => {
			const key = reader.readLockKey(j.device);
			running++;
			routerRunning.set(key, (routerRunning.get(key) || 0) + 1);
			maxRunning = Math.max(maxRunning, running);
			maxSameRouter = Math.max(maxSameRouter, routerRunning.get("router:10.0.0.9") || 0);
			await sleep(30);
			running--;
			routerRunning.set(key, routerRunning.get(key) - 1);
			return "success";
		},
		{ concurrency: 3, heartbeatMs: 10 },
	);
	for (let i = 1; i <= 6; i++) queue.add(job(i, `10.0.0.${i}`));
	for (let i = 1; i <= 3; i++) queue.add(job(100 + i, "10.0.0.9", { SADR: { net: 5, adr: [i] } }));
	await queue.idle();
	assert.equal(maxRunning, 3);
	assert.equal(maxSameRouter, 1);
});

test("file : un échec est relancé une fois, en fin de file, puis marqué en erreur", async () => {
	const order = [];
	const queue = new reader.ObjectReadQueue(
		async (j, { retry, final }) => {
			order.push(`${j.device.deviceId}${retry ? "r" : ""}`);
			if (j.device.deviceId === 1) {
				assert.equal(final, retry);
				return "failed";
			}
			return "success";
		},
		{ concurrency: 1, heartbeatMs: 10 },
	);
	const failing = job(1, "10.0.0.1");
	queue.add(failing);
	queue.add(job(2, "10.0.0.2"));
	await queue.idle();
	assert.deepEqual(order, ["1", "2", "1r"]);
	assert.equal(failing.model.state.get(), BACNET_VALUES_STATE.error);
});

test("file : étape « queued » et battement de cœur publiés sur les demandes en attente", async () => {
	const queue = new reader.ObjectReadQueue(async () => (await sleep(60), "success"), { concurrency: 1, heartbeatMs: 15 });
	const first = job(1, "10.0.0.1");
	const second = job(2, "10.0.0.2");
	queue.add(first);
	queue.add(second);
	assert.equal(second.model.stage.get(), "queued");
	const beat = second.model.heartbeat.get();
	await sleep(40);
	assert.ok(second.model.heartbeat.get() > beat, "le battement de cœur avance pendant l'attente");
	await queue.idle();
});

test("modes : missing ignore les automates qui ont déjà des points", async () => {
	const j = job(1, "10.0.0.1", { endpoints: 3, mode: "missing" });
	assert.equal(await reader.processObjectReadJob({ ...j, attempt: 1 }, { retry: false, final: false }), "skipped");
	assert.equal(j.model.skipReason.get(), "hasPoints");
	assert.equal(j.model.state.get(), BACNET_VALUES_STATE.success);
});

test("modes : changed compare Database_Revision, lit si elle a changé et mémorise la nouvelle", async () => {
	const originalRead = BacnetUtilities._getPropertyValue;
	const originalCreate = SpinalDevice.prototype.createDeviceItemList;
	let revision = 7;
	let reads = 0;
	BacnetUtilities._getPropertyValue = async (address, sadr, objectId, prop) => (prop === 155 ? { database_revision: revision } : {});
	SpinalDevice.prototype.createDeviceItemList = async function (ctx, node, model) {
		reads++;
		model.changeState(BACNET_VALUES_STATE.success);
		return true;
	};
	try {
		const unchanged = job(1, "10.0.0.1", { endpoints: 2, revision: 7, mode: "changed" });
		assert.equal(await reader.processObjectReadJob({ ...unchanged, attempt: 1 }, { retry: false, final: false }), "skipped");
		assert.equal(unchanged.model.skipReason.get(), "unchanged");
		assert.equal(reads, 0);

		revision = 8;
		const changed = job(2, "10.0.0.2", { endpoints: 2, revision: 7, mode: "changed" });
		assert.equal(await reader.processObjectReadJob({ ...changed, attempt: 1 }, { retry: false, final: false }), "success");
		assert.equal(reads, 1);
		assert.equal(changed.node.info.databaseRevision.get(), 8, "nouvelle révision mémorisée");
		assert.ok(changed.node.info.objectsReadAt.get() > 0);

		const fresh = job(3, "10.0.0.3", { endpoints: 0, mode: "changed" });
		assert.equal(await reader.processObjectReadJob({ ...fresh, attempt: 1 }, { retry: false, final: false }), "success", "sans point : toujours lu");

		const forced = job(4, "10.0.0.4", { endpoints: 2, revision: 8 });
		assert.equal(await reader.processObjectReadJob({ ...forced, attempt: 1 }, { retry: false, final: false }), "success", "sans mode (anciennes interfaces) : relu");

		BacnetUtilities._getPropertyValue = async () => {
			throw new Error("unknown-property");
		};
		const noRevision = job(5, "10.0.0.5", { endpoints: 2, mode: "changed" });
		assert.equal(await reader.processObjectReadJob({ ...noRevision, attempt: 1 }, { retry: false, final: false }), "skipped");
		assert.equal(noRevision.model.skipReason.get(), "noRevision");
	} finally {
		BacnetUtilities._getPropertyValue = originalRead;
		SpinalDevice.prototype.createDeviceItemList = originalCreate;
	}
});

test("relance : lecture élément par élément avec un délai long, erreur publiée seulement à la dernière tentative", async () => {
	const originalCreate = SpinalDevice.prototype.createDeviceItemList;
	const calls = [];
	SpinalDevice.prototype.createDeviceItemList = async function (ctx, node, model, options) {
		calls.push(options);
		return false;
	};
	try {
		const j = job(1, "10.0.0.1");
		assert.equal(await reader.processObjectReadJob({ ...j, attempt: 1 }, { retry: false, final: false }), "failed");
		assert.equal(await reader.processObjectReadJob({ ...j, attempt: 2 }, { retry: true, final: true }), "failed");
		assert.deepEqual(
			calls.map((c) => [!!c.useFragment, !!c.timeoutMs, c.markErrorOnFailure]),
			[
				[false, false, false],
				[true, true, true],
			],
		);
	} finally {
		SpinalDevice.prototype.createDeviceItemList = originalCreate;
	}
});
