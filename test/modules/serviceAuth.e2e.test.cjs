/*
 * Accès au service BACnet, contre un vrai processus de service : mode required, organ avec et sans la clé,
 * programme qui se connecte sans preuve, reconnexion après un redémarrage du service.
 */
const assert = require("node:assert/strict");
const { test, before, after } = require("node:test");
const { spawn } = require("node:child_process");
const net = require("node:net");
const path = require("node:path");

const KEY = "k".repeat(64);
process.env.BACNET_SERVICE_KEY = KEY;
process.env.BACNET_SERVICE_AUTH = "required";
const BacnetUtilities = require("../../dist/utilities/BacnetUtilities").default;

const IPC_PORT = 47894;
const BACNET_PORT = 47895;
const SERVICE = "spinal_bacnet_service_test_auth";
const NAME = 77;
let child;
let log = "";

function startService(env = {}) {
	return new Promise((resolve, reject) => {
		child = spawn(process.execPath, [path.join(__dirname, "../helpers/bacnet-service-process.js"), String(IPC_PORT), SERVICE, String(BACNET_PORT)], { stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, ...env } });
		child.stderr.on("data", (chunk) => (log += chunk));
		child.stdout.on("data", (chunk) => String(chunk).includes("ready") && resolve());
		child.once("exit", (code) => reject(new Error(`service exited (${code})`)));
	});
}
const stopService = () => new Promise((resolve) => (child.once("exit", resolve), child.kill("SIGKILL")));

/** programme local quelconque : envoie des messages bruts et rend les réponses reçues */
function rawClient(messages, waitMs = 500) {
	return new Promise((resolve, reject) => {
		const socket = net.connect(IPC_PORT, "127.0.0.1", () => messages.forEach((m) => socket.write((typeof m === "string" ? m : JSON.stringify(m)) + "\f")));
		let received = "";
		socket.on("data", (d) => (received += d));
		socket.on("error", reject);
		setTimeout(() => (socket.destroy(), resolve(received.split("\f").filter(Boolean).map((m) => JSON.parse(m)))), waitMs);
	});
}
const readName = () => BacnetUtilities._getPropertyValue("127.0.0.8", "", { type: 0, instance: 1 }, NAME);
const request = (id, name, parameters) => ({ type: "bacnet_request", data: { id, name, parameters, _clientId: "intrus" } });

before(() => startService());
after(async () => {
	await stopService();
	setTimeout(() => process.exit(0), 100).unref();
});

test("organ avec la clé : connecté et servi", async () => {
	await BacnetUtilities.initAndConnect("organ-auth", SERVICE, IPC_PORT);
	assert.ok(BacnetUtilities.getServiceInfo().capabilities.includes("auth"));
	assert.equal((await readName()).object_name, "T_AMB_BUREAU_101");
});

test("programme sans la clé : lecture et écriture refusées, rien n'atteint l'automate ; messages abîmés sans effet", async () => {
	const point = { type: 2, instance: 1 };
	const read = () => BacnetUtilities._getPropertyValue("127.0.0.8", "", point, 85);
	const value = (await read()).present_value;
	const replies = await rawClient([
		request("w", "writeProperty", [{ address: "127.0.0.8", deviceId: 901, objectId: point, value: value + 5, id: 1, priority: 8 }]),
		request("r", "_getPropertyValue", ["127.0.0.8", "", point, 85]),
		{ type: "cov_event", data: { eventName: "subscribe", data: [{ ip: "127.0.0.8", object: point }] } },
		{ type: "bacnet_request", data: null },
		{ type: "bacnet_request" },
		{ type: "cov_event", data: null },
		{ type: "bacnet_auth_proof", data: { proof: "faux" } },
		"pas du JSON",
	]);
	const answers = replies.filter((r) => /^bacnet_response_[wr]$/.test(r.type));
	assert.equal(answers.length, 2);
	for (const { data } of answers) assert.deepEqual([data.status, data.code], ["error", "ERR_UNAUTHENTICATED"]);
	assert.ok(!replies.some((r) => r.type === "cov_result_event"));
	assert.equal((await read()).present_value, value, "consigne inchangée, service toujours en marche");
	assert.match(log, /« intrus » : aucune preuve de la clé, accès refusé/);
});

test("service redémarré : l'organ prouve de nouveau la clé et reprend", async () => {
	await stopService();
	const back = new Promise((resolve) => BacnetUtilities.onReconnected(resolve));
	await startService();
	await back;
	assert.equal((await readName()).object_name, "T_AMB_BUREAU_101");
});

test("organ avec une autre clé : refusé avec la raison ; mode warn du service : accepté et signalé dans la santé", async () => {
	const script = `process.env.BACNET_SERVICE_KEY="z".repeat(64);process.env.BACNET_SERVICE_AUTH="warn";
		const B=require(${JSON.stringify(path.join(__dirname, "../../dist/utilities/BacnetUtilities"))}).default;
		B.initAndConnect("organ-sans-cle",${JSON.stringify(SERVICE)},${IPC_PORT}).then(()=>B.getServiceHealth()).then(h=>{console.log("SANTE "+JSON.stringify(h.auth));process.exit(0)},e=>{console.log("REFUS "+e.message);process.exit(1)});`;
	const run = () => new Promise((resolve) => { const p = spawn(process.execPath, ["-e", script]); let out = ""; p.stdout.on("data", (d) => (out += d)); p.on("exit", () => resolve(out)); });
	assert.match(await run(), /REFUS .*accès refusé par le service BACnet : la clé/);
	await stopService();
	await startService({ BACNET_SERVICE_AUTH: "warn" });
	assert.match(await run(), /SANTE \{"mode":"warn","unauthenticated":\["organ-sans-cle"\]\}/);
});
