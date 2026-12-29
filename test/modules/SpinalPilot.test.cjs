const assert = require("node:assert/strict");
const { test } = require("node:test");
const { spinalPilot } = require("../../dist/modules/SpinalPilot");
const BacnetUtilities = require("../../dist/utilities/BacnetUtilities").default;

test("processes every pilot request in order before marking the pilot successful", async () => {
	const requests = [{ id: 1 }, { id: 2 }, { id: 3 }];
	const completed = [];
	const states = [];
	let removed = false;
	const originalSendPilotRequest = BacnetUtilities.sendPilotRequest;

	BacnetUtilities.sendPilotRequest = async (request) => {
		if (request.id === 1) await new Promise((resolve) => setTimeout(resolve, 10));
		completed.push(request);
	};

	const pilot = {
		state: { get: () => "waiting" },
		requests: { get: () => requests },
		changeState: (state) => states.push(state),
		removeFromGraph: async () => {
			removed = true;
		},
	};

	try {
		await spinalPilot._handlePilot(pilot);
		assert.deepEqual(completed, requests);
		assert.equal(states.length, 2);
		assert.equal(removed, true);
	} finally {
		BacnetUtilities.sendPilotRequest = originalSendPilotRequest;
	}
});

test("a queued command is sent without the default 3 s queue delay", async () => {
	const original = BacnetUtilities.sendPilotRequest;
	const started = Date.now();
	try {
		const sentAfter = await new Promise((resolve) => {
			BacnetUtilities.sendPilotRequest = async () => resolve(Date.now() - started);
			spinalPilot.addToPilotList({ state: { get: () => "waiting" }, requests: { get: () => [{ id: 1 }] }, changeState() {}, removeFromGraph: async () => {} });
		});
		assert.ok(sentAfter < 500, `sent after ${sentAfter} ms`);
	} finally {
		BacnetUtilities.sendPilotRequest = original;
	}
});

test("a priority-array read request is answered in the pilot model and never writes", async () => {
	const originalWrite = BacnetUtilities.sendPilotRequest;
	const originalSend = BacnetUtilities._sendDataToBacnetServer;
	const writes = [];
	const reads = [];
	BacnetUtilities.sendPilotRequest = async (request) => writes.push(request);
	BacnetUtilities._sendDataToBacnetServer = async (name, parameters) => {
		reads.push([name, parameters[3]]);
		if (parameters[3] === 87) return { values: [{ type: 0, value: null }, { type: 0, value: null }, { type: 4, value: 21.5 }, ...Array.from({ length: 4 }, () => ({ type: 0, value: null })), { type: 4, value: 19 }] };
		return { values: [{ type: 4, value: 20 }] };
	};
	const states = [];
	const attrs = {};
	const pilot = {
		state: { get: () => "waiting" },
		requests: { get: () => [{ read: { kind: "priorityArray", address: "10.0.0.5", deviceId: 5, objectId: { type: 2, instance: 3 } } }] },
		changeState: (state) => states.push(state),
		add_attr: (o) => Object.assign(attrs, o),
		removeFromGraph: async () => {},
	};
	try {
		await spinalPilot._handlePilot(pilot);
		assert.equal(writes.length, 0);
		assert.deepEqual(reads, [["readProperty", 87], ["readProperty", 104]]);
		assert.equal(states.at(-1), "success");
		const [result] = JSON.parse(attrs.result);
		assert.equal(result.slots.length, 16);
		assert.equal(result.slots[2].value, 21.5);
		assert.equal(result.slots[7].value, 19);
		assert.equal(result.slots[0].value, null);
		assert.equal(result.activePriority, 3);
		assert.equal(result.relinquishDefault, 20);
	} finally {
		BacnetUtilities.sendPilotRequest = originalWrite;
		BacnetUtilities._sendDataToBacnetServer = originalSend;
	}
});

test("a failed priority-array read reports its error to the Studio", async () => {
	const originalSend = BacnetUtilities._sendDataToBacnetServer;
	BacnetUtilities._sendDataToBacnetServer = async () => {
		throw new Error("unknown-property");
	};
	const states = [];
	const attrs = {};
	const pilot = {
		state: { get: () => "waiting" },
		requests: { get: () => [{ read: { kind: "priorityArray", address: "10.0.0.5", objectId: { type: 0, instance: 1 } } }] },
		changeState: (state) => states.push(state),
		add_attr: (o) => Object.assign(attrs, o),
		removeFromGraph: async () => {},
	};
	try {
		await spinalPilot._handlePilot(pilot);
		assert.equal(states.at(-1), "error");
		assert.match(JSON.parse(attrs.result).error, /unknown-property/);
	} finally {
		BacnetUtilities._sendDataToBacnetServer = originalSend;
	}
});
