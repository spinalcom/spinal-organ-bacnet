/*
 * État réel des points, commande temporaire, journal et santé, de bout en bout :
 * demande déposée comme par le Studio → organ → vrai processus de service BACnet → automate simulé.
 */
process.env.BACNET_SERVICE_KEY = process.env.BACNET_SERVICE_KEY || "cle-de-test-du-service-bacnet-0123456789"; // pas de clé créée dans le compte qui lance les tests
const assert = require("node:assert/strict");
const { test, before, after } = require("node:test");
const { spawn } = require("node:child_process");
const path = require("node:path");

const BacnetUtilities = require("../../dist/utilities/BacnetUtilities").default;
const { spinalPilot, timedReleases } = require("../../dist/modules/SpinalPilot");
const { commandLog } = require("../../dist/modules/commandLog");

const IPC_PORT = 47964;
const BACNET_PORT = 47965;
const SERVICE = "spinal_bacnet_service_status_test";
const AV1 = { type: 2, instance: 1 }; // consigne, repli 21
const BO1 = { type: 4, instance: 1 }; // commande ventilateur, repli 1
const AI1 = { type: 0, instance: 1 }; // sonde : ni priorités, ni écriture
const AI4 = { type: 0, instance: 4 }; // entrée hors service (Out_Of_Service) : valeur modifiable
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
	await BacnetUtilities.initAndConnect("organ-status-test", SERVICE, IPC_PORT);
});

after(async () => {
	await new Promise((resolve) => {
		if (!child || child.exitCode !== null) return resolve();
		child.once("exit", resolve);
		child.kill("SIGKILL");
	});
	setTimeout(() => process.exit(0), 100).unref();
});

const status = (objects, texts) => ({ read: { kind: "pointStatus", address: "127.0.0.8", deviceId: 901, objects, texts } });
const last = () => commandLog.list().at(-1);

test("état : hors service signalé, objet inconnu sans effet sur les autres, libellés à la demande", async () => {
	const { state, result } = await run([status([AI1, AI4, BO1, { type: 0, instance: 999 }], true)]);
	assert.equal(state, "success");
	const [ai1, ai4, bo1, unknown] = result[0].points;
	assert.deepEqual(ai1.flags, { inAlarm: false, fault: false, overridden: false, outOfService: false });
	assert.equal(ai4.flags.outOfService, true);
	assert.deepEqual(bo1.labels, { 0: "Arrêt", 1: "Marche" });
	assert.ok(unknown.error);
	assert.ok(result[0].readAt > 0);
});

test("alarmes relues : valeur et état dans la même demande, refus clair avec un service plus ancien", async () => {
	const BI1 = { type: 3, instance: 1 };
	const request = { read: { ...status([BI1, AI1]).read, values: true } };
	const { state, result } = await run([request]);
	assert.equal(state, "success");
	assert.equal(result[0].points[0].value, false);
	assert.equal(result[0].points[0].flags.inAlarm, true);
	assert.equal(typeof result[0].points[1].value, "number");
	assert.equal((await run([status([BI1])])).result[0].points[0].value, undefined, "sans valeur si elle n'est pas demandée");
	const info = BacnetUtilities.getServiceInfo();
	const capabilities = info.capabilities;
	info.capabilities = capabilities.filter((c) => c !== "pointValues");
	try {
		const old = await run([request]);
		assert.equal(old.state, "error");
		assert.match(old.result.error, /trop ancien/);
	} finally {
		info.capabilities = capabilities;
	}
});

test("état refusé clairement si le service ne sait pas le lire", async () => {
	const info = BacnetUtilities.getServiceInfo();
	const capabilities = info.capabilities;
	info.capabilities = capabilities.filter((c) => c !== "pointStatus");
	const { state, result } = await run([status([AI1])]);
	info.capabilities = capabilities;
	assert.equal(state, "error");
	assert.match(result.error, /trop ancien/);
});

test("commande temporaire : écrite, journalisée avec son auteur, annulée par une commande manuelle", async () => {
	const timed = { timed: { kind: "write", ...write(AV1, 25, 8), durationS: 3600 }, meta: { user: "Alice", pointName: "Consigne" } };
	const { state, result } = await run([timed]);
	assert.equal(state, "success");
	assert.equal(result[0].array.slots[7].value, 25);
	assert.ok(result[0].releaseAt > Date.now() + 3500 * 1000);
	assert.equal(timedReleases.list().length, 1);
	assert.equal(last().action, "timed");
	assert.equal(last().user, "Alice");
	assert.equal(last().pointName, "Consigne");

	assert.equal((await run([{ ...write(AV1, 23, 8), meta: { user: "Bob" } }])).state, "success");
	assert.equal(timedReleases.list().length, 0, "la commande de Bob ne sera pas relâchée");
	assert.equal(last().action, "write");
	assert.equal(last().user, "Bob");
	assert.equal(last().value, 23);
});

test("commande refusée : au journal, avec la raison ; un autre programme n'a pas d'auteur", async () => {
	assert.equal((await run([write(AI1, 20, 8)])).state, "error");
	assert.equal(last().ok, false);
	assert.ok(last().error);
	assert.equal(last().user, undefined);
});

test("commande temporaire sur un objet sans priorités : rien n'est écrit", async () => {
	const { state } = await run([{ timed: { kind: "write", ...write(AI4, 12, 8), durationS: 3600 } }]);
	assert.equal(state, "error");
	assert.equal(timedReleases.list().length, 0);
	assert.notEqual((await run([{ read: { kind: "presentValue", address: "127.0.0.8", deviceId: 901, objectId: AI4 } }])).result[0].value, 12);
});

test("relâchement manuel journalisé", async () => {
	assert.equal((await run([{ ...release(AV1, 8), meta: { user: "Alice" } }])).state, "success");
	assert.equal(last().action, "release");
	assert.equal(last().priority, 8);
});

test("santé : organ et service", async () => {
	const { state, result } = await run([{ read: { kind: "health" } }]);
	assert.equal(state, "success");
	assert.equal(result[0].service.ok, true);
	assert.ok(result[0].service.uptimeS >= 0);
	assert.equal(result[0].service.hostedHere, false);
	assert.ok(result[0].organ.memory.heapLimitMB > 0);
});
