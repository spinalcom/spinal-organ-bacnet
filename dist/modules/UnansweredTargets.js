"use strict";
var __awaiter = (this && this.__awaiter) || function (thisArg, _arguments, P, generator) {
    function adopt(value) { return value instanceof P ? value : new P(function (resolve) { resolve(value); }); }
    return new (P || (P = Promise))(function (resolve, reject) {
        function fulfilled(value) { try { step(generator.next(value)); } catch (e) { reject(e); } }
        function rejected(value) { try { step(generator["throw"](value)); } catch (e) { reject(e); } }
        function step(result) { result.done ? resolve(result.value) : adopt(result.value).then(fulfilled, rejected); }
        step((generator = generator.apply(thisArg, _arguments || [])).next());
    });
};
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.unansweredWatch = exports.UNANSWERED_ATTR = void 0;
exports.trackableTargets = trackableTargets;
exports.mergeDiscovery = mergeDiscovery;
exports.pendingTargets = pendingTargets;
exports.watchedTargets = watchedTargets;
exports.applyProbe = applyProbe;
exports.parseList = parseList;
/*
 * IP d'une découverte unicast qui n'ont pas répondu : mémorisées dans le modèle de l'organ (attribut
 * « unansweredTargets », JSON) pour le rapport de commissioning du Studio. Seules celles que l'intégrateur
 * a choisi de surveiller depuis le Studio (`watched`) sont resondées périodiquement (Who-Is unicast, sans
 * rien créer dans le graphe) ; `probeNow` demande une sonde immédiate. Une IP qui répond est marquée
 * « answered » : le Studio prévient l'utilisateur, qui crée l'automate par une découverte.
 *
 * Seules les adresses saisies une par une sont suivies : les plages et sous-réseaux (`range: true`) ne le sont pas.
 */
const BacnetUtilities_1 = __importDefault(require("../utilities/BacnetUtilities"));
exports.UNANSWERED_ATTR = "unansweredTargets";
const MAX_ENTRIES = 500;
const host = (address) => String(address || "").trim().split(":")[0];
/** cibles unicast saisies une par une (ni BBMD, ni plage / sous-réseau) */
function trackableTargets(targets = []) {
    return targets.filter((t) => t && (!t.process || t.process === "unicast") && !t.range && String(t.address || "").trim());
}
function respondedHosts(devices = []) {
    return new Set(devices.map((d) => host(String(d.address || ""))).filter(Boolean));
}
/**
 * Résultat d'une découverte unicast : les cibles muettes sont ajoutées (ou leur compteur augmente),
 * celles qui ont répondu sont retirées.
 */
function mergeDiscovery(list, { targets, devices, network, settings, now = Date.now() }) {
    const tracked = trackableTargets(targets);
    const responded = respondedHosts(devices);
    const byAddress = new Map(list.map((e) => [e.address, e]));
    for (const t of tracked) {
        const address = String(t.address).trim();
        if (responded.has(host(address))) {
            byAddress.delete(address);
            continue;
        }
        const previous = byAddress.get(address);
        const deviceId = t.deviceId === undefined || t.deviceId === "" ? "" : Number(t.deviceId);
        byAddress.set(address, {
            address,
            deviceId,
            network,
            settings,
            firstMissedAt: previous && !previous.answered ? previous.firstMissedAt : now,
            lastProbeAt: now,
            attempts: previous && !previous.answered ? previous.attempts + 1 : 1,
            answered: null,
            watched: !!(previous && previous.watched),
            probeNow: false,
        });
    }
    return Array.from(byAddress.values())
        .sort((a, b) => b.lastProbeAt - a.lastProbeAt)
        .slice(0, MAX_ENTRIES);
}
/** cibles encore muettes */
function pendingTargets(list) {
    return list.filter((e) => !e.answered);
}
/** cibles muettes que l'intégrateur surveille (les seules resondées) */
function watchedTargets(list) {
    return list.filter((e) => !e.answered && e.watched);
}
/** Résultat d'une sonde : les cibles qui ont répondu sont marquées, les autres comptent une tentative de plus. */
function applyProbe(list, probed, devices, now = Date.now()) {
    const probedSet = new Set(probed);
    const answered = [];
    const next = list.map((e) => {
        if (e.answered || !probedSet.has(e.address))
            return e;
        const device = devices.find((d) => host(String(d.address || "")) === host(e.address));
        if (!device)
            return Object.assign(Object.assign({}, e), { lastProbeAt: now, attempts: e.attempts + 1, probeNow: false });
        const done = Object.assign(Object.assign({}, e), { lastProbeAt: now, probeNow: false, answered: { at: now, deviceId: Number(device.deviceId), name: String(device.name || ""), vendorId: device.vendorId, address: String(device.address || e.address) } });
        answered.push(done);
        return done;
    });
    return { list: next, answered };
}
function parseList(json) {
    try {
        const list = JSON.parse(String(json || "[]"));
        return Array.isArray(list) ? list.filter((e) => e && typeof e.address === "string") : [];
    }
    catch (_a) {
        return [];
    }
}
/* ------------------------------------------------------------------ suivi */
const PROBE_MS = (() => {
    const v = Number.parseInt(process.env.BACNET_UNANSWERED_PROBE_MS || "", 10);
    return Number.isFinite(v) && v >= 0 ? v : 5 * 60000;
})();
class UnansweredWatch {
    constructor() {
        this.model = null;
        this.timer = null;
        this.probing = false;
        this.soon = null;
        this.binds = [];
        this.attrBound = false;
    }
    /** branché au démarrage de l'organ sur son modèle (SpinalOrganConfigModel) */
    start(organModel, probeMs = PROBE_MS) {
        var _a, _b;
        this.stop();
        this.model = organModel;
        if (probeMs > 0) {
            this.timer = setInterval(() => void this.probe(), probeMs);
            (_b = (_a = this.timer).unref) === null || _b === void 0 ? void 0 : _b.call(_a);
        }
        this.bindRequests();
    }
    stop() {
        if (this.timer)
            clearInterval(this.timer);
        if (this.soon)
            clearTimeout(this.soon);
        this.timer = this.soon = null;
        this.binds.forEach((fn) => fn());
        this.binds = [];
        this.attrBound = false;
    }
    /** surveillance activée depuis le Studio (`probeNow`) : sonde sans attendre la prochaine période */
    bindRequests() {
        const model = this.model;
        if (!model || typeof model.bind !== "function")
            return;
        const check = () => {
            this.attachAttr();
            if (this.read().some((e) => e.probeNow && e.watched && !e.answered))
                this.probeSoon();
        };
        const p = model.bind(check, false);
        this.binds.push(() => { var _a; return (_a = model.unbind) === null || _a === void 0 ? void 0 : _a.call(model, p); });
        this.attachAttr();
    }
    attachAttr() {
        var _a;
        const attr = (_a = this.model) === null || _a === void 0 ? void 0 : _a[exports.UNANSWERED_ATTR];
        if (this.attrBound || !attr || typeof attr.bind !== "function")
            return;
        this.attrBound = true;
        const p = attr.bind(() => {
            if (this.read().some((e) => e.probeNow && e.watched && !e.answered))
                this.probeSoon();
        }, false);
        this.binds.push(() => { var _a; return (_a = attr.unbind) === null || _a === void 0 ? void 0 : _a.call(attr, p); });
    }
    probeSoon() {
        var _a, _b;
        if (this.soon)
            return;
        this.soon = setTimeout(() => {
            this.soon = null;
            void this.probe();
        }, 500);
        (_b = (_a = this.soon).unref) === null || _b === void 0 ? void 0 : _b.call(_a);
    }
    read() {
        var _a;
        const attr = (_a = this.model) === null || _a === void 0 ? void 0 : _a[exports.UNANSWERED_ATTR];
        return parseList(attr && typeof attr.get === "function" ? attr.get() : "[]");
    }
    write(list) {
        if (!this.model)
            return;
        const json = JSON.stringify(list);
        const attr = this.model[exports.UNANSWERED_ATTR];
        if (attr && typeof attr.set === "function")
            attr.set(json);
        else if (typeof this.model.add_attr === "function")
            this.model.add_attr({ [exports.UNANSWERED_ATTR]: json });
    }
    /** appelé à la fin de chaque découverte (unicast) */
    recordDiscovery(networkInfo, devices, network) {
        if (!this.model || (networkInfo === null || networkInfo === void 0 ? void 0 : networkInfo.mode) !== "unicast")
            return;
        const settings = {
            port: Number(networkInfo.port) || 47808,
            interface: String(networkInfo.interface || ""),
            apduTimeout: Number(networkInfo.apduTimeout) || 3000,
            broadcastAddress: String(networkInfo.broadcastAddress || "255.255.255.255"),
        };
        const before = this.read();
        const next = mergeDiscovery(before, { targets: networkInfo.ips || [], devices, network, settings });
        const silent = pendingTargets(next).length;
        const watched = watchedTargets(next).length;
        if (silent)
            console.log(`[unanswered] ${silent} IP sans réponse (dont ${watched} surveillée(s), resondées toutes les ${Math.round(PROBE_MS / 1000)} s)`);
        this.write(next);
    }
    /** resonde les IP muettes (par réglages réseau) ; une sonde à la fois */
    probe() {
        return __awaiter(this, void 0, void 0, function* () {
            var _a, _b;
            if (this.probing || !this.model)
                return [];
            this.probing = true;
            const answeredAll = [];
            try {
                const groups = new Map();
                for (const e of watchedTargets(this.read())) {
                    const key = `${e.settings.port}|${e.settings.interface}|${e.settings.apduTimeout}`;
                    groups.set(key, (groups.get(key) || []).concat([e]));
                }
                for (const entries of groups.values()) {
                    const s = entries[0].settings;
                    const networkInfo = Object.assign(Object.assign({ mode: "unicast" }, s), { ips: entries.map((e) => ({ address: e.address, deviceId: e.deviceId, process: "unicast" })) });
                    let devices = [];
                    try {
                        devices = (yield BacnetUtilities_1.default.discoverDevices(networkInfo, { timeoutMs: 60000 + Math.ceil(entries.length / 8) * s.apduTimeout * 3 })) || [];
                    }
                    catch (_c) {
                        devices = [];
                    }
                    // relu juste avant l'écriture : le Studio a pu retirer des entrées entre-temps
                    const { list, answered } = applyProbe(this.read(), entries.map((e) => e.address), devices);
                    for (const e of answered)
                        console.log(`[unanswered] ${e.address} répond maintenant : « ${(_a = e.answered) === null || _a === void 0 ? void 0 : _a.name} » #${(_b = e.answered) === null || _b === void 0 ? void 0 : _b.deviceId} (réseau ${e.network})`);
                    answeredAll.push(...answered);
                    this.write(list);
                }
            }
            finally {
                this.probing = false;
            }
            return answeredAll;
        });
    }
}
exports.unansweredWatch = new UnansweredWatch();
//# sourceMappingURL=UnansweredTargets.js.map