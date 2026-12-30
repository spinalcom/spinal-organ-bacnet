"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.eventLog = exports.EventLog = exports.LOST_AFTER_FAILURES = exports.EVENT_LOG_ATTR = void 0;
/*
 * Journal des événements constatés par la supervision : alarmes apparues ou disparues, automates perdus ou revenus.
 *
 * Écrit dans le log de l'organ (console.warn : console.log est coupé hors DEBUG_LOGS) et gardé dans son modèle
 * (attribut JSON `eventLog`, MAX_ENTRIES dernières entrées) pour l'assistant du Studio.
 * Seuls les points supervisés sont vus, à leur fréquence de lecture près, et seulement quand l'organ tourne.
 */
const commandLog_1 = require("./commandLog");
const alarmPoints_1 = require("../utilities/alarmPoints");
const pointStatus_1 = require("../utilities/pointStatus");
exports.EVENT_LOG_ATTR = "eventLog";
/** lectures de suite sans réponse avant de déclarer un automate perdu : un paquet perdu ne suffit pas */
exports.LOST_AFTER_FAILURES = 3;
/** erreurs du service BACnet ou de sa liaison : elles ne disent rien de l'automate */
const SERVICE_ERRORS = new Set(["disconnected", "timeout", "stalled"]);
const MESSAGES = { alarmOn: "ALARME apparue", alarmOff: "alarme disparue", deviceLost: "automate PERDU", deviceBack: "automate de nouveau joignable" };
const START_OF = { alarmOff: "alarmOn", deviceBack: "deviceLost" };
const keyOf = (device) => `${device.address}|${device.deviceId}`;
const attr = (node, name) => { var _a, _b, _c, _d; return String((_d = (_c = (_b = (_a = node === null || node === void 0 ? void 0 : node.info) === null || _a === void 0 ? void 0 : _a[name]) === null || _b === void 0 ? void 0 : _b.get) === null || _c === void 0 ? void 0 : _c.call(_b)) !== null && _d !== void 0 ? _d : ""); };
const duration = (ms) => {
    const min = Math.round(ms / 60000);
    return min < 1 ? "moins d'une minute" : min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${min % 60} min`;
};
class EventLog extends commandLog_1.BoundedLog {
    constructor(saveDelayMs, maxEntries) {
        super(exports.EVENT_LOG_ATTR, saveDelayMs, maxEntries);
        /** dernier état connu de chaque alarme : le graphe peut être mis à jour par d'autres (relecture, Studio) */
        this.alarms = new WeakMap();
        this.failures = new Map();
        this.lost = new Set();
    }
    /** reprend le journal : un automate perdu avant l'arrêt n'est pas annoncé une seconde fois */
    start(organModel) {
        super.start(organModel);
        for (const e of this.entries) {
            if (e.kind === "deviceLost")
                this.lost.add(keyOf(e));
            else if (e.kind === "deviceBack")
                this.lost.delete(keyOf(e));
        }
    }
    /** valeur lue d'un point tout ou rien ; `previous` : valeur du graphe avant cette lecture */
    pointRead(device, child, node, previous) {
        var _a, _b;
        try {
            const name = String(node.getName().get() || "") || attr(node, "description");
            if (!device || !(0, alarmPoints_1.isAlarmPoint)(child.type, name))
                return;
            const labels = attr(node, pointStatus_1.STATE_LABELS_ATTR);
            const on = (0, alarmPoints_1.alarmState)(child.currentValue, labels);
            if (on === undefined)
                return; // point en erreur : l'alarme n'a pas disparu
            const before = (_b = (_a = this.alarms.get(node)) !== null && _a !== void 0 ? _a : (0, alarmPoints_1.alarmState)(previous, labels)) !== null && _b !== void 0 ? _b : false;
            this.alarms.set(node, on);
            if (on === before)
                return;
            this.add(on ? "alarmOn" : "alarmOff", device, Object.assign({ type: Number(child.type), instance: Number(child.id), pointName: name.slice(0, 120) }, ((0, alarmPoints_1.isSummaryAlarm)(name) && { summary: true })));
        }
        catch (error) {
            console.error("[eventLog]", error); // le journal ne doit jamais empêcher la mise à jour du point
        }
    }
    deviceAnswered(device) {
        if (!device)
            return;
        const key = keyOf(device);
        this.failures.delete(key);
        if (this.lost.delete(key))
            this.add("deviceBack", device);
    }
    deviceFailed(device, error) {
        if (!device || SERVICE_ERRORS.has(error === null || error === void 0 ? void 0 : error.code))
            return;
        const key = keyOf(device);
        if (this.lost.has(key))
            return;
        const count = (this.failures.get(key) || 0) + 1;
        this.failures.set(key, count);
        if (count < exports.LOST_AFTER_FAILURES)
            return;
        this.failures.delete(key);
        this.lost.add(key);
        this.add("deviceLost", device, { error: String((error === null || error === void 0 ? void 0 : error.message) || error || "").slice(0, 200) });
    }
    add(kind, device, details = {}) {
        const entry = Object.assign({ at: Date.now(), kind, deviceId: Number(device.deviceId), deviceName: device.name, address: device.address }, details);
        const since = START_OF[kind] && this.startOf(entry, START_OF[kind]);
        if (since)
            entry.since = since;
        this.push(entry);
        const point = entry.pointName ? ` : « ${entry.pointName} » (objet ${entry.type}:${entry.instance})` : "";
        console.warn(`[événement] ${new Date(entry.at).toISOString()} ${MESSAGES[kind]} - ${device.name || "sans nom"} #${device.deviceId} ${device.address}${point}${since ? ` après ${duration(entry.at - since)}` : ""}${entry.error ? ` (${entry.error})` : ""}`);
    }
    startOf(entry, kind) {
        for (let i = this.entries.length - 1; i >= 0; i--) {
            const e = this.entries[i];
            if (e.kind === kind && e.deviceId === entry.deviceId && e.address === entry.address && e.type === entry.type && e.instance === entry.instance)
                return e.at;
        }
        return undefined;
    }
}
exports.EventLog = EventLog;
exports.eventLog = new EventLog();
//# sourceMappingURL=eventLog.js.map