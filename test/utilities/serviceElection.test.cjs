/* Mode « auto » : un seul service BACnet par machine, hébergé par le premier organ. */
const assert = require("node:assert/strict");
const { test } = require("node:test");
const net = require("node:net");
const el = require("../../dist/utilities/serviceElection");

let nextPort = 47930;
const freePort = () => nextPort++;
/** faux lancement du service : ouvre vraiment le port TCP (comme node-ipc) */
const servers = [];
const launchReal = (port) =>
	new Promise((resolve, reject) => {
		const s = net.createServer().once("error", reject).listen(port, "127.0.0.1", () => resolve(true));
		servers.push(s);
	});
const closeAll = () => Promise.all(servers.splice(0).map((s) => new Promise((r) => s.close(r))));

test("mode : vide, auto, true, 1 = auto ; false, 0, client = client", () => {
	for (const v of [undefined, "", "auto", "true", "1", " TRUE "]) assert.equal(el.serviceModeOf(v), "auto", String(v));
	for (const v of ["false", "0", "client", "no"]) assert.equal(el.serviceModeOf(v), "client", v);
	assert.equal(el.takeoverDelayOf(undefined), 5000);
	assert.equal(el.takeoverDelayOf("0"), 0);
	assert.equal(el.takeoverDelayOf("abc"), 5000);
});

test("premier organ : héberge ; suivant : se connecte au service existant", async () => {
	const port = freePort();
	assert.equal(await el.ensureServiceAvailable(port, launchReal), "hosted");
	let launched = false;
	assert.equal(await el.ensureServiceAvailable(port, async (p) => ((launched = true), launchReal(p))), "external");
	assert.equal(launched, false, "pas de tentative quand un service écoute déjà");
	await closeAll();
});

test("deux organs en même temps : un seul héberge", async () => {
	const port = freePort();
	const roles = await Promise.all([1, 2, 3].map(() => el.ensureServiceAvailable(port, launchReal, { pollMs: 50 })));
	assert.deepEqual(roles.sort(), ["external", "external", "hosted"]);
	await closeAll();
});

test("ancien service qui reste bloqué quand il perd la course : connecté à l'autre après le délai", async () => {
	const port = freePort();
	let other;
	const hanging = () => {
		other = launchReal(port); // l'autre organ gagne pendant notre lancement…
		return new Promise(() => undefined); // …et le nôtre ne se termine jamais
	};
	const t0 = Date.now();
	assert.equal(await el.ensureServiceAvailable(port, hanging, { launchTimeoutMs: 300, pollMs: 50 }), "external");
	assert.ok(Date.now() - t0 < 2000);
	await other;
	await closeAll();
});

test("coupure : pas de reprise avant le délai (un service installé à part peut redémarrer), puis reprise", async () => {
	const port = freePort();
	const t0 = Date.now();
	assert.equal(await el.ensureServiceAvailable(port, launchReal, { since: t0, takeoverDelayMs: 400, pollMs: 50 }), "hosted");
	assert.ok(Date.now() - t0 >= 400, "reprise après le délai");
	await closeAll();

	// le service redémarre pendant le délai : on s'y reconnecte sans l'héberger
	const port2 = freePort();
	setTimeout(() => launchReal(port2), 150);
	let launched = false;
	const role = await el.ensureServiceAvailable(port2, async (p) => ((launched = true), launchReal(p)), { since: Date.now(), takeoverDelayMs: 1000, pollMs: 50 });
	assert.equal(role, "external");
	assert.equal(launched, false);
	await closeAll();
});
