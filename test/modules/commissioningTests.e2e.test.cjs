/*
 * Analyse complète de commissioning de bout en bout : demandes déposées comme par le Studio → organ → vrai
 * processus de service BACnet → automates simulés. Lecture en direct et test d'écriture non intrusif.
 */
process.env.BACNET_SERVICE_KEY = process.env.BACNET_SERVICE_KEY || "cle-de-test-du-service-bacnet-0123456789"; // pas de clé créée dans le compte qui lance les tests
const assert = require("node:assert/strict");
const { test, before, after } = require("node:test");
const { spawn } = require("node:child_process");
const path = require("node:path");

const BacnetUtilities = require("../../dist/utilities/BacnetUtilities").default;
const { spinalPilot } = require("../../dist/modules/SpinalPilot");
const { writeCheck } = require("../../dist/utilities/commissioningTests");

const IPC_PORT = 47946;
const BACNET_PORT = 47947;
const SERVICE = "spinal_bacnet_service_commissioning_test";
const AI1 = { type: 0, instance: 1 };
const AO1 = { type: 1, instance: 1 }; // vanne, repli 35
const AV1 = { type: 2, instance: 1 }; // consigne, repli 21
const BO1 = { type: 4, instance: 1 }; // ventilateur, repli 1
const MV1 = { type: 19, instance: 1 }; // mode, repli 2
const ADDRESS = "127.0.0.8";
let child = null;

function fakePilot(requests) {
	const pilot = { states: [], attrs: {} };
	Object.assign(pilot, {
		state: { get: () => "waiting" },
		requests: { get: () => requests },
		changeState: (state) => pilot.states.push(state),
		add_attr: (o) => Object.assign(pilot.attrs, o),
		removeFromGraph: async () => {},
	});
	return pilot;
}
const live = (objectId, address = ADDRESS) => ({ read: { kind: "presentValue", address, deviceId: 901, objectId } });
const check = (objectId) => ({ test: { kind: "writeCheck", address: ADDRESS, deviceId: 901, objectId } });
const prio = (objectId) => ({ read: { kind: "priorityArray", address: ADDRESS, deviceId: 901, objectId } });
const write = (objectId, value, priority) => ({ address: ADDRESS, deviceId: 901, objectId, value, priority });
const release = (objectId, priority) => ({ release: { kind: "priority", address: ADDRESS, deviceId: 901, objectId, priority } });

async function run(requests) {
	const pilot = fakePilot(requests);
	await spinalPilot._handlePilot(pilot);
	return { state: pilot.states.at(-1), result: pilot.attrs.result ? JSON.parse(pilot.attrs.result) : null };
}
const slot16 = async (objectId) => (await run([prio(objectId)])).result[0].slots[15].value;

before(async () => {
	await new Promise((resolve, reject) => {
		child = spawn(process.execPath, [path.join(__dirname, "../helpers/bacnet-service-process.js"), String(IPC_PORT), SERVICE, String(BACNET_PORT)], { stdio: ["ignore", "pipe", "inherit"] });
		child.stdout.on("data", (chunk) => String(chunk).includes("ready") && resolve());
		child.once("exit", (code) => reject(new Error(`service exited (${code})`)));
	});
	await BacnetUtilities.initAndConnect("organ-commissioning-test", SERVICE, IPC_PORT);
	const caps = BacnetUtilities.getServiceInfo().capabilities;
	if (!caps.includes("releasePriority")) caps.push("releasePriority");
});

after(async () => {
	await new Promise((resolve) => {
		if (!child || child.exitCode !== null) return resolve();
		child.once("exit", resolve);
		child.kill("SIGKILL");
	});
	setTimeout(() => process.exit(0), 100).unref();
});

test("lecture en direct : valeurs et durée ; automate muet lu une seule fois, les autres continuent", { timeout: 30000 }, async () => {
	const { state, result } = await run([live(AI1), live(AV1), live(AI1, "127.0.0.30"), live(AV1, "127.0.0.30"), live(BO1)]);
	assert.equal(state, "success");
	assert.ok(Math.abs(result[0].value - 21) < 3, `AI1 = ${result[0].value}`);
	assert.equal(result[1].value, 21);
	assert.ok(result[0].ms >= 0);
	assert.ok(result[2].error, "adresse sans automate : erreur");
	assert.equal(result[3].skipped, true, "même automate : pas de seconde attente");
	assert.equal(result[4].value, 1);
});

test("test non intrusif sur AO, BO et MV : écrit en P16, relu, relâché ; valeur inchangée", { timeout: 30000 }, async () => {
	const { state, result } = await run([check(AO1), check(BO1), check(MV1)]);
	assert.equal(state, "success");
	for (const [i, objectId, value] of [[0, AO1, 35], [1, BO1, 1], [2, MV1, 2]]) {
		assert.equal(result[i].status, "ok", JSON.stringify(result[i]));
		assert.equal(result[i].released, true);
		assert.equal(result[i].value, value);
		assert.equal(await slot16(objectId), null, "P16 relâchée");
	}
	assert.equal((await run([live(BO1)])).result[0].value, 1, "ventilateur toujours en marche");
});

test("priorité active plus forte : écriture masquée, sans effet, P8 conservée", { timeout: 30000 }, async () => {
	assert.equal((await run([write(AV1, 24, 8)])).state, "success");
	const { result } = await run([check(AV1)]);
	assert.equal(result[0].status, "ok");
	assert.match(result[0].reason, /masquée par la priorité 8/);
	assert.equal(result[0].value, 24);
	const after = (await run([prio(AV1)])).result[0];
	assert.equal(after.slots[7].value, 24);
	assert.equal(after.slots[15].value, null);
	await run([release(AV1, 8)]);
});

test("P16 déjà occupée : test non réalisé, sa valeur est conservée", { timeout: 30000 }, async () => {
	assert.equal((await run([write(AV1, 22, 16)])).state, "success");
	const { result } = await run([check(AV1)]);
	assert.equal(result[0].status, "skipped");
	assert.match(result[0].reason, /priorité 16 déjà occupée/);
	assert.equal(await slot16(AV1), 22);
	await run([release(AV1, 16)]);
});

test("objet non commandable (AI) : test non réalisé, rien d'écrit", { timeout: 30000 }, async () => {
	const { result } = await run([check(AI1)]);
	assert.equal(result[0].status, "skipped");
	assert.match(result[0].reason, /tableau de priorités illisible/);
});

test("service sans relâchement : test non réalisé", async () => {
	const r = await writeCheck({ address: ADDRESS, objectId: AV1 }, { canRelease: false, readPriorityArray: async () => assert.fail("ne doit rien lire"), write: async () => assert.fail("ne doit rien écrire") });
	assert.equal(r.status, "skipped");
});

test("relâchement impossible : échec signalé (priorité 16 à relâcher à la main)", async () => {
	const free = { slots: Array.from({ length: 16 }, (_, i) => ({ priority: i + 1, value: null })), activePriority: null, relinquishDefault: 21 };
	let written = null;
	const r = await writeCheck(
		{ address: ADDRESS, objectId: AV1 },
		{
			canRelease: true,
			readPriorityArray: async () => (written === null ? free : { ...free, slots: free.slots.map((s) => (s.priority === 16 ? { priority: 16, value: written } : s)), activePriority: 16 }),
			write: async (req) => {
				if (req.release) throw new Error("timeout");
				written = req.value;
			},
		},
	);
	assert.equal(r.status, "failed");
	assert.equal(r.released, false);
	assert.match(r.reason, /priorité 16 non relâchée/);
});
