/*
 * Processus de test : lance un service BACnet (IPC) et des automates simulés.
 *   node bacnet-service-process.js <ipcPort> <serviceName> <bacnetPort>
 * Écrit "ready" sur stdout quand tout écoute.
 */
const [ipcPort, serviceName, bacnetPort] = process.argv.slice(2);
process.env.BACNET_SERVICE_KEY = process.env.BACNET_SERVICE_KEY || "cle-de-test-du-service-bacnet-0123456789"; // pas de clé créée dans le compte qui lance les tests
process.env.BACNET_PORT = bacnetPort;
process.env.BACNET_INTERFACE = "127.0.0.1";
process.env.BACNET_APDU_TIMEOUT = "800";
process.env.BACNET_SERVICE_HEARTBEAT_MS = "200";

const { launchBacnetService } = require("spinal-bacnet-service");
const { SimDevice } = require("spinal-bacnet-service/dist/tests/helpers/simulator");

(async () => {
	const sims = [
		{ deviceId: 901, name: "SIM-NORMAL", address: "127.0.0.8" },
		{ deviceId: 902, name: "SIM-REPEAT", address: "127.0.0.9", objectListQuirks: ["noCount", "repeatLast"] },
		{ deviceId: 903, name: "SIM-SLOW", address: "127.0.0.10", responseDelayMs: 250 },
	];
	for (const cfg of sims) await new SimDevice({ ...cfg, port: Number(bacnetPort) }, Number(bacnetPort)).start();
	await launchBacnetService(Number(ipcPort), serviceName);
	process.stdout.write("ready\n");
})().catch((error) => {
	console.error(error);
	process.exit(1);
});
