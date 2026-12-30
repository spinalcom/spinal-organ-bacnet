const assert = require("node:assert/strict");
const { test, mock } = require("node:test");
const { EventLog, eventLog, EVENT_LOG_ATTR } = require("../../dist/modules/eventLog");
const { isAlarmPoint, isSummaryAlarm, alarmState } = require("../../dist/utilities/alarmPoints");
const { SpinalNetworkUtilities } = require("../../dist/utilities/SpinalNetworkUtilities");
const { SpinalDevice } = require("../../dist/modules/SpinalDevice");
const { BacnetUtilities } = require("../../dist/utilities/BacnetUtilities");

const attr = (value) => ({ value, get() { return this.value; }, set(v) { this.value = v; } });
const model = (json) => ({ ...(json && { [EVENT_LOG_ATTR]: attr(json) }), add_attr(o) { for (const k of Object.keys(o)) this[k] = attr(o[k]); } });
const CTA = { address: "10.0.0.1", deviceId: 208, name: "CTA_Agora" };
const node = (name, labels) => ({ getName: () => attr(name), info: labels ? { stateLabels: attr(JSON.stringify(labels)) } : {} });
const read = (log, n, value, previous, type = 3) => log.pointRead(CTA, { id: 748, type, currentValue: value }, n, previous);
const kinds = (log) => log.list().map((e) => e.kind);
/** lignes écrites dans le log de l'organ pendant `run` */
async function warnings(run) {
	const lines = [];
	const spy = mock.method(console, "warn", (line) => lines.push(line));
	try {
		await run();
	} finally {
		spy.mock.restore();
	}
	return lines;
}

test("reconnaissance des alarmes : mêmes cas que l'assistant (alarms.test.js)", () => {
	for (const [type, name] of [[3, "Alarm 6:5 SA fan"], [3, "Défaut_Filtre"], [3, "DEFAUT pompe"], [5, "Alarme gel"], ["3", "A-alarm active"]]) assert.ok(isAlarmPoint(type, name), name);
	for (const [type, name] of [[0, "Alarm limit"], [4, "Alarme sonore"], [5, "Alarm reset"], [3, "Acquit_Défaut"], [5, "Internal fire alarm function"], [3, "Operation active"], [3, "Definition"]]) assert.ok(!isAlarmPoint(type, name), name);
	assert.ok(isSummaryAlarm("Active alarm group 6") && isSummaryAlarm("A-alarm active") && !isSummaryAlarm("Alarm 6:5 SA fan"));
	for (const v of [1, "1", true, "active"]) assert.equal(alarmState(v), true);
	for (const v of [0, "0", false, "inactive"]) assert.equal(alarmState(v), false);
	for (const v of ["", null, undefined, {}]) assert.equal(alarmState(v), undefined);
	const inverted = JSON.stringify({ 0: "Défaut", 1: "Normal" });
	assert.equal(alarmState(0, inverted), true);
	assert.equal(alarmState(1, inverted), false);
	assert.equal(alarmState(1, "illisible"), true);
});

test("alarme : apparition et disparition notées une fois, avec une ligne dans le log", async () => {
	const log = new EventLog();
	const n = node("Alarm 6:5 SA fan");
	const lines = await warnings(() => {
		read(log, n, false, false);
		read(log, n, true, false);
		read(log, n, true, true);
		read(log, n, false, true);
	});
	assert.deepEqual(kinds(log), ["alarmOn", "alarmOff"]);
	const [on, off] = log.list();
	assert.deepEqual([on.deviceId, on.deviceName, on.type, on.instance, on.pointName], [208, "CTA_Agora", 3, 748, "Alarm 6:5 SA fan"]);
	assert.equal(off.since, on.at);
	assert.equal(lines.length, 2);
	assert.match(lines[0], /ALARME apparue - CTA_Agora #208 10\.0\.0\.1 : « Alarm 6:5 SA fan » \(objet 3:748\)/);
	assert.match(lines[1], /alarme disparue .* après moins d'une minute/);
});

test("alarme : point en erreur, redémarrage et graphe modifié par ailleurs ne créent pas de faux événement", async () => {
	await warnings(() => {
		const log = new EventLog();
		const n = node("Défaut_Filtre");
		read(log, n, true, true); // redémarrage : déjà active dans le graphe
		read(log, n, "", true);
		read(log, n, null, true);
		assert.deepEqual(kinds(log), []);
		read(log, n, false, false); // le graphe a été relu entre-temps par l'assistant
		assert.deepEqual(kinds(log), ["alarmOff"]);
		read(log, node("Operation active"), true, false);
		read(log, node("Active alarm group 6"), true, false);
		assert.equal(log.list().length, 2);
		assert.equal(log.list()[1].summary, true);
	});
});

test("automate : perdu après 3 échecs de suite, de retour au premier succès", async () => {
	const log = new EventLog();
	const fail = () => log.deviceFailed(CTA, new Error("ERR_TIMEOUT"));
	const lines = await warnings(() => {
		fail(), fail(), log.deviceAnswered(CTA); // deux échecs isolés
		fail(), fail(), fail(), fail();
		log.deviceAnswered(CTA), log.deviceAnswered(CTA);
	});
	assert.deepEqual(kinds(log), ["deviceLost", "deviceBack"]);
	assert.equal(log.list()[1].since, log.list()[0].at);
	assert.match(lines[0], /automate PERDU - CTA_Agora #208 10\.0\.0\.1 \(ERR_TIMEOUT\)/);
});

test("panne du service BACnet : aucun automate déclaré perdu", () => {
	const log = new EventLog();
	for (const code of ["disconnected", "timeout", "stalled", "disconnected"]) log.deviceFailed(CTA, Object.assign(new Error("x"), { code }));
	assert.deepEqual(kinds(log), []);
});

test("journal enregistré dans le modèle et repris : pas de seconde perte annoncée, retour daté", async () => {
	await warnings(() => {
		const organ = model();
		const before = new EventLog();
		before.start(organ);
		for (let i = 0; i < 3; i++) before.deviceFailed(CTA, new Error("x"));
		before.flush();
		assert.equal(JSON.parse(organ[EVENT_LOG_ATTR].get()).length, 1);

		const after = new EventLog();
		after.start(organ);
		for (let i = 0; i < 3; i++) after.deviceFailed(CTA, new Error("x"));
		assert.deepEqual(kinds(after), ["deviceLost"]);
		after.deviceAnswered(CTA);
		assert.equal(after.list()[1].since, after.list()[0].at);

		const small = new EventLog(10, 2);
		small.start(model("pas du JSON"));
		const n = node("Alarme gel");
		for (const v of [true, false, true]) read(small, n, v, !v);
		assert.deepEqual(kinds(small), ["alarmOff", "alarmOn"]);
	});
});

test("branché sur la mise à jour du graphe : alarme notée, valeur en erreur non écrite ni historisée", async () => {
	const pushed = [];
	const make = (name, typeId, value) => {
		const element = { currentValue: attr(value) };
		return { element, getElement: async () => element, getId: () => attr(name), getName: () => attr(name), info: { id: attr(name), currentValue: attr(value), get: () => ({ typeId }) } };
	};
	const endpoints = { "3_1": make("Alarme gel", 3, false), "0_1": make("T_Soufflage", 0, 20) };
	const mocks = [
		mock.method(SpinalNetworkUtilities, "getTimeSeriesInstance", () => ({ pushFromEndpoint: async (id, v) => pushed.push([id, v]) })),
		mock.method(SpinalNetworkUtilities, "_getAllEndpointsInGraph", async () => endpoints),
	];
	const device = { Name: "CTA", device: { address: "10.0.0.77", deviceId: 77, name: "CTA" }, getBmsDeviceNode: () => ({}), shouldSaveTimeSeries: () => "onChange", historyDeadband: () => null };
	const update = (alarm, temperature) => SpinalNetworkUtilities.updateEndpointInGraph(device, [{ id: 1, type: 3, currentValue: alarm }, { id: 1, type: 0, currentValue: temperature }]);
	try {
		await warnings(async () => {
			await update(true, 21);
			await update("", "");
		});
	} finally {
		mocks.forEach((m) => m.mock.restore());
	}
	assert.deepEqual(eventLog.list().filter((e) => e.deviceId === 77).map((e) => [e.kind, e.pointName]), [["alarmOn", "Alarme gel"]]);
	assert.equal(endpoints["3_1"].element.currentValue.get(), true, "dernière valeur connue gardée");
	assert.deepEqual(pushed, [["Alarme gel", 1], ["T_Soufflage", 21]]);
});

test("branché sur la lecture périodique : perte après 3 cycles muets, une erreur du graphe ne compte pas", async () => {
	const device = new SpinalDevice({ address: "10.0.0.78", deviceId: 78, name: "Muet", id: "78" });
	device.getProfileDataByInterval = () => [{ type: 3, instance: 1 }];
	device.isIndicatorEnabled = () => false;
	let answer = async () => { throw new Error("ERR_TIMEOUT"); };
	const reader = mock.method(BacnetUtilities, "_getChildrenNewValue", () => answer());
	const error = mock.method(console, "error", () => undefined);
	try {
		await warnings(async () => {
			for (let i = 0; i < 3; i++) assert.equal(await device.updateEndpoints(1000), false);
			answer = async () => [{ id: 1, type: 3, currentValue: true }];
			for (let i = 0; i < 4; i++) assert.equal(await device.updateEndpoints(1000), false); // lu, mais absent du graphe
		});
	} finally {
		reader.mock.restore();
		error.mock.restore();
	}
	assert.deepEqual(eventLog.list().filter((e) => e.deviceId === 78).map((e) => e.kind), ["deviceLost", "deviceBack"]);
});
