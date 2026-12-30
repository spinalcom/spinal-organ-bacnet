/*
 * Processus de test : un organ en mode « auto », sans Hub (élection du service + connexion IPC).
 *   node auto-organ-process.js <ipcPort> <organName> <bacnetPort>
 * Écrit sur stdout : "role hosted|external", "takeover", "reconnected".
 */
const [ipcPort, organName, bacnetPort] = process.argv.slice(2);
process.env.BACNET_SERVICE_KEY = process.env.BACNET_SERVICE_KEY || "cle-de-test-du-service-bacnet-0123456789"; // pas de clé créée dans le compte qui lance les tests
process.env.BACNET_PORT = bacnetPort; // jamais 47808 : ne pas gêner un vrai service
process.env.BACNET_INTERFACE = "127.0.0.1";

const { launchBacnetService, SERVICE_NAME } = require("spinal-bacnet-service");
const BacnetUtilities = require("../../dist/utilities/BacnetUtilities").default;
const { ensureServiceAvailable } = require("../../dist/utilities/serviceElection");

const port = Number(ipcPort);
const launch = (p) => launchBacnetService(p, SERVICE_NAME);
const say = (line) => process.stdout.write(line + "\n");

(async () => {
	say("role " + (await ensureServiceAvailable(port, launch, { pollMs: 100 })));
	BacnetUtilities.setBeforeReconnect(async (since) => {
		const role = await ensureServiceAvailable(port, launch, { since, takeoverDelayMs: 500, pollMs: 100 });
		if (role === "hosted") say("takeover");
	});
	BacnetUtilities.onReconnected(() => say("reconnected"));
	await BacnetUtilities.initAndConnect(organName, SERVICE_NAME, port);
	say("connected protocol " + BacnetUtilities.getServiceInfo().protocol);
})().catch((error) => {
	console.error(error);
	process.exit(1);
});
