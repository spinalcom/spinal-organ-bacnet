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
var __rest = (this && this.__rest) || function (s, e) {
    var t = {};
    for (var p in s) if (Object.prototype.hasOwnProperty.call(s, p) && e.indexOf(p) < 0)
        t[p] = s[p];
    if (s != null && typeof Object.getOwnPropertySymbols === "function")
        for (var i = 0, p = Object.getOwnPropertySymbols(s); i < p.length; i++) {
            if (e.indexOf(p[i]) < 0 && Object.prototype.propertyIsEnumerable.call(s, p[i]))
                t[p[i]] = s[p[i]];
        }
    return t;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.TimedReleases = exports.KeyedLock = exports.MAX_DURATION_S = exports.MIN_DURATION_S = exports.TIMED_RELEASES_ATTR = void 0;
exports.isTimedWriteRequest = isTimedWriteRequest;
exports.targetKey = targetKey;
/*
 * Commandes temporaires : une valeur est écrite à une priorité, puis l'organ relâche cette priorité (NULL)
 * au bout de la durée demandée, même si le Studio est fermé.
 *
 * - L'échéance est enregistrée dans le modèle de l'organ (attribut JSON `timedReleases`) AVANT l'écriture :
 *   un organ redémarré entre-temps relâche quand même.
 * - La priorité n'est relâchée que si elle contient encore la valeur écrite : si quelqu'un l'a changée,
 *   sa valeur est laissée en place.
 * - Une nouvelle commande ou un relâchement manuel sur le même objet et la même priorité annule l'échéance.
 * - Automate injoignable à l'échéance : nouvel essai (30 s, puis de plus en plus espacé, 5 min au plus).
 */
const priorityArray_1 = require("../utilities/priorityArray");
const commissioningTests_1 = require("../utilities/commissioningTests");
const commandLog_1 = require("./commandLog");
exports.TIMED_RELEASES_ATTR = "timedReleases";
exports.MIN_DURATION_S = 60;
exports.MAX_DURATION_S = 7 * 24 * 3600;
const RETRY_MS = [30000, 60000, 120000, 300000];
function isTimedWriteRequest(request) {
    return !!request && typeof request === "object" && !!request.timed && request.timed.kind === "write";
}
function targetKey(target) {
    var _a, _b, _c;
    return `${(_a = target.deviceId) !== null && _a !== void 0 ? _a : target.address}|${(_b = target.objectId) === null || _b === void 0 ? void 0 : _b.type}:${(_c = target.objectId) === null || _c === void 0 ? void 0 : _c.instance}|${Number(target.priority) || 16}`;
}
/** exécute les actions d'une même clé l'une après l'autre (commande et relâchement automatique ne se croisent pas) */
class KeyedLock {
    constructor() {
        this.tails = new Map();
    }
    run(key, action) {
        const previous = this.tails.get(key) || Promise.resolve();
        const next = previous.catch(() => undefined).then(action);
        this.tails.set(key, next);
        const clear = () => {
            if (this.tails.get(key) === next)
                this.tails.delete(key);
        };
        next.then(clear, clear);
        return next;
    }
}
exports.KeyedLock = KeyedLock;
class TimedReleases {
    constructor(deps, log = commandLog_1.commandLog, retryMs = RETRY_MS, minDurationS = exports.MIN_DURATION_S) {
        this.deps = deps;
        this.log = log;
        this.retryMs = retryMs;
        this.minDurationS = minDurationS;
        this.lock = new KeyedLock();
        this.model = null;
        this.items = new Map();
    }
    /** branché au démarrage (service BACnet connecté) : reprend les échéances enregistrées, même dépassées */
    start(organModel) {
        this.model = organModel;
        const attr = organModel === null || organModel === void 0 ? void 0 : organModel[exports.TIMED_RELEASES_ATTR];
        const saved = (0, commandLog_1.parseJsonList)(attr && typeof attr.get === "function" ? attr.get() : "[]");
        for (const entry of saved) {
            if (!entry.objectId || !entry.address || !Number.isFinite(entry.releaseAt))
                continue;
            const key = targetKey(entry);
            if (!this.items.has(key))
                this.schedule(key, entry);
        }
        if (this.items.size)
            console.log(`[timed release] ${this.items.size} commande(s) temporaire(s) à relâcher`);
    }
    stop() {
        for (const item of this.items.values())
            if (item.timer)
                clearTimeout(item.timer);
        this.items.clear();
    }
    list() {
        return Array.from(this.items.values(), (item) => item.entry).sort((a, b) => a.releaseAt - b.releaseAt);
    }
    /** écrit la valeur et programme le relâchement ; lève une erreur sans rien écrire si le relâchement n'est pas possible */
    write(request_1) {
        return __awaiter(this, arguments, void 0, function* (request, meta = {}) {
            const _a = request.timed, { kind, durationS, value } = _a, target = __rest(_a, ["kind", "durationS", "value"]);
            const seconds = Number(durationS);
            if (!(0, priorityArray_1.isReleasablePriority)(target.priority))
                throw new Error(`priorité ${target.priority} non relâchable`);
            if (!Number.isFinite(seconds) || seconds < this.minDurationS || seconds > exports.MAX_DURATION_S)
                throw new Error(`durée invalide (${durationS} s) : entre 1 minute et 7 jours`);
            if (value === null || value === undefined || value === "")
                throw new Error("valeur absente");
            if (!this.deps.canRelease())
                throw new Error("service BACnet trop ancien pour relâcher une priorité : mettez-le à jour");
            const key = targetKey(target);
            return this.lock.run(key, () => __awaiter(this, void 0, void 0, function* () {
                // objet sans tableau de priorités : on ne pourrait jamais le relâcher, donc on n'écrit pas
                yield this.deps.readPriorityArray(target.address, target.SADR, target.objectId);
                const previous = this.items.get(key);
                const entry = Object.assign(Object.assign(Object.assign({}, target), meta), { value, releaseAt: Date.now() + seconds * 1000 });
                this.schedule(key, entry);
                this.save();
                try {
                    yield this.deps.write(Object.assign(Object.assign({}, target), { value }));
                }
                catch (error) {
                    // refusée : l'échéance précédente (valeur encore en place) reprend
                    if (previous)
                        this.schedule(key, previous.entry);
                    else
                        this.remove(key);
                    this.save();
                    throw error;
                }
                const array = yield this.deps.readPriorityArray(target.address, target.SADR, target.objectId);
                return { array, releaseAt: entry.releaseAt };
            }));
        });
    }
    /** commande ou relâchement manuel sur cette priorité : l'échéance automatique n'a plus lieu d'être */
    cancel(target) {
        const key = targetKey(target);
        if (!this.items.has(key))
            return false;
        this.remove(key);
        this.save();
        return true;
    }
    remove(key) {
        const item = this.items.get(key);
        if (item === null || item === void 0 ? void 0 : item.timer)
            clearTimeout(item.timer);
        this.items.delete(key);
    }
    save() {
        if (this.model)
            (0, commandLog_1.setJsonAttr)(this.model, exports.TIMED_RELEASES_ATTR, this.list());
    }
    schedule(key, entry, delay = Math.max(0, entry.releaseAt - Date.now()), attempts = 0) {
        var _a, _b;
        this.remove(key);
        const item = { entry, attempts };
        item.timer = setTimeout(() => void this.release(key, entry), delay);
        (_b = (_a = item.timer).unref) === null || _b === void 0 ? void 0 : _b.call(_a);
        this.items.set(key, item);
    }
    release(key, entry) {
        return this.lock.run(key, () => __awaiter(this, void 0, void 0, function* () {
            var _a, _b;
            const item = this.items.get(key);
            if (!item || item.entry !== entry)
                return; // annulée ou remplacée pendant l'attente
            const { value, releaseAt, user, pointName, deviceName } = entry, target = __rest(entry, ["value", "releaseAt", "user", "pointName", "deviceName"]);
            const meta = { user, pointName, deviceName };
            const label = `${target.address} ${target.objectId.type}:${target.objectId.instance} P${target.priority}`;
            try {
                if (!this.deps.canRelease())
                    throw new Error("service BACnet trop ancien pour relâcher une priorité");
                const array = yield this.deps.readPriorityArray(target.address, target.SADR, target.objectId);
                const slot = array.slots.find((s) => s.priority === target.priority);
                const current = slot ? slot.value : null;
                if (current !== null && (0, commissioningTests_1.sameValue)(current, value)) {
                    const request = Object.assign(Object.assign({}, target), { value: 0, release: true });
                    yield this.deps.write(request);
                    this.log.record(target, Object.assign({ action: "autoRelease", priority: target.priority, ok: true }, meta));
                    console.log(`[timed release] ${label} relâchée`);
                    (_b = (_a = this.deps).refresh) === null || _b === void 0 ? void 0 : _b.call(_a, request);
                }
                else if (current !== null) {
                    this.log.record(target, Object.assign({ action: "autoRelease", priority: target.priority, value: current, ok: false, error: `valeur changée entre-temps (${current}) : laissée en place` }, meta));
                }
                if (this.items.get(key) !== item)
                    return;
                this.remove(key);
                this.save();
            }
            catch (error) {
                if (this.items.get(key) !== item)
                    return;
                const delay = this.retryMs[Math.min(item.attempts, this.retryMs.length - 1)];
                if (item.attempts === 0) {
                    console.error(`[timed release] ${label} non relâchée : ${(error === null || error === void 0 ? void 0 : error.message) || error} ; nouvel essai jusqu'au retour de l'automate`);
                    this.log.record(target, Object.assign({ action: "autoRelease", priority: target.priority, ok: false, error: `${(error === null || error === void 0 ? void 0 : error.message) || error} (nouveaux essais automatiques)` }, meta));
                }
                this.schedule(key, entry, delay, item.attempts + 1);
            }
        }));
    }
}
exports.TimedReleases = TimedReleases;
//# sourceMappingURL=TimedReleases.js.map