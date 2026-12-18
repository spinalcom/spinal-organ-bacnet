const assert = require("node:assert/strict");
const { test } = require("node:test");
const { SpinalCov } = require("../../dist/modules/SpinalCov");

function fakeDevice(deviceId) {
	const calls = [];
	return {
		calls,
		device: { address: "10.0.0.5", deviceId },
		scheduleCommunicationControlEndpointUpdate: () => calls.push("update"),
		isIndicatorEnabled: () => false,
		getBmsDeviceNode: () => null,
	};
}

test("routes COV notifications to the right device when several MS/TP devices share one router IP", async () => {
	const cov = SpinalCov.getInstance();
	const first = fakeDevice(1001);
	const second = fakeDevice(1002);
	await cov.processToDataTreatment([{ spinalDevice: first, children: [{ type: 0, instance: 1 }] }], "subscribe");
	await cov.processToDataTreatment([{ spinalDevice: second, children: [{ type: 0, instance: 1 }] }], "subscribe");

	const request = (deviceId) => ({
		initiatingDeviceId: { type: 8, instance: deviceId },
		monitoredObjectId: { type: 0, instance: 1 },
		values: [{ property: { id: 85 }, value: [{ type: 4, value: 21.5 }] }],
	});

	first.calls.length = 0;
	second.calls.length = 0;
	await cov._updateDeviceValue("10.0.0.5", request(1001));
	assert.equal(first.calls.length, 1, "the first device receives its own notification");
	assert.equal(second.calls.length, 0);

	await cov._updateDeviceValue("10.0.0.5", request(1002));
	assert.equal(second.calls.length, 1, "the second device is no longer overwritten by the first");

	await cov.processToDataTreatment([{ spinalDevice: first, children: [{ type: 0, instance: 1 }] }], "unsubscribe");
	second.calls.length = 0;
	await cov._updateDeviceValue("10.0.0.5", request(1002));
	assert.equal(second.calls.length, 1, "unsubscribing one device keeps the other one monitored");
});
