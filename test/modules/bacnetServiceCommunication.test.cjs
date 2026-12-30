/*
 * Communication organ <-> spinal-bacnet-service (IPC), contre un vrai processus de service
 * et des automates BACnet simulés (Linux : adresses 127.0.0.x).
 */
process.env.BACNET_SERVICE_KEY = process.env.BACNET_SERVICE_KEY || "cle-de-test-du-service-bacnet-0123456789"; // pas de clé créée dans le compte qui lance les tests
const assert = require("node:assert/strict");
const { test, before, after } = require("node:test");
const { spawn } = require("node:child_process");
const path = require("node:path");

process.env.BACNET_SERVICE_STALL_TIMEOUT_MS = "3000";
const BacnetUtilities = require("../../dist/utilities/BacnetUtilities").default;

const IPC_PORT = 47890;
const BACNET_PORT = 47891;
const SERVICE = "spinal_bacnet_service_test";
const device = (deviceId, address) => ({ address, deviceId, SADR: "" });

let child = null;

function startService() {
	return new Promise((resolve, reject) => {
		child = spawn(process.execPath, [path.join(__dirname, "../helpers/bacnet-service-process.js"), String(IPC_PORT), SERVICE, String(BACNET_PORT)], {
			stdio: ["ignore", "pipe", "inherit"],
		});
		child.stdout.on("data", (chunk) => String(chunk).includes("ready") && resolve());
		child.once("exit", (code) => reject(new Error(`service exited (${code})`)));
	});
}

function stopService() {
	return new Promise((resolve) => {
		if (!child || child.exitCode !== null) return resolve();
		child.once("exit", resolve);
		child.kill("SIGKILL");
	});
}

before(async () => {
	await startService();
	await BacnetUtilities.initAndConnect("organ-test", SERVICE, IPC_PORT);
});

after(async () => {
	await stopService();
	setTimeout(() => process.exit(0), 100).unref(); // node-ipc garde des sockets de reconnexion ouvertes
});

test("poignée de main : le service annonce le protocole 2", () => {
	const info = BacnetUtilities.getServiceInfo();
	assert.equal(info.protocol, 2);
	assert.ok(info.capabilities.includes("cancel"));
});

test("lecture de la liste d'objets : terminée et progression reçue (automate qui répète le dernier élément)", async () => {
	const progress = [];
	const t0 = Date.now();
	const list = await BacnetUtilities._getDeviceObjectList(device(902, "127.0.0.9"), [0, 1, 2, 3, 4, 5], true, { onProgress: (p) => progress.push(p) });
	assert.ok(list.length > 0);
	assert.ok(Date.now() - t0 < 15000, "la lecture doit se terminer");
	assert.ok(progress.some((p) => p.stage === "objectList"));
});

test("lecture complète puis détail des objets, avec progression par étape", async () => {
	const stages = new Set();
	const list = await BacnetUtilities._getDeviceObjectList(device(901, "127.0.0.8"), [0, 1, 2, 3, 4, 5], false, { onProgress: (p) => stages.add(p.stage) });
	const details = await BacnetUtilities._getObjectDetail(
		device(901, "127.0.0.8"),
		list.map((el) => el.value),
		{ onProgress: (p) => stages.add(p.stage) },
	);
	assert.equal(details.length, list.length);
	assert.ok(stages.has("objectDetail"));
});

test("délai d'exécution transmis au service : la requête est abandonnée et l'erreur arrive aussitôt", async () => {
	const t0 = Date.now();
	await assert.rejects(BacnetUtilities._getDeviceObjectList(device(903, "127.0.0.10"), [0, 1, 2], true, { timeoutMs: 600 }), (error) => /aborted|timed out/.test(error.message));
	assert.ok(Date.now() - t0 < 5000);
	const health = await BacnetUtilities.getServiceHealth();
	assert.equal(health.running.filter((job) => job.name === "_getDeviceObjectList").length, 0, "plus aucune lecture en cours côté service");
});

test("coupure du service : une découverte en cours échoue immédiatement, puis les lectures repartent après redémarrage", async () => {
	const discovery = BacnetUtilities.discoverDevices({ mode: "unicast", ips: [{ id: 1, address: "127.0.0.250", deviceId: 4000 }] }).then(
		() => null,
		(error) => error,
	);
	await new Promise((r) => setTimeout(r, 300));
	const t0 = Date.now();
	await stopService();
	const error = await discovery;
	assert.equal(error?.code, "disconnected");
	assert.ok(Date.now() - t0 < 3000, "échec immédiat (5 min d'attente auparavant)");

	const read = BacnetUtilities._getPropertyValue("127.0.0.8", null, { type: 8, instance: 901 }, 77);
	await startService();
	const value = await read;
	assert.equal(value.object_name, "SIM-NORMAL");
});

test("Database_Revision lue à travers le service (mode « nouveaux et modifiés »)", async () => {
	const { readDatabaseRevision } = require("../../dist/modules/SpinalObjectReader");
	assert.equal(await readDatabaseRevision(device(901, "127.0.0.8")), 7);
	assert.equal(await readDatabaseRevision(device(999, "127.0.0.250")), null, "automate absent : révision inconnue");
});
