const assert = require("node:assert/strict");
const { test, afterEach } = require("node:test");
const { spinalMonitoring: monitoring } = require("../../dist/modules/SpinalMonitoring");
const { SpinalCov } = require("../../dist/modules/SpinalCov");
const { ProfileManager } = require("../../dist/utilities/profileManager");

const INTERVAL = 60000;

function fakeDevice(id, { profileId = "profile-1", intervals = [], onUpdate } = {}) {
	return {
		Id: id,
		Name: "device-" + id,
		ProfileId: profileId,
		device: { address: "10.0.0." + id, deviceId: 1000 + id },
		covData: [],
		intervals,
		updated: [],
		async updateEndpoints(interval) {
			this.updated.push(interval);
			if (onUpdate) return onUpdate.call(this, interval);
			return true;
		},
		async getProfileData() {
			return this.intervals;
		},
		clearCovList() {
			this.covData = [];
		},
		pushToCovList(children) {
			this.covData.push(...children);
			return this.covData;
		},
		async checkAndCreateEndpointsIfNotExist() {},
		scheduleCommunicationControlEndpointUpdate() {},
		startDevicePingMonitoring() {},
		stopDevicePingMonitoring() {},
		isIndicatorEnabled: () => false,
		getBmsDeviceNode: () => null,
	};
}

function ids(interval) {
	return (monitoring.intervalTimesMap.get(interval) || []).map((el) => el.id);
}

function queuedIntervals() {
	return monitoring.priorityQueue.toArray().map((el) => el.element.interval);
}

afterEach(() => {
	monitoring.intervalTimesMap.clear();
	monitoring.priorityQueue.clear();
	monitoring.devices = {};
	monitoring._runningIntervals.clear();
	monitoring._awaitingEndpoints.clear();
	monitoring._startTokens.clear();
});

test("an automate added to an interval while it is being read is not lost", async () => {
	const late = fakeDevice(2);
	const first = fakeDevice(1, {
		onUpdate: () => {
			monitoring.devices[2] = late;
			monitoring._addDeviceIntervalToMonitoringMap(late, INTERVAL);
			return true;
		},
	});
	monitoring.devices[1] = first;
	monitoring.intervalTimesMap.set(INTERVAL, [{ id: 1 }]);

	await monitoring.triggerIntervalUpdate({ interval: INTERVAL });

	assert.deepEqual(ids(INTERVAL), [1, 2], "the device added during the read stays supervised");
	assert.deepEqual(queuedIntervals(), [INTERVAL], "the interval is queued once, not twice");
});

test("an automate removed while its interval is being read is not put back", async () => {
	const stopped = fakeDevice(2);
	const first = fakeDevice(1, {
		onUpdate: () => {
			delete monitoring.devices[2];
			monitoring.removeFromMonitoringMaps(2);
			return true;
		},
	});
	monitoring.devices = { 1: first, 2: stopped };
	monitoring.intervalTimesMap.set(INTERVAL, [{ id: 1 }, { id: 2 }]);

	await monitoring.triggerIntervalUpdate({ interval: INTERVAL });

	assert.deepEqual(ids(INTERVAL), [1]);
});

test("failed automates go to the end of the interval list", async () => {
	monitoring.devices = { 1: fakeDevice(1, { onUpdate: () => false }), 2: fakeDevice(2), 3: fakeDevice(3) };
	monitoring.intervalTimesMap.set(INTERVAL, [{ id: 1 }, { id: 2 }, { id: 3 }]);

	await monitoring.triggerIntervalUpdate({ interval: INTERVAL });

	assert.deepEqual(ids(INTERVAL), [2, 3, 1]);
});

test("an interval emptied during its read is not queued again, and comes back with its next automate", async () => {
	const only = fakeDevice(1, {
		onUpdate: () => {
			monitoring.removeFromMonitoringMaps(1);
			return true;
		},
	});
	monitoring.devices[1] = only;
	monitoring.intervalTimesMap.set(INTERVAL, [{ id: 1 }]);

	await monitoring.triggerIntervalUpdate({ interval: INTERVAL });
	assert.equal(monitoring.intervalTimesMap.has(INTERVAL), false);
	assert.deepEqual(queuedIntervals(), []);

	monitoring._addDeviceIntervalToMonitoringMap(fakeDevice(3), INTERVAL);
	assert.deepEqual(queuedIntervals(), [INTERVAL]);
});

function withCovCalls(fn) {
	const cov = SpinalCov.getInstance();
	const original = cov.processToDataTreatment;
	const calls = [];
	cov.processToDataTreatment = async (list, eventName) => {
		calls.push({ eventName, children: list.flatMap((el) => el.children).map((c) => `${c.type}:${c.instance}`) });
	};
	return Promise.resolve(fn(calls)).finally(() => {
		cov.processToDataTreatment = original;
	});
}

test("a profile change is applied without restarting the automate: intervals replaced, only COV differences sent", () =>
	withCovCalls(async (calls) => {
		const p = (type, instance) => ({ type, instance });
		const device = fakeDevice(1, {
			intervals: [
				{ interval: 30000, children: [p(0, 1), p(0, 2)] },
				{ interval: NaN, children: [p(3, 1), p(3, 2)] },
			],
		});
		monitoring.devices[1] = device;
		monitoring._addDeviceIntervalToMonitoringMap(device, 30000);
		monitoring._addDeviceIntervalToMonitoringMap(device, INTERVAL); // ancien intervalle, plus dans le profil
		device.covData = [p(3, 1), p(3, 3)];
		const listener = { monitored: { set: () => assert.fail("the graph monitored flag must not be touched") } };
		device.getListenerModel = () => listener;

		await monitoring.reloadDeviceProfile(device);

		assert.deepEqual(ids(30000), [1]);
		assert.equal(monitoring.intervalTimesMap.has(INTERVAL), false, "the interval removed from the profile is dropped");
		assert.deepEqual(device.covData.map((c) => `${c.type}:${c.instance}`), ["3:1", "3:2"]);
		assert.deepEqual(calls, [
			{ eventName: "unsubscribe", children: ["3:3"] },
			{ eventName: "subscribe", children: ["3:2"] },
		]);
		assert.equal(monitoring.devices[1], device, "the automate stays supervised");
	}));

test("a profile change does nothing for an automate that is not supervised", () =>
	withCovCalls(async (calls) => {
		const device = fakeDevice(1, { intervals: [{ interval: 30000, children: [{ type: 0, instance: 1 }] }] });
		await monitoring.reloadDeviceProfile(device);
		assert.equal(monitoring.intervalTimesMap.size, 0);
		assert.deepEqual(calls, []);
	}));

test("the profile changed event reloads every supervised automate of that profile only", () =>
	withCovCalls(async () => {
		const a = fakeDevice(1, { intervals: [{ interval: 30000, children: [{ type: 0, instance: 1 }] }] });
		const b = fakeDevice(2, { intervals: [{ interval: 30000, children: [{ type: 0, instance: 1 }] }] });
		const other = fakeDevice(3, { profileId: "profile-2", intervals: [{ interval: 30000, children: [{ type: 0, instance: 1 }] }] });
		monitoring.devices = { 1: a, 2: b, 3: other };

		ProfileManager.getInstance().emit("changed", { profileId: "profile-1", data: [] });
		await Promise.all([1, 2, 3].map((id) => monitoring._profileReloads.get(id)).filter(Boolean));

		assert.deepEqual(ids(30000), [1, 2]);
	}));

test("updateDeviceSubscriptions keeps the full list of the automate for notification routing", () => {
	const cov = SpinalCov.getInstance();
	const original = cov.processToDataTreatment;
	cov.processToDataTreatment = async () => {};
	try {
		const device = fakeDevice(7);
		const key = cov._getMonitoredKey(device.device.address, device.device.deviceId);
		const result = cov.updateDeviceSubscriptions(device, [{ type: 0, instance: 1 }], [{ type: 0, instance: 1 }, { type: 0, instance: 2 }]);
		assert.equal(result.added.length, 1);
		assert.equal(result.removed.length, 0);
		assert.equal(cov.itemMonitored.get(key).children.length, 2);

		cov.updateDeviceSubscriptions(device, [{ type: 0, instance: 1 }], []);
		assert.equal(cov.itemMonitored.has(key), false);
	} finally {
		cov.processToDataTreatment = original;
	}
});

test("profile modifications close together are grouped into a single reload and event", async () => {
	const manager = ProfileManager.getInstance();
	const delay = ProfileManager.changeDelayMs;
	const fetch = manager._fetchProfileData;
	let fetches = 0;
	const events = [];
	const onChanged = (e) => events.push(e.profileId);
	ProfileManager.changeDelayMs = 30;
	manager._fetchProfileData = async () => {
		fetches++;
		return [{ interval: 30000, children: [{ type: 0, instance: 1 }] }];
	};
	manager.on("changed", onChanged);
	const node = { getId: () => ({ get: () => "grouped-profile" }), getName: () => ({ get: () => "P" }) };
	try {
		for (let i = 0; i < 5; i++) {
			manager.scheduleRefresh(node);
			await new Promise((r) => setTimeout(r, 5));
		}
		await new Promise((r) => setTimeout(r, 80));
		assert.equal(fetches, 1);
		assert.deepEqual(events, ["grouped-profile"]);
	} finally {
		manager.off("changed", onChanged);
		manager._fetchProfileData = fetch;
		ProfileManager.changeDelayMs = delay;
	}
});

test("a modification arriving during a profile reload triggers one more reload", async () => {
	const manager = ProfileManager.getInstance();
	const fetch = manager._fetchProfileData;
	let fetches = 0;
	let release;
	manager._fetchProfileData = () => {
		fetches++;
		if (fetches === 1) return new Promise((r) => (release = () => r([])));
		return Promise.resolve([]);
	};
	const node = { getId: () => ({ get: () => "busy-profile" }) };
	try {
		const first = manager.refreshProfile(node);
		await manager.refreshProfile(node); // pendant la première relecture
		release();
		await first;
		assert.equal(fetches, 2);
	} finally {
		manager._fetchProfileData = fetch;
	}
});

test("démarrage : seuls les points absents du graphe sont relus sur l'automate", async () => {
	const { SpinalDevice } = require("../../dist/modules/SpinalDevice");
	const { SpinalNetworkUtilities } = require("../../dist/utilities/SpinalNetworkUtilities");
	const BacnetUtilities = require("../../dist/utilities/BacnetUtilities").default;

	const device = new SpinalDevice();
	device.device = { name: "CTA", address: "10.0.0.1", deviceId: 1 };
	device._context = {};
	device._bmsDevice = {};

	const originals = {
		getAll: SpinalNetworkUtilities._getAllEndpointsInGraph,
		create: SpinalNetworkUtilities.createEndpointsInGroup,
		detail: BacnetUtilities._getObjectDetail,
	};
	const read = [];
	SpinalNetworkUtilities._getAllEndpointsInGraph = async () => ({ "0_1": {}, "0_2": {} });
	SpinalNetworkUtilities.createEndpointsInGroup = async (_c, _d, _g, items) => items;
	BacnetUtilities._getObjectDetail = async (_dev, objects) => {
		read.push(...objects);
		return objects.map((o) => ({ ...o, type: "analogInput" }));
	};
	try {
		await device.checkAndCreateEndpointsIfNotExist([
			{ type: 0, instance: 1 },
			{ type: 0, instance: 2 },
			{ type: 0, instance: 3 },
		]);
		assert.deepEqual(read, [{ type: 0, instance: 3 }]);

		read.length = 0;
		await device.checkAndCreateEndpointsIfNotExist([{ type: 0, instance: 1 }]);
		assert.equal(read.length, 0, "tout existe : aucune lecture BACnet");
	} finally {
		SpinalNetworkUtilities._getAllEndpointsInGraph = originals.getAll;
		SpinalNetworkUtilities.createEndpointsInGroup = originals.create;
		BacnetUtilities._getObjectDetail = originals.detail;
	}
});

test("démarrage : un automate est lu dès que ses propres points sont créés, sans attendre les autres", async () => {
	const cov = SpinalCov.getInstance();
	const covCalls = [];
	const originalAdd = cov.addToCovQueue;
	cov.addToCovQueue = async (data) => {
		covCalls.push(data.spinalDevice.Id);
	};
	const flush = () => new Promise((resolve) => setImmediate(resolve));

	let releaseSlow;
	const slowCreation = new Promise((resolve) => (releaseSlow = resolve));
	const intervals = [
		{ interval: INTERVAL, children: [{ type: 0, instance: 2 }] },
		{ interval: "cov", children: [{ type: 0, instance: 1 }] },
	];
	const fast = fakeDevice(1, { intervals });
	const slow = fakeDevice(2, { intervals });
	slow.checkAndCreateEndpointsIfNotExist = () => slowCreation;
	for (const device of [fast, slow]) device.startCommunicationMetricsLogging = () => {};

	try {
		await monitoring._handleMonitoredDevice(fast, () => {});
		await monitoring._handleMonitoredDevice(slow, () => {});
		monitoring._processToAddItemToMap();
		const creation = monitoring.processToEndpointsCreation();
		await flush();

		await monitoring.triggerIntervalUpdate({ interval: INTERVAL });
		assert.deepEqual(fast.updated, [INTERVAL], "l'automate prêt est lu tout de suite");
		assert.deepEqual(slow.updated, [], "l'automate dont les points sont en création n'est pas encore lu");
		assert.deepEqual(covCalls, [1], "COV abonné seulement pour l'automate prêt");
		assert.deepEqual(ids(INTERVAL), [1, 2], "l'automate en attente reste dans l'intervalle");

		releaseSlow();
		await creation;
		await flush();
		await monitoring.triggerIntervalUpdate({ interval: INTERVAL });
		assert.deepEqual(slow.updated, [INTERVAL], "lu dès que ses points sont créés");
		assert.deepEqual(covCalls, [1, 2]);
	} finally {
		cov.addToCovQueue = originalAdd;
	}
});

test("démarrage : un automate arrêté pendant la création de ses points n'est pas abonné en COV", async () => {
	const cov = SpinalCov.getInstance();
	const covCalls = [];
	const originalAdd = cov.addToCovQueue;
	cov.addToCovQueue = async (data) => {
		covCalls.push(data.spinalDevice.Id);
	};
	let release;
	const creationGate = new Promise((resolve) => (release = resolve));
	const device = fakeDevice(3, { intervals: [{ interval: "cov", children: [{ type: 0, instance: 1 }] }] });
	device.checkAndCreateEndpointsIfNotExist = () => creationGate;
	device.startCommunicationMetricsLogging = () => {};
	device.stopCommunicationMetricsLogging = () => {};

	try {
		await monitoring._handleMonitoredDevice(device, () => {});
		const creation = monitoring.processToEndpointsCreation();
		await monitoring._handleStoppedDevice(device, () => {});
		release();
		await creation;
		await new Promise((resolve) => setImmediate(resolve));
		assert.deepEqual(covCalls, []);
		assert.equal(monitoring._awaitingEndpoints.has(3), false);
	} finally {
		cov.addToCovQueue = originalAdd;
	}
});


test("a commanded point is read again until it has the requested value", async () => {
	const device = fakeDevice(7);
	const reads = [];
	const values = [20, 20, 22, 99];
	device.refreshObject = async (type, instance) => {
		reads.push([type, instance]);
		return values[reads.length - 1];
	};
	monitoring.devices[7] = device;
	const request = { deviceId: 1007, objectId: { type: 2, instance: 1 }, value: 22 };
	await monitoring.refreshAfterWrite(request, [0, 1, 1, 1]);
	assert.deepEqual(reads, [[2, 1], [2, 1], [2, 1]]);

	reads.length = 0;
	await monitoring.refreshAfterWrite({ ...request, value: 0, release: true }, [0, 1, 1]);
	assert.equal(reads.length, 3, "a release has no known target");
	assert.equal(monitoring._writeRefreshes.size, 0);
});

test("reading after a command: unknown device, read failure and newer command", async () => {
	await monitoring.refreshAfterWrite({ deviceId: 9999, objectId: { type: 2, instance: 1 }, value: 1 }, [0]);
	await monitoring.refreshAfterWrite({ id: 1 }, [0]);

	const device = fakeDevice(8);
	monitoring.devices[8] = device;
	const request = (value) => ({ deviceId: 1008, objectId: { type: 2, instance: 1 }, value });
	device.refreshObject = async () => {
		throw new Error("timeout");
	};
	await monitoring.refreshAfterWrite(request(1), [0]);

	let reads = 0;
	device.refreshObject = async () => (reads++, 5);
	await Promise.all([monitoring.refreshAfterWrite(request(1), [0, 20, 20]), monitoring.refreshAfterWrite(request(5), [0])]);
	assert.equal(reads, 2, "the older command is no longer followed");
});
