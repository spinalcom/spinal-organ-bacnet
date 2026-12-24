"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.REFUSED_SERVICES = void 0;
exports.guardClient = guardClient;
exports.installReadOnlyGuard = installReadOnlyGuard;
/*
 * BACNET_READ_ONLY, second barrier (the first one is in SpinalPilot and BacnetUtilities.sendPilotRequest):
 * every copy of the BACnet client (bacstack) loaded in this process refuses the services that change a device,
 * whoever calls them. The node processes started from this one load this file first too (NODE_OPTIONS).
 */
const readOnly_1 = require("./readOnly");
const Module = require("module");
/** services that change something on a device (a value, its clock, its objects, its subscriptions, its alarms) */
exports.REFUSED_SERVICES = [
    "writeProperty",
    "writePropertyMultiple",
    "deviceCommunicationControl",
    "reinitializeDevice",
    "writeFile",
    "createObject",
    "deleteObject",
    "addListElement",
    "removeListElement",
    "timeSync",
    "timeSyncUTC",
    "subscribeCOV",
    "subscribeProperty",
    "acknowledgeAlarm",
    "confirmedPrivateTransfer",
    "unconfirmedPrivateTransfer",
    "confirmedEventNotification",
    "unconfirmedEventNotification",
];
const MARK = "__bacnetReadOnlyGuard";
const looksLikeBacnetClient = (x) => typeof x === "function" && !!x.prototype && typeof x.prototype.writeProperty === "function" && typeof x.prototype.readPropertyMultiple === "function";
/** The client class refuses the services above: an error to the callback when there is one, nothing sent either way. */
function guardClient(Client) {
    if (!looksLikeBacnetClient(Client) || Client.prototype[MARK])
        return false;
    for (const name of exports.REFUSED_SERVICES) {
        if (typeof Client.prototype[name] !== "function")
            continue;
        Client.prototype[name] = function (...args) {
            console.error(`[read-only] refused, nothing sent to the device: ${name}`);
            const next = args.length && typeof args[args.length - 1] === "function" ? args[args.length - 1] : null;
            if (next)
                process.nextTick(next, new Error(`${readOnly_1.READ_ONLY_MESSAGE} (${name})`));
        };
    }
    Object.defineProperty(Client.prototype, MARK, { value: true });
    return true;
}
let installed = false;
function installReadOnlyGuard() {
    var _a;
    if (installed)
        return;
    installed = true;
    // the copies already loaded, then every copy loaded later
    for (const key of Object.keys(require.cache))
        guardClient((_a = require.cache[key]) === null || _a === void 0 ? void 0 : _a.exports);
    const load = Module._load;
    Module._load = function (...args) {
        const exported = load.apply(this, args);
        guardClient(exported);
        return exported;
    };
    // the node processes started from this one
    const option = `--require ${JSON.stringify(__filename)}`;
    if (!(process.env.NODE_OPTIONS || "").includes(option))
        process.env.NODE_OPTIONS = `${process.env.NODE_OPTIONS || ""} ${option}`.trim();
}
try {
    require("dotenv").config();
}
catch (e) {
    // no dotenv here: the environment of the process only
}
if ((0, readOnly_1.isReadOnly)())
    installReadOnlyGuard();
//# sourceMappingURL=readOnlyGuard.js.map