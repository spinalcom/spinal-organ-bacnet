/*
 * IP de découverte sans réponse : fusion, sonde, puis de bout en bout contre un vrai processus de service
 * et des automates simulés (un automate muet qui se met à répondre).
 */
process.env.BACNET_SERVICE_KEY = process.env.BACNET_SERVICE_KEY || "cle-de-test-du-service-bacnet-0123456789"; // pas de clé créée dans le compte qui lance les tests
const assert = require("node:assert/strict");
const { test, before, after } = require("node:test");
const { spawn } = require("node:child_process");
const path = require("node:path");

const { mergeDiscovery, applyProbe, pendingTargets, watchedTargets, trackableTargets, unansweredWatch, UNANSWERED_ATTR } = require("../../dist/modules/UnansweredTargets");
const BacnetUtilities = require("../../dist/utilities/BacnetUtilities").default;

const settings = { port: 47808, interface: "", apduTimeout: 3000, broadcastAddress: "255.255.255.255" };

test("seules les adresses saisies une par une sont suivies (ni plage, ni BBMD)", () => {
	const t = trackableTargets([{ address: "10.0.0.1" }, { address: "10.0.0.2", range: true }, { address: "10.0.0.3", process: "bbmd" }, { address: " " }]);
	assert.deepEqual(t.map((x) => x.address), ["10.0.0.1"]);
});

test("fusion : muettes ajoutées puis comptées, celles qui répondent retirées", () => {
	let list = mergeDiscovery([], { targets: [{ address: "10.0.0.1", deviceId: "12" }, { address: "10.0.0.2:47809" }, { address: "10.0.0.3" }], devices: [{ address: "10.0.0.3" }], network: "GTB", settings, now: 1000 });
	assert.deepEqual(list.map((e) => e.address).sort(), ["10.0.0.1", "10.0.0.2:47809"]);
	assert.equal(list.find((e) => e.address === "10.0.0.1").deviceId, 12);
	list = mergeDiscovery(list, { targets: [{ address: "10.0.0.1" }, { address: "10.0.0.2:47809" }], devices: [{ address: "10.0.0.2" }], network: "GTB", settings, now: 2000 });
	assert.equal(list.length, 1);
	assert.equal(list[0].attempts, 2);
	assert.equal(list[0].firstMissedAt, 1000);
	assert.equal(list[0].lastProbeAt, 2000);
});

test("surveillance : désactivée par défaut, gardée d'une découverte à l'autre", () => {
	let list = mergeDiscovery([], { targets: [{ address: "10.0.0.1" }, { address: "10.0.0.2" }], devices: [], network: "GTB", settings, now: 1000 });
	assert.equal(watchedTargets(list).length, 0, "aucune IP surveillée sans demande de l'intégrateur");
	list = list.map((e) => (e.address === "10.0.0.1" ? { ...e, watched: true, probeNow: true } : e));
	list = mergeDiscovery(list, { targets: [{ address: "10.0.0.1" }, { address: "10.0.0.2" }], devices: [], network: "GTB", settings, now: 2000 });
	assert.deepEqual(watchedTargets(list).map((e) => e.address), ["10.0.0.1"]);
	assert.equal(list.find((e) => e.address === "10.0.0.1").probeNow, false);
});

test("sonde : une IP qui répond est marquée, les autres comptent une tentative", () => {
	const list = mergeDiscovery([], { targets: [{ address: "10.0.0.1" }, { address: "10.0.0.2" }], devices: [], network: "GTB", settings, now: 1000 });
	const { list: next, answered } = applyProbe(list, ["10.0.0.1", "10.0.0.2"], [{ address: "10.0.0.2", deviceId: 77, name: "CTA-2" }], 5000);
	assert.equal(answered.length, 1);
	assert.deepEqual(next.find((e) => e.address === "10.0.0.2").answered, { at: 5000, deviceId: 77, name: "CTA-2", vendorId: undefined, address: "10.0.0.2" });
	assert.equal(next.find((e) => e.address === "10.0.0.1").attempts, 2);
	assert.equal(pendingTargets(next).length, 1);
});

/* ---------------------------------------------------- de bout en bout */

const IPC_PORT = 47944;
const BACNET_PORT = 47945;
const SERVICE = "spinal_bacnet_service_unanswered_test";
let child = null;
let late = null;

before(async () => {
	await new Promise((resolve, reject) => {
		child = spawn(process.execPath, [path.join(__dirname, "../helpers/bacnet-service-process.js"), String(IPC_PORT), SERVICE, String(BACNET_PORT)], { stdio: ["ignore", "pipe", "inherit"] });
		child.stdout.on("data", (chunk) => String(chunk).includes("ready") && resolve());
		child.once("exit", (code) => reject(new Error(`service exited (${code})`)));
	});
	await BacnetUtilities.initAndConnect("organ-unanswered-test", SERVICE, IPC_PORT);
});

after(async () => {
	unansweredWatch.stop();
	if (late && late.client) late.client.close();
	await new Promise((resolve) => {
		if (!child || child.exitCode !== null) return resolve();
		child.once("exit", resolve);
		child.kill("SIGKILL");
	});
	setTimeout(() => process.exit(0), 100).unref();
});

test("de bout en bout : IP muette mémorisée dans le modèle de l'organ, puis signalée quand l'automate répond", { timeout: 60000 }, async () => {
	// modèle minimal : attributs avec get / set / bind, comme un Str spinal-core
	const makeAttr = (v) => ({ v, cbs: [], get() { return this.v; }, set(x) { this.v = x; this.cbs.forEach((cb) => cb()); }, bind(cb) { this.cbs.push(cb); return cb; }, unbind(cb) { this.cbs = this.cbs.filter((c) => c !== cb); } });
	const modelCbs = [];
	const model = {
		add_attr: (o) => {
			for (const [k, v] of Object.entries(o)) model[k] = makeAttr(v);
			modelCbs.forEach((cb) => cb());
		},
		bind: (cb) => (modelCbs.push(cb), cb),
		unbind: () => {},
	};
	const studioWatch = (address) => {
		const list = JSON.parse(model[UNANSWERED_ATTR].get()).map((e) => (e.address === address ? { ...e, watched: true, probeNow: true } : e));
		model[UNANSWERED_ATTR].set(JSON.stringify(list));
	};
	const waitFor = async (fn, ms = 15000) => {
		const end = Date.now() + ms;
		while (!fn()) {
			if (Date.now() > end) throw new Error("délai dépassé");
			await new Promise((r) => setTimeout(r, 100));
		}
	};
	unansweredWatch.start(model, 0);
	const networkInfo = { mode: "unicast", port: BACNET_PORT, interface: "127.0.0.1", apduTimeout: 800, broadcastAddress: "127.255.255.255", ips: [{ address: "127.0.0.8" }, { address: "127.0.0.21" }] };
	const devices = await BacnetUtilities.discoverDevices(networkInfo, { timeoutMs: 60000 });
	assert.ok(devices.some((d) => String(d.address).startsWith("127.0.0.8")), "127.0.0.8 répond");
	unansweredWatch.recordDiscovery(networkInfo, devices, "Réseau test");
	let list = unansweredWatch.read();
	assert.deepEqual(list.map((e) => e.address), ["127.0.0.21"]);
	assert.ok(model[UNANSWERED_ATTR], "liste écrite dans le modèle de l'organ");

	// pas surveillée : la sonde périodique ne l'interroge pas
	assert.equal((await unansweredWatch.probe()).length, 0);
	assert.equal(unansweredWatch.read()[0].attempts, 1);

	// l'intégrateur la surveille depuis le Studio : sonde immédiate, toujours muette
	studioWatch("127.0.0.21");
	await waitFor(() => unansweredWatch.read()[0].attempts === 2);
	assert.equal(unansweredWatch.read()[0].probeNow, false);

	// l'automate est branché : la sonde suivante le signale
	const { SimDevice } = require("spinal-bacnet-service/dist/tests/helpers/simulator");
	late = new SimDevice({ deviceId: 921, name: "SIM-LATE", address: "127.0.0.21", port: BACNET_PORT }, BACNET_PORT);
	await late.start();
	const answered = await unansweredWatch.probe();
	assert.equal(answered.length, 1);
	list = unansweredWatch.read();
	assert.equal(list[0].answered.deviceId, 921);
	assert.equal(list[0].answered.name, "SIM-LATE");
	assert.equal(pendingTargets(list).length, 0);
});
