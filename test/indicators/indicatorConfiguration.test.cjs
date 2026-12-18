const assert = require("node:assert/strict");
const test = require("node:test");
require("spinal-core-connectorjs");
const { Model } = require("spinal-core-connectorjs");
const { readListenerIndicator, INDICATOR_LISTENER_ATTRS } = require("../../dist/indicators/indicatorConfiguration");
const { SpinalDevice } = require("../../dist/modules/SpinalDevice");

test("réglage par automate : lu sur son listener, absent = désactivé, variables d'environnement ignorées", () => {
	const original = { a: process.env.ADD_INDICATORS, b: process.env.ADD_BACNET_INDICATORS, p: process.env.ADD_PING_INDICATORS };
	try {
		process.env.ADD_INDICATORS = "1";
		process.env.ADD_BACNET_INDICATORS = "1";
		process.env.ADD_PING_INDICATORS = "1";
		const listener = new Model({ monitored: true });
		assert.equal(readListenerIndicator(listener, "bacnet"), false);
		assert.equal(readListenerIndicator(listener, "ping"), false);
		assert.equal(readListenerIndicator(undefined, "bacnet"), false);

		listener.add_attr({ [INDICATOR_LISTENER_ATTRS.ping]: true });
		assert.equal(readListenerIndicator(listener, "ping"), true);
		assert.equal(readListenerIndicator(listener, "bacnet"), false);
	} finally {
		for (const [key, name] of [["a", "ADD_INDICATORS"], ["b", "ADD_BACNET_INDICATORS"], ["p", "ADD_PING_INDICATORS"]]) {
			if (typeof original[key] === "undefined") delete process.env[name];
			else process.env[name] = original[key];
		}
	}
});

test("changement de réglage depuis le Studio : appliqué à chaud au seul automate concerné", async () => {
	const listenerA = new Model({ monitored: true });
	const listenerB = new Model({ monitored: true });
	const deviceA = new SpinalDevice({ id: 1, name: "A", address: "10.0.0.1" });
	const deviceB = new SpinalDevice({ id: 2, name: "B", address: "10.0.0.2" });
	const calls = [];
	for (const [device, listener] of [[deviceA, listenerA], [deviceB, listenerB]]) {
		device._listenerModel = listener;
		device._bindIndicatorSettings(listener);
		device.applyIndicatorState = (kind, enabled) => calls.push(`${device.Name}:${kind}:${enabled}`);
	}
	const flush = () => new Promise((resolve) => setTimeout(resolve, 100)); // liaisons spinal-core asynchrones

	listenerA.add_attr({ communicationIndicators: true });
	await flush();
	assert.deepEqual(calls, ["A:bacnet:true"]);
	assert.equal(deviceA.isIndicatorEnabled("bacnet"), true);
	assert.equal(deviceB.isIndicatorEnabled("bacnet"), false);

	listenerB.add_attr({ pingIndicators: true });
	listenerA.communicationIndicators.set(false);
	await flush();
	assert.deepEqual(calls.sort(), ["A:bacnet:false", "A:bacnet:true", "B:ping:true"]);

	// automate arrêté : le réglage est retenu, il s'appliquera au prochain démarrage de la supervision
	calls.length = 0;
	listenerB.monitored.set(false);
	listenerB.pingIndicators.set(false);
	await flush();
	assert.deepEqual(calls, []);
	assert.equal(deviceB.isIndicatorEnabled("ping"), false);
});
