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

test("BACNET_READ_ONLY: a pilot is refused, nothing is sent, the request ends as failed", async () => {
	const { isReadOnly } = require("../../dist/utilities/readOnly");
	assert.equal(isReadOnly({}), false);
	assert.equal(isReadOnly({ BACNET_READ_ONLY: "0" }), false);
	for (const value of ["1", "true", " TRUE ", "yes"]) assert.equal(isReadOnly({ BACNET_READ_ONLY: value }), true);

	const states = [];
	let removed = false;
	let sent = 0;
	const originalSend = BacnetUtilities._sendDataToBacnetServer;
	BacnetUtilities._sendDataToBacnetServer = async () => {
		sent++;
	};
	const pilot = {
		state: { get: () => "waiting" },
		requests: { get: () => [{ id: 1 }, { id: 2 }] },
		changeState: (state) => states.push(state),
		removeFromGraph: async () => {
			removed = true;
		},
	};
	process.env.BACNET_READ_ONLY = "1";
	try {
		await spinalPilot._handlePilot(pilot);
		assert.equal(sent, 0);
		assert.equal(states.length, 1); // failed, never "processing"
		assert.equal(removed, true);
		// the call that writes refuses by itself too
		await assert.rejects(() => BacnetUtilities.sendPilotRequest({ id: 3 }), /read-only/);
		assert.equal(sent, 0);
		// without the switch the same call goes to the BACnet service
		delete process.env.BACNET_READ_ONLY;
		await BacnetUtilities.sendPilotRequest({ id: 4 });
		assert.equal(sent, 1);
	} finally {
		delete process.env.BACNET_READ_ONLY;
		BacnetUtilities._sendDataToBacnetServer = originalSend;
	}
});
