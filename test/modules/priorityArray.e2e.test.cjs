/*
 * Tableau de priorités de bout en bout : demande déposée comme par le Studio → organ → vrai processus
 * de service BACnet → automate simulé (127.0.0.8, objets commandables avec Priority_Array).
 */
const assert = require("node:assert/strict");
const { test, before, after } = require("node:test");
const { spawn } = require("node:child_process");
const path = require("node:path");

const BacnetUtilities = require("../../dist/utilities/BacnetUtilities").default;
const { spinalPilot } = require("../../dist/modules/SpinalPilot");

const IPC_PORT = 47940;
const BACNET_PORT = 47941;
const SERVICE = "spinal_bacnet_service_prio_test";
const AV1 = { type: 2, instance: 1 }; // consigne, repli 21
const BO1 = { type: 4, instance: 1 }; // commande ventilateur, repli 1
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
const read = (objectId) => ({ read: { kind: "priorityArray", address: "127.0.0.8", deviceId: 901, objectId } });
const release = (objectId, priority) => ({ release: { kind: "priority", address: "127.0.0.8", deviceId: 901, objectId, priority } });
const write = (objectId, value, priority) => ({ address: "127.0.0.8", deviceId: 901, objectId, value, priority });

async function run(requests) {
	const pilot = fakePilot(requests);
	await spinalPilot._handlePilot(pilot);
	const result = pilot.attrs.result ? JSON.parse(pilot.attrs.result) : null;
	return { state: pilot.states.at(-1), result };
}

before(async () => {
	await new Promise((resolve, reject) => {
		child = spawn(process.execPath, [path.join(__dirname, "../helpers/bacnet-service-process.js"), String(IPC_PORT), SERVICE, String(BACNET_PORT)], { stdio: ["ignore", "pipe", "inherit"] });
		child.stdout.on("data", (chunk) => String(chunk).includes("ready") && resolve());
		child.once("exit", (code) => reject(new Error(`service exited (${code})`)));
	});
	await BacnetUtilities.initAndConnect("organ-prio-test", SERVICE, IPC_PORT);
});

after(async () => {
	await new Promise((resolve) => {
		if (!child || child.exitCode !== null) return resolve();
		child.once("exit", resolve);
		child.kill("SIGKILL");
	});
	setTimeout(() => process.exit(0), 100).unref();
});

test("lecture : 16 priorités libres et valeur de repli de l'automate", async () => {
	const { state, result } = await run([read(AV1)]);
	assert.equal(state, "success");
	assert.equal(result[0].slots.length, 16);
	assert.ok(result[0].slots.every((s) => s.value === null));
	assert.equal(result[0].activePriority, null);
	assert.equal(result[0].relinquishDefault, 21);
});

test("lecture après écritures en P8 et P12 : P8 active", async () => {
	assert.equal((await run([write(AV1, 24, 8)])).state, "success");
	assert.equal((await run([write(AV1, 19, 12)])).state, "success");
	const { result } = await run([read(AV1)]);
	assert.equal(result[0].slots[7].value, 24);
	assert.equal(result[0].slots[11].value, 19);
	assert.equal(result[0].activePriority, 8);
});

test("relâchement refusé, sans écriture, si le service n'annonce pas la capacité", async () => {
	const info = BacnetUtilities.getServiceInfo();
	info.capabilities = info.capabilities.filter((c) => c !== "releasePriority");
	const { state, result } = await run([release(AV1, 8)]);
	assert.equal(state, "error");
	assert.match(result.error, /trop ancien/);
	assert.equal((await run([read(AV1)])).result[0].slots[7].value, 24);
});

test("relâchement de P8 : P12 reprend la main, tableau relu renvoyé", async () => {
	BacnetUtilities.getServiceInfo().capabilities.push("releasePriority");
	const { state, result } = await run([release(AV1, 8)]);
	assert.equal(state, "success");
	assert.equal(result[0].slots[7].value, null);
	assert.equal(result[0].activePriority, 12);
});

test("relâchement d'une sortie binaire : NULL et non 0 (pas d'arrêt commandé)", async () => {
	assert.equal((await run([write(BO1, 0, 8)])).state, "success");
	assert.equal((await run([read(BO1)])).result[0].slots[7].value, 0);
	const { state, result } = await run([release(BO1, 8)]);
	assert.equal(state, "success");
	assert.equal(result[0].slots[7].value, null);
	assert.equal(result[0].activePriority, null);
});

test("priorité 6 (Minimum On/Off) non relâchable", async () => {
	const { state, result } = await run([release(AV1, 6)]);
	assert.equal(state, "error");
	assert.match(result.error, /non relâchable/);
});
