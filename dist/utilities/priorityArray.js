"use strict";
/*
 * Lecture du tableau de priorités de pilotage d'un objet commandable (Priority_Array, propriété 87)
 * et de sa valeur de repli (Relinquish_Default, propriété 104).
 * Le résultat est renvoyé au Studio dans la demande de pilotage, sans rien écrire sur l'automate.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.RELEASE_CAPABILITY = exports.PROP_RELINQUISH_DEFAULT = exports.PROP_PRIORITY_ARRAY = void 0;
exports.isPriorityReleaseRequest = isPriorityReleaseRequest;
exports.isReleasablePriority = isReleasablePriority;
exports.isPriorityReadRequest = isPriorityReadRequest;
exports.formatPriorityArray = formatPriorityArray;
exports.PROP_PRIORITY_ARRAY = 87;
exports.PROP_RELINQUISH_DEFAULT = 104;
/** BACnet application tag NULL : priorité libre */
const TAG_NULL = 0;
/** capacité annoncée par un service BACnet qui écrit bien NULL (et non 0) pour relâcher une priorité */
exports.RELEASE_CAPABILITY = "releasePriority";
function isPriorityReleaseRequest(request) {
    return !!request && typeof request === "object" && !!request.release && request.release.kind === "priority";
}
/** priorité relâchable : 1…16 sauf 6 (Minimum On/Off, gérée par l'automate) */
function isReleasablePriority(priority) {
    return Number.isInteger(priority) && priority >= 1 && priority <= 16 && priority !== 6;
}
function isPriorityReadRequest(request) {
    return !!request && typeof request === "object" && !!request.read && request.read.kind === "priorityArray";
}
function scalar(entry) {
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
/** Données brutes de readProperty (bacstack : { values: [{ type, value }] }) → 16 priorités */
function formatPriorityArray(raw, relinquishRaw, readAt = Date.now()) {
    const values = Array.isArray(raw === null || raw === void 0 ? void 0 : raw.values) ? raw.values : [];
    const slots = Array.from({ length: 16 }, (_, i) => ({ priority: i + 1, value: scalar(values[i]) }));
    const active = slots.find((s) => s.value !== null);
    const relinquishValues = Array.isArray(relinquishRaw === null || relinquishRaw === void 0 ? void 0 : relinquishRaw.values) ? relinquishRaw.values : [];
    return {
        slots,
        activePriority: active ? active.priority : null,
        relinquishDefault: relinquishValues.length ? scalar(relinquishValues[0]) : null,
        readAt,
    };
}
//# sourceMappingURL=priorityArray.js.map