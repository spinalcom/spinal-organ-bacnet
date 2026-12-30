const assert = require("node:assert/strict");
const { test } = require("node:test");
const { parseDeadband, exceedsDeadband, shouldSaveChange, isAnalogType, readListenerDeadband } = require("../../dist/utilities/historyDeadband");
const { createShutdown } = require("../../dist/utilities/shutdown");
const { labelsOf, saveStateLabels } = require("../../dist/utilities/pointStatus");
const { collectHealth } = require("../../dist/utilities/organHealth");
const { isServiceOutdated, MIN_SERVICE_VERSION } = require("../../dist/utilities/versions");
const { SpinalNetworkUtilities } = require("../../dist/utilities/SpinalNetworkUtilities");

test("seuil : absolu, relatif, absent ou invalide", () => {
	assert.deepEqual(parseDeadband("0,5"), { value: 0.5, relative: false });
	assert.deepEqual(parseDeadband(" 2 % "), { value: 2, relative: true });
	for (const raw of [undefined, null, "", "0", "0%", "-1", "abc"]) assert.equal(parseDeadband(raw), null);
	assert.equal(readListenerDeadband({}), null);
	assert.ok(exceedsDeadband(20, 20.5, { value: 0.5, relative: false }));
	assert.ok(!exceedsDeadband(20, 20.4, { value: 0.5, relative: false }));
	assert.ok(exceedsDeadband(200, 204, { value: 2, relative: true }));
	assert.ok(!exceedsDeadband(200, 203, { value: 2, relative: true }));
	assert.ok(exceedsDeadband(0, 0.01, { value: 2, relative: true }), "depuis 0, tout changement compte");
	assert.ok(isAnalogType(0) && isAnalogType("2") && !isAnalogType(4) && !isAnalogType(19) && !isAnalogType(undefined));
});

test("seuil : une dérive lente finit par être enregistrée (comparée à la dernière valeur enregistrée)", () => {
	const point = {};
	const deadband = { value: 0.5, relative: false };
	const values = [20, 20.2, 20.4, 20.6, 20.8, 20.6, 21.1];
	const saved = [];
	let previous;
	for (const v of values) {
		if (shouldSaveChange(point, previous, v, deadband)) saved.push(v);
		previous = v;
	}
	assert.deepEqual(saved, [20, 20.6, 21.1]);
	assert.equal(shouldSaveChange({}, 1, 1, null), false);
	assert.equal(shouldSaveChange({}, 1, 1.001, null), true, "sans seuil : comportement inchangé");
});

test("seuil appliqué par la mise à jour du graphe, aux seuls points analogiques", async () => {
	const pushed = [];
	const original = SpinalNetworkUtilities.getTimeSeriesInstance;
	SpinalNetworkUtilities.getTimeSeriesInstance = () => ({ pushFromEndpoint: async (id, v) => pushed.push([id, v]) });
	const attr = (value) => ({ value, get() { return this.value; }, set(v) { this.value = v; } });
	const node = (id, typeId) => {
		const element = { currentValue: attr(0) };
		return { getElement: async () => element, getId: () => attr(id), getName: () => attr(id), info: { id: attr(id), currentValue: attr(0), get: () => ({ typeId }) } };
	};
	const endpoints = { "0_1": node("ai", 0), "4_1": node("bo", 4) };
	const originalList = SpinalNetworkUtilities._getAllEndpointsInGraph;
	SpinalNetworkUtilities._getAllEndpointsInGraph = async () => endpoints;
	const device = { Name: "d", getBmsDeviceNode: () => ({}), shouldSaveTimeSeries: () => "onChange", historyDeadband: () => ({ value: 1, relative: false }) };
	try {
		for (const v of [20, 20.4, 21]) await SpinalNetworkUtilities.updateEndpointInGraph(device, [{ id: 1, type: 0, currentValue: v }]);
		for (const v of [1, 0]) await SpinalNetworkUtilities.updateEndpointInGraph(device, [{ id: 1, type: 4, currentValue: v }]);
		assert.deepEqual(pushed, [["ai", 20], ["ai", 21], ["bo", 1], ["bo", 0]]);
		assert.equal((await endpoints["0_1"].getElement()).currentValue.get(), 21, "la valeur affichée suit toujours");
	} finally {
		SpinalNetworkUtilities.getTimeSeriesInstance = original;
		SpinalNetworkUtilities._getAllEndpointsInGraph = originalList;
	}
});

test("arrêt propre : une seule fois, malgré une étape en échec", async () => {
	const calls = [];
	const shutdown = createShutdown({
		before: [() => { throw new Error("x"); }, () => calls.push("flush")],
		stopService: async (ms) => (calls.push("service " + ms), { total: 2, cancelled: 2 }),
		exit: (code) => calls.push("exit " + code),
		hubDelayMs: 20,
	});
	await Promise.all([shutdown("SIGINT"), shutdown("SIGTERM")]);
	assert.deepEqual(calls, ["flush", "service 1000", "exit 0"]);
});

test("libellés : tout ou rien (0/1), multi-états (à partir de 1), textes vides ignorés", async () => {
	assert.deepEqual(labelsOf({ activeText: "Marche", inactiveText: "Arrêt" }), { 0: "Arrêt", 1: "Marche" });
	assert.deepEqual(labelsOf({ stateText: ["Auto", "", "Manuel"] }), { 1: "Auto", 3: "Manuel" });
	assert.equal(labelsOf({ activeText: " " }), null);
	const endpoints = { "0_1": { info: {} }, "4_7": { info: {} } };
	const asked = [];
	const count = await saveStateLabels({}, endpoints, async (_d, objects) => (asked.push(...objects), objects.map((o) => ({ ...o, activeText: "On", inactiveText: "Off" }))), (info, k, v) => (info[k] = v));
	assert.equal(count, 1);
	assert.deepEqual(asked, [{ type: 4, instance: 7 }], "les analogiques ne sont pas relus");
	assert.equal(endpoints["4_7"].info.stateLabels, '{"0":"Off","1":"On"}');
});

test("santé : service muet signalé sans faire échouer la page", async () => {
	const base = { serviceInfo: () => ({ protocol: 2, version: "1.3.0", capabilities: [] }), hostsService: () => true, monitoring: () => ({ devices: 3, intervals: 2 }), objectReads: () => ({ waiting: 0, running: 1 }), timedReleases: () => 0 };
	const health = await collectHealth({ ...base, service: async () => { throw new Error("disconnected"); } });
	assert.equal(health.service.ok, false);
	assert.match(health.service.error, /disconnected/);
	assert.equal(health.organ.version, require("../../package.json").version);
	assert.ok(health.organ.memory.rssMB > 0);
	assert.equal(health.monitoring.devices, 3);
});

test("version du service : plus ancienne que celle attendue par l'organ, signalée dans la santé", async () => {
	assert.ok(isServiceOutdated("1.3.9", "1.4.0"));
	assert.ok(isServiceOutdated("unknown", "1.4.0"), "service d'avant la poignée de main");
	for (const v of ["1.4.0", "1.4.1", "1.10.0", "2.0.0"]) assert.ok(!isServiceOutdated(v, "1.4.0"), v);
	assert.ok(!isServiceOutdated("1.0.0", ""), "aucune version attendue");
	assert.match(MIN_SERVICE_VERSION, /^\d+\.\d+\.\d+$/);
	const installed = require("spinal-bacnet-service/package.json").version;
	assert.ok(!isServiceOutdated(installed), `service installé ${installed}, attendu ${MIN_SERVICE_VERSION}`);
	const source = {
		serviceInfo: () => ({ protocol: 2, version: "1.0.0", capabilities: [] }),
		service: async () => ({ version: "1.0.0", reducedPackets: [{ address: "10.0.0.1", maxBytes: 1024 }] }),
		hostsService: () => true,
		monitoring: () => ({ devices: 0, intervals: 0 }),
		objectReads: () => ({ waiting: 0, running: 0 }),
		timedReleases: () => 0,
	};
	const { service } = await collectHealth(source);
	assert.equal(service.outdated, true);
	assert.equal(service.expectedVersion, MIN_SERVICE_VERSION);
	assert.equal(service.reducedPackets.length, 1);
});
