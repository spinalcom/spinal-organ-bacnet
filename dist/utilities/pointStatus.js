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
exports.STATE_LABELS_ATTR = exports.POINT_VALUES_CAPABILITY = exports.POINT_STATUS_CAPABILITY = void 0;
exports.isPointStatusRequest = isPointStatusRequest;
exports.labelsOf = labelsOf;
exports.readPointStatus = readPointStatus;
exports.saveStateLabels = saveStateLabels;
exports.POINT_STATUS_CAPABILITY = "pointStatus";
/** le service sait lire Present_Value avec l'état */
exports.POINT_VALUES_CAPABILITY = "pointValues";
exports.STATE_LABELS_ATTR = "stateLabels";
const MAX_OBJECTS = 100;
function isPointStatusRequest(request) {
    return !!request && typeof request === "object" && !!request.read && request.read.kind === "pointStatus" && Array.isArray(request.read.objects);
}
/** libellés d'un point, ou null s'il n'en a pas (textes vides ignorés) */
function labelsOf(status) {
    const labels = {};
    const add = (key, label) => {
        const clean = String(label !== null && label !== void 0 ? label : "").trim();
        if (clean)
            labels[key] = clean;
    };
    (status.stateText || []).forEach((label, i) => add(i + 1, label)); // l'état 1 est le premier libellé
    add(0, status.inactiveText);
    add(1, status.stateText ? status.stateText[0] : status.activeText);
    return Object.keys(labels).length ? labels : null;
}
function readPointStatus(_a, reader_1) {
    return __awaiter(this, arguments, void 0, function* ({ read }, reader) {
        if (read.objects.length > MAX_OBJECTS)
            throw new Error(`trop d'objets dans une demande (${MAX_OBJECTS} au plus)`);
        const objects = read.objects.map(({ type, instance }) => ({ type: Number(type), instance: Number(instance) }));
        const list = yield reader({ address: read.address, SADR: read.SADR, deviceId: read.deviceId }, objects, !!read.texts, !!read.values);
        const points = list.map((_a) => {
            var { stateText, activeText, inactiveText } = _a, status = __rest(_a, ["stateText", "activeText", "inactiveText"]);
            const labels = labelsOf({ stateText, activeText, inactiveText });
            return labels ? Object.assign(Object.assign({}, status), { labels }) : status;
        });
        return { points, readAt: Date.now() };
    });
}
/** types d'objets ayant des libellés d'états : BI, BO, BV, MSI, MSO, MSV */
const LABELLED_TYPES = [3, 4, 5, 13, 14, 19];
const LABEL_CHUNK = 50;
/**
 * Lit et enregistre les libellés des points tout ou rien et multi-états d'un automate (à la suite d'une lecture
 * de ses objets). `endpoints` : clé `${type}_${instance}` → nœud. Rend le nombre de points étiquetés.
 */
function saveStateLabels(device, endpoints, reader, setAttr) {
    return __awaiter(this, void 0, void 0, function* () {
        const objects = Object.keys(endpoints)
            .map((key) => key.split("_").map(Number))
            .filter(([type, instance]) => LABELLED_TYPES.includes(type) && Number.isInteger(instance))
            .map(([type, instance]) => ({ type, instance }));
        let saved = 0;
        for (let i = 0; i < objects.length; i += LABEL_CHUNK) {
            for (const status of yield reader(device, objects.slice(i, i + LABEL_CHUNK), true)) {
                const labels = labelsOf(status);
                const node = endpoints[`${status.type}_${status.instance}`];
                if (!labels || !node)
                    continue;
                setAttr(node.info, exports.STATE_LABELS_ATTR, JSON.stringify(labels));
                saved++;
            }
        }
        return saved;
    });
}
//# sourceMappingURL=pointStatus.js.map