"use strict";
// BACNET_READ_ONLY, second barrier: the BACnet client refuses what changes a device, reads go on.
const test = require("node:test");
const assert = require("node:assert");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const guard = path.join(__dirname, "../../dist/utilities/readOnlyGuard.js");
const client = path.join(__dirname, "../../lib/bacstack");

const SCRIPT = `
const Client = require(${JSON.stringify(client)});
const sent = [];
// nothing leaves: what the client would send is recorded
const c = Object.create(Client.prototype);
c._transport = { send: (b, n, a) => sent.push(a), getBroadcastAddress: () => "255.255.255.255", getMaxPayload: () => 1482 };
c._settings = { apduTimeout: 50 }; c._invokeCounter = 1; c._invokeStore = {}; c._getInvokeId = () => 1; c._addCallback = () => {};
const errors = {};
const object = { type: 2, instance: 1 };
c.writeProperty("192.0.2.1", undefined, object, 85, [{ type: 4, value: 1 }], {}, (e) => (errors.writeProperty = e && e.message));
c.readProperty("192.0.2.1", undefined, object, 85, {}, () => {});
c.timeSync("192.0.2.1", new Date());
for (const n of ["writePropertyMultiple", "reinitializeDevice", "deviceCommunicationControl", "subscribeCOV", "createObject", "deleteObject"]) {
  try { c[n]("192.0.2.1", (e) => (errors[n] = e && e.message)); } catch (e) { errors[n] = "threw: " + e.message; }
}
setTimeout(() => console.log("RESULT " + JSON.stringify({ marked: !!Client.prototype.__bacnetReadOnlyGuard, errors, sent: sent.length, nodeOptions: process.env.NODE_OPTIONS || "" })), 100);
`;

const run = (env, args = []) => {
	const r = spawnSync(process.execPath, [...args, "-e", SCRIPT], { env: { PATH: process.env.PATH, ...env }, encoding: "utf8", cwd: __dirname });
	const line = (r.stdout || "").split("\n").find((l) => l.startsWith("RESULT "));
	return { r, out: line ? JSON.parse(line.slice(7)) : null };
};

test("read-only: every service that changes a device is refused and nothing is sent", () => {
	const { r, out } = run({ BACNET_READ_ONLY: "1" }, ["--require", guard]);
	assert.ok(out, r.stderr);
	assert.equal(out.marked, true);
	// the read was sent, nothing else
	assert.equal(out.sent, 1);
	for (const n of ["writeProperty", "writePropertyMultiple", "reinitializeDevice", "deviceCommunicationControl", "subscribeCOV", "createObject", "deleteObject"]) {
		assert.match(out.errors[n] || "", /read-only/);
	}
	assert.match(r.stderr, /\[read-only\] refused, nothing sent to the device: timeSync/);
	// the node processes it starts load the guard too
	assert.ok(out.nodeOptions.includes("readOnlyGuard.js"));
});

test("not read-only: the same calls are sent (the test would see a write leave)", () => {
	const { r, out } = run({}, ["--require", guard]);
	assert.ok(out, r.stderr);
	assert.equal(out.marked, false);
	assert.ok(out.sent >= 3, `sent ${out.sent}`);
});

test("not read-only: the client is left as it is", () => {
	const r = spawnSync(process.execPath, ["--require", guard, "-e", `const C = require(${JSON.stringify(client)}); console.log("MARK " + !!C.prototype.__bacnetReadOnlyGuard + " " + (process.env.NODE_OPTIONS || "none"))`], {
		env: { PATH: process.env.PATH },
		encoding: "utf8",
		cwd: __dirname,
	});
	assert.match(r.stdout, /MARK false none/);
});

test("BACNET_POLL_FACTOR: a number of at least 1, else 1", () => {
	const { pollFactor } = require("../../dist/utilities/pollFactor.js");
	assert.equal(pollFactor({}), 1);
	assert.equal(pollFactor({ BACNET_POLL_FACTOR: "3" }), 3);
	assert.equal(pollFactor({ BACNET_POLL_FACTOR: " 2.5 " }), 2.5);
	assert.equal(pollFactor({ BACNET_POLL_FACTOR: "0.2" }), 1);
	assert.equal(pollFactor({ BACNET_POLL_FACTOR: "abc" }), 1);
});
