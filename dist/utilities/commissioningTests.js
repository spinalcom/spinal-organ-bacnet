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
Object.defineProperty(exports, "__esModule", { value: true });
exports.COMMISSIONING_FEATURES = exports.TEST_PRIORITY = exports.PROP_PRESENT_VALUE = void 0;
exports.isPresentValueReadRequest = isPresentValueReadRequest;
exports.isWriteCheckRequest = isWriteCheckRequest;
exports.readPresentValues = readPresentValues;
exports.sameValue = sameValue;
exports.effectiveValue = effectiveValue;
exports.writeCheck = writeCheck;
exports.PROP_PRESENT_VALUE = 85;
exports.TEST_PRIORITY = 16;
/** fonctionnalités annoncées au Studio (attribut bacnetFeatures de l'organ) */
exports.COMMISSIONING_FEATURES = ["liveRead", "writeCheck"];
function isPresentValueReadRequest(request) {
    return !!request && typeof request === "object" && !!request.read && request.read.kind === "presentValue";
}
function isWriteCheckRequest(request) {
    return !!request && typeof request === "object" && !!request.test && request.test.kind === "writeCheck";
}
const TAG_NULL = 0;
function scalar(raw) {
    const entry = Array.isArray(raw === null || raw === void 0 ? void 0 : raw.values) ? raw.values[0] : raw;
    if (entry === undefined || entry === null)
        return null;
    if (typeof entry !== "object")
        return entry;
    if (entry.type === TAG_NULL)
        return null;
    let value = entry.value;
    while (value && typeof value === "object" && "value" in value)
        value = value.value;
    if (value === undefined)
        return null;
    if (value !== null && typeof value === "object")
        return JSON.stringify(value);
    return value;
}
const message = (error) => String((error === null || error === void 0 ? void 0 : error.message) || error || "erreur inconnue");
function readPresentValues(requests, deps) {
    return __awaiter(this, void 0, void 0, function* () {
        const now = deps.now || Date.now;
        const unreachable = new Set();
        const results = [];
        for (const { read } of requests) {
            const key = `${read.address}|${JSON.stringify(read.SADR || null)}`;
            if (unreachable.has(key)) {
                results.push({ skipped: true, error: "non lu : automate sans réponse à une lecture précédente" });
                continue;
            }
            const t0 = now();
            try {
                const raw = yield deps.readProperty(read.address, read.SADR, read.objectId, exports.PROP_PRESENT_VALUE);
                results.push({ value: scalar(raw), ms: now() - t0 });
            }
            catch (error) {
                unreachable.add(key);
                results.push({ error: message(error), ms: now() - t0 });
            }
        }
        return results;
    });
}
function sameValue(a, b) {
    if (a === b)
        return true;
    const x = Number(a);
    const y = Number(b);
    if (typeof a === "boolean" || typeof b === "boolean")
        return Number(a) === Number(b);
    return Number.isFinite(x) && Number.isFinite(y) && Math.abs(x - y) <= 1e-3 * Math.max(1, Math.abs(x));
}
/** valeur appliquée par l'objet : priorité active, sinon valeur de repli */
function effectiveValue(array) {
    if (array.activePriority !== null) {
        const slot = array.slots.find((s) => s.priority === array.activePriority);
        return slot ? slot.value : null;
    }
    return array.relinquishDefault;
}
function writeCheck(test, deps) {
    return __awaiter(this, void 0, void 0, function* () {
        const now = deps.now || Date.now;
        const t0 = now();
        const done = (r) => (Object.assign(Object.assign({}, r), { ms: now() - t0 }));
        if (!deps.canRelease)
            return done({ status: "skipped", reason: "service BACnet trop ancien pour relâcher une priorité : test non réalisé" });
        let before;
        try {
            before = yield deps.readPriorityArray(test.address, test.SADR, test.objectId);
        }
        catch (error) {
            return done({ status: "skipped", reason: `tableau de priorités illisible (objet non commandable ?) : ${message(error)}` });
        }
        const p16 = before.slots.find((s) => s.priority === exports.TEST_PRIORITY);
        if (p16 && p16.value !== null)
            return done({ status: "skipped", reason: `priorité 16 déjà occupée (valeur ${p16.value}) : test non réalisé pour ne pas l'écraser`, activePriority: before.activePriority });
        const value = effectiveValue(before);
        if (value === null || value === undefined || value === "")
            return done({ status: "skipped", reason: "valeur actuelle illisible : test non réalisé", activePriority: before.activePriority });
        const target = { address: test.address, SADR: test.SADR, deviceId: test.deviceId, objectId: test.objectId, priority: exports.TEST_PRIORITY };
        let status = "failed";
        let reason = "";
        let released = false;
        try {
            yield deps.write(Object.assign(Object.assign({}, target), { value }));
            const after = yield deps.readPriorityArray(test.address, test.SADR, test.objectId);
            const written = after.slots.find((s) => s.priority === exports.TEST_PRIORITY);
            if (written && written.value !== null && sameValue(written.value, value)) {
                status = "ok";
                reason = before.activePriority !== null && before.activePriority < exports.TEST_PRIORITY ? `écriture acceptée (masquée par la priorité ${before.activePriority}, sans effet)` : "écriture acceptée et relue";
            }
            else
                reason = written && written.value !== null ? `valeur relue différente (${written.value} au lieu de ${value})` : "écriture acceptée mais absente du tableau de priorités";
        }
        catch (error) {
            reason = `écriture refusée : ${message(error)}`;
        }
        finally {
            // toujours relâcher : la priorité 16 était libre avant le test
            try {
                yield deps.write(Object.assign(Object.assign({}, target), { value: 0, release: true }));
                const final = yield deps.readPriorityArray(test.address, test.SADR, test.objectId);
                const slot = final.slots.find((s) => s.priority === exports.TEST_PRIORITY);
                released = !slot || slot.value === null;
            }
            catch (error) {
                released = false;
            }
        }
        if (!released) {
            status = "failed";
            reason = `${reason ? reason + " ; " : ""}priorité 16 non relâchée : à relâcher depuis la fiche du point`;
        }
        return done({ status, reason, value, activePriority: before.activePriority, released });
    });
}
//# sourceMappingURL=commissioningTests.js.map