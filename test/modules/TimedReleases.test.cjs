const assert = require("node:assert/strict");
const { test } = require("node:test");
const { TimedReleases, TIMED_RELEASES_ATTR, KeyedLock } = require("../../dist/modules/TimedReleases");
const { CommandLog, COMMAND_LOG_ATTR, metaOf } = require("../../dist/modules/commandLog");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const target = { address: "10.0.0.5", deviceId: 5, objectId: { type: 2, instance: 1 }, priority: 8 };
const request = (value, durationS, extra = {}) => ({ timed: { kind: "write", ...target, ...extra, value, durationS } });

function fakeModel(attrs = {}) {
	const model = {
		add_attr(o) {
			for (const [k, v] of Object.entries(o)) model[k] = { value: v, get: () => model[k].value, set: (x) => (model[k].value = x) };
		},
	};
	model.add_attr(attrs);
	return model;
}
/** automate simulé : un tableau de priorités */
function fakeDevice() {
	const d = { slots: Array(16).fill(null), writes: [], down: false, refuse: false, canRelease: true };
	const down = () => {
		if (d.down) throw new Error("ERR_TIMEOUT");
	};
	d.deps = {
		canRelease: () => d.canRelease,
		readPriorityArray: async () => (down(), { slots: d.slots.map((value, i) => ({ priority: i + 1, value })), activePriority: null, relinquishDefault: 20, readAt: 0 }),
		write: async (r) => {
			down();
			if (d.refuse) throw new Error("write-access-denied");
			d.writes.push(r);
			d.slots[r.priority - 1] = r.release ? null : r.value;
		},
	};
	return d;
}
const create = (device, log = new CommandLog(5)) => new TimedReleases(device.deps, log, [40], 0);
const saved = (model) => JSON.parse(model[TIMED_RELEASES_ATTR].get());

test("commande temporaire : écrite, enregistrée, puis relâchée à l'échéance", async () => {
	const device = fakeDevice();
	const model = fakeModel();
	const log = new CommandLog(5);
	const timed = create(device, log);
	timed.start(model);
	const { releaseAt } = await timed.write(request(24, 0.1), { user: "Alice" });
	assert.ok(releaseAt > Date.now());
	assert.equal(device.slots[7], 24);
	assert.equal(saved(model)[0].value, 24);
	await sleep(200);
	assert.equal(device.slots[7], null);
	assert.deepEqual(saved(model), []);
	assert.equal(log.list().at(-1).action, "autoRelease");
	assert.equal(log.list().at(-1).user, "Alice");
});

test("échéance enregistrée AVANT l'écriture ; retirée si l'écriture est refusée", async () => {
	const device = fakeDevice();
	const model = fakeModel();
	const timed = create(device);
	timed.start(model);
	let seen = null;
	const write = device.deps.write;
	device.deps.write = async (r) => {
		seen = saved(model).length;
		return write(r);
	};
	device.refuse = true;
	await assert.rejects(timed.write(request(24, 60)), /write-access-denied/);
	assert.equal(seen, 1, "déjà enregistrée au moment d'écrire");
	assert.deepEqual(saved(model), []);
	timed.stop();
});

test("organ redémarré : l'échéance dépassée pendant l'arrêt est exécutée", async () => {
	const device = fakeDevice();
	device.slots[7] = 24;
	const model = fakeModel({ [TIMED_RELEASES_ATTR]: JSON.stringify([{ ...target, value: 24, releaseAt: Date.now() - 5000 }]) });
	create(device).start(model);
	await sleep(50);
	assert.equal(device.slots[7], null);
});

test("valeur changée entre-temps par quelqu'un d'autre : laissée en place et signalée", async () => {
	const device = fakeDevice();
	const log = new CommandLog(5);
	const timed = create(device, log);
	timed.start(fakeModel());
	await timed.write(request(24, 0.05));
	device.slots[7] = 30;
	await sleep(120);
	assert.equal(device.slots[7], 30);
	assert.match(log.list().at(-1).error, /laissée en place/);
	assert.equal(timed.list().length, 0);
});

test("nouvelle commande manuelle : l'échéance est annulée", async () => {
	const device = fakeDevice();
	const timed = create(device);
	timed.start(fakeModel());
	await timed.write(request(24, 0.05));
	assert.equal(timed.cancel(target), true);
	await sleep(120);
	assert.equal(device.slots[7], 24, "la valeur n'est plus relâchée");
});

test("automate injoignable à l'échéance : nouvel essai jusqu'à son retour, une seule erreur au journal", async () => {
	const device = fakeDevice();
	const log = new CommandLog(5);
	const timed = create(device, log);
	timed.start(fakeModel());
	await timed.write(request(24, 0.05));
	device.down = true;
	await sleep(180);
	assert.equal(device.slots[7], 24);
	assert.equal(log.list().filter((e) => !e.ok).length, 1);
	device.down = false;
	await sleep(100);
	assert.equal(device.slots[7], null);
});

test("rien n'est écrit quand le relâchement serait impossible", async () => {
	const device = fakeDevice();
	const timed = new TimedReleases(device.deps, new CommandLog(5));
	timed.start(fakeModel());
	await assert.rejects(timed.write(request(24, 3600, { priority: 6 })), /non relâchable/);
	await assert.rejects(timed.write(request(24, 3600, { priority: undefined })), /non relâchable/);
	await assert.rejects(timed.write(request(24, 10)), /durée invalide/);
	await assert.rejects(timed.write(request(24, 8 * 24 * 3600)), /durée invalide/);
	await assert.rejects(timed.write(request(null, 3600)), /valeur absente/);
	device.canRelease = false;
	await assert.rejects(timed.write(request(24, 3600)), /trop ancien/);
	device.canRelease = true;
	device.down = true; // tableau de priorités illisible
	await assert.rejects(timed.write(request(24, 3600)), /ERR_TIMEOUT/);
	assert.equal(device.writes.length, 0);
});

test("actions sur un même objet exécutées l'une après l'autre, même après une erreur", async () => {
	const lock = new KeyedLock();
	const order = [];
	const a = lock.run("k", async () => {
		await sleep(30);
		order.push("a");
		throw new Error("x");
	});
	const b = lock.run("k", async () => order.push("b"));
	await assert.rejects(a);
	await b;
	assert.deepEqual(order, ["a", "b"]);
});

test("journal : repris au démarrage, borné, écrit en une fois après une rafale", async () => {
	const model = fakeModel({ [COMMAND_LOG_ATTR]: JSON.stringify([{ at: 1, action: "write", ok: true }]) });
	const log = new CommandLog(20, 3);
	log.start(model);
	let sets = 0;
	const set = model[COMMAND_LOG_ATTR].set;
	model[COMMAND_LOG_ATTR].set = (v) => (sets++, set(v));
	for (let value = 0; value < 4; value++) log.record(target, { action: "write", value, ok: true });
	await sleep(50);
	assert.equal(sets, 1);
	assert.deepEqual(JSON.parse(model[COMMAND_LOG_ATTR].get()).map((e) => e.value), [1, 2, 3]);
	log.record(target, { action: "release", ok: true });
	log.flush();
	assert.equal(JSON.parse(model[COMMAND_LOG_ATTR].get()).at(-1).action, "release");
});

test("informations jointes : seuls les textes attendus sont gardés", () => {
	assert.deepEqual(metaOf({ meta: { user: " Alice ", pointName: 12, other: "x" } }), { user: "Alice" });
	assert.deepEqual(metaOf({}), {});
});
