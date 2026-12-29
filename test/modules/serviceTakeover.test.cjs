/*
 * Mode « auto » avec de vrais processus : le premier organ héberge le service, le second s'y connecte ;
 * l'hôte s'arrête : le second reprend le service et se reconnecte (puis refait ses abonnements COV).
 */
const assert = require("node:assert/strict");
const { test, after } = require("node:test");
const { spawn } = require("node:child_process");
const path = require("node:path");

const IPC_PORT = 47960;
const children = [];

function startOrgan(name, bacnetPort) {
	const child = spawn(process.execPath, [path.join(__dirname, "../helpers/auto-organ-process.js"), String(IPC_PORT), name, String(bacnetPort)], {
		stdio: ["ignore", "pipe", "inherit"],
	});
	children.push(child);
	child.lines = [];
	child.stdout.on("data", (chunk) => child.lines.push(...String(chunk).split("\n").filter(Boolean)));
	return child;
}

function waitFor(child, text, timeoutMs = 15000) {
	return new Promise((resolve, reject) => {
		const t0 = Date.now();
		const tick = setInterval(() => {
			if (child.lines.some((l) => l.includes(text))) return clearInterval(tick), resolve(Date.now() - t0);
			if (Date.now() - t0 > timeoutMs) return clearInterval(tick), reject(new Error(`« ${text} » non reçu ; reçu : ${child.lines.join(" | ")}`));
		}, 50);
	});
}

after(() => children.forEach((c) => c.exitCode === null && c.kill("SIGKILL")));

test("deux organs : un seul service ; relève quand l'organ hôte s'arrête", async () => {
	const A = startOrgan("organ-A", 47961);
	await waitFor(A, "connected");
	assert.ok(A.lines.includes("role hosted"), A.lines.join(" | "));

	const B = startOrgan("organ-B", 47962);
	await waitFor(B, "connected protocol 2");
	assert.ok(B.lines.includes("role external"), "B se connecte au service de A");

	A.kill("SIGKILL"); // l'organ hôte s'arrête brutalement
	const ms = await waitFor(B, "reconnected", 20000);
	assert.ok(B.lines.includes("takeover"), "B a repris le service");
	console.log(`relève en ${ms} ms`);

	// un troisième organ se connecte au service désormais hébergé par B
	const C = startOrgan("organ-C", 47963);
	await waitFor(C, "connected");
	assert.ok(C.lines.includes("role external"));
});
