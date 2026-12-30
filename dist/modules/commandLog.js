"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.commandLog = exports.CommandLog = exports.BoundedLog = exports.COMMAND_LOG_ATTR = void 0;
exports.parseJsonList = parseJsonList;
exports.metaOf = metaOf;
exports.setJsonAttr = setJsonAttr;
/*
 * Journal des commandes envoyées par l'organ : qui, quoi, quand, à quelle priorité, avec quel résultat.
 *
 * Conservé dans le modèle de l'organ (attribut JSON `commandLog`), donc visible de tous les postes du Studio et
 * gardé après un redémarrage. Limité aux MAX_ENTRIES dernières commandes ; les écritures dans le Hub sont
 * regroupées (une rafale de commandes n'envoie pas le journal à chaque fois).
 * `user` est le nom transmis par le Studio ; une commande déposée par un autre programme n'en a pas.
 */
exports.COMMAND_LOG_ATTR = "commandLog";
const MAX_ENTRIES = 300;
const SAVE_DELAY_MS = 2000;
function parseJsonList(json) {
    try {
        const list = JSON.parse(String(json || "[]"));
        return Array.isArray(list) ? list.filter((e) => e && typeof e === "object") : [];
    }
    catch (_a) {
        return [];
    }
}
const text = (value) => (typeof value === "string" && value.trim() ? value.trim().slice(0, 120) : undefined);
/** informations d'affichage jointes à une demande (jamais transmises à l'automate) */
function metaOf(request) {
    const meta = (request === null || request === void 0 ? void 0 : request.meta) || {};
    const result = {};
    for (const key of ["user", "pointName", "deviceName"]) {
        const value = text(meta[key]);
        if (value)
            result[key] = value;
    }
    return result;
}
/** liste bornée gardée dans un attribut JSON du modèle de l'organ, écrite par paquets */
class BoundedLog {
    constructor(attribute, saveDelayMs = SAVE_DELAY_MS, maxEntries = MAX_ENTRIES) {
        this.attribute = attribute;
        this.saveDelayMs = saveDelayMs;
        this.maxEntries = maxEntries;
        this.model = null;
        this.entries = [];
        this.timer = null;
    }
    /** branché au démarrage : reprend le journal déjà enregistré */
    start(organModel) {
        this.model = organModel;
        const attr = organModel === null || organModel === void 0 ? void 0 : organModel[this.attribute];
        const saved = parseJsonList(attr && typeof attr.get === "function" ? attr.get() : "[]");
        this.entries = [...saved, ...this.entries].slice(-this.maxEntries);
    }
    list() {
        return this.entries.slice();
    }
    push(entry) {
        var _a, _b;
        this.entries.push(entry);
        if (this.entries.length > this.maxEntries)
            this.entries.splice(0, this.entries.length - this.maxEntries);
        if (!this.timer && this.model) {
            this.timer = setTimeout(() => this.flush(), this.saveDelayMs);
            (_b = (_a = this.timer).unref) === null || _b === void 0 ? void 0 : _b.call(_a);
        }
    }
    /** écrit tout de suite (arrêt de l'organ) */
    flush() {
        if (this.timer)
            clearTimeout(this.timer);
        const pending = !!this.timer;
        this.timer = null;
        if (!this.model || !pending)
            return;
        setJsonAttr(this.model, this.attribute, this.entries);
    }
}
exports.BoundedLog = BoundedLog;
class CommandLog extends BoundedLog {
    constructor(saveDelayMs, maxEntries) {
        super(exports.COMMAND_LOG_ATTR, saveDelayMs, maxEntries);
    }
    record(target, details) {
        var _a, _b;
        const entry = Object.assign({ at: Date.now(), address: target.address, deviceId: target.deviceId, type: Number((_a = target.objectId) === null || _a === void 0 ? void 0 : _a.type), instance: Number((_b = target.objectId) === null || _b === void 0 ? void 0 : _b.instance) }, details);
        if (entry.error)
            entry.error = String(entry.error).slice(0, 200);
        this.push(entry);
    }
}
exports.CommandLog = CommandLog;
function setJsonAttr(model, name, value) {
    const json = JSON.stringify(value);
    const attr = model === null || model === void 0 ? void 0 : model[name];
    if (attr && typeof attr.set === "function")
        attr.set(json);
    else if (typeof (model === null || model === void 0 ? void 0 : model.add_attr) === "function")
        model.add_attr({ [name]: json });
}
exports.commandLog = new CommandLog();
//# sourceMappingURL=commandLog.js.map