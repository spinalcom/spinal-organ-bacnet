"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.DEADBAND_ATTR = void 0;
exports.isAnalogType = isAnalogType;
exports.parseDeadband = parseDeadband;
exports.readListenerDeadband = readListenerDeadband;
exports.exceedsDeadband = exceedsDeadband;
exports.shouldSaveChange = shouldSaveChange;
/*
 * Seuil de variation de l'historique (« bande morte »), réglé automate par automate depuis le Studio
 * (attribut `historyDeadband` de son modèle de supervision). Appliqué aux seules valeurs analogiques, en mode
 * « Sur changement » : une valeur n'est enregistrée que si elle s'écarte assez de la dernière valeur enregistrée.
 *   "0.5" : écart absolu, dans l'unité du point ;  "2%" : écart relatif à la dernière valeur enregistrée.
 * Absent, vide ou 0 : tout changement est enregistré (comportement par défaut).
 */
exports.DEADBAND_ATTR = "historyDeadband";
/** AI, AO, AV, Integer Value, Large Analog Value, Positive Integer Value */
const ANALOG_TYPES = [0, 1, 2, 45, 46, 48];
function isAnalogType(type) {
    return type !== null && type !== undefined && type !== "" && ANALOG_TYPES.includes(Number(type));
}
function parseDeadband(raw) {
    const match = /^\s*(\d+(?:[.,]\d+)?)\s*(%?)\s*$/.exec(String(raw !== null && raw !== void 0 ? raw : ""));
    if (!match)
        return null;
    const value = Number(match[1].replace(",", "."));
    return value > 0 ? { value, relative: match[2] === "%" } : null;
}
function readListenerDeadband(listener) {
    const attr = listener === null || listener === void 0 ? void 0 : listener[exports.DEADBAND_ATTR];
    return parseDeadband(attr && typeof attr.get === "function" ? attr.get() : null);
}
function exceedsDeadband(last, next, deadband) {
    const delta = Math.abs(next - last);
    if (delta === 0)
        return false;
    const threshold = deadband.relative ? (deadband.value / 100) * Math.abs(last) : deadband.value;
    return delta >= threshold - 1e-9 * Math.max(1, threshold);
}
/** dernière valeur enregistrée dans l'historique, par point (en mémoire : inconnue après un redémarrage) */
const lastSaved = new WeakMap();
/** Faut-il enregistrer ce changement ? `previous` : valeur du graphe avant la mise à jour. */
function shouldSaveChange(endpoint, previous, next, deadband) {
    const changed = previous != next;
    const value = Number(next);
    if (!deadband || !Number.isFinite(value))
        return changed;
    const last = lastSaved.get(endpoint);
    if (last === undefined) {
        lastSaved.set(endpoint, value); // première valeur vue : référence
        return changed;
    }
    if (!exceedsDeadband(last, value, deadband))
        return false;
    lastSaved.set(endpoint, value);
    return true;
}
//# sourceMappingURL=historyDeadband.js.map