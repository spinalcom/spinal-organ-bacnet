"use strict";
/*
 * Copyright 2026 SpinalCom - www.spinalcom.com
 *
 * This file is part of SpinalCore.
 *
 * Please read all of the following terms and conditions
 * of the Free Software license Agreement ("Agreement")
 * carefully.
 *
 * This Agreement is a legally binding contract between
 * the Licensee (as defined below) and SpinalCom that
 * sets forth the terms and conditions that govern your
 * use of the Program. By installing and/or using the
 * Program, you agree to abide by all the terms and
 * conditions stated or referenced herein.
 *
 * If you do not agree to abide by these terms and
 * conditions, do not demonstrate your acceptance and do
 * not install or use the Program.
 * You should have received a copy of the license along
 * with this file. If not, see
 * <http://resources.spinalcom.com/licenses.pdf>.
 */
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
exports.PROFILE_CONTEXT_TYPE = exports.DEFAULT_PROFILE_INTERVALS = exports.PROFILE_OBJECT_TYPES = void 0;
exports.intervalKey = intervalKey;
exports.autoProfileEnabled = autoProfileEnabled;
exports.getProfileContext = getProfileContext;
exports.readDeviceObjects = readDeviceObjects;
exports.objectSignature = objectSignature;
exports.findTemplateProfile = findTemplateProfile;
exports.profileIntervalsOf = profileIntervalsOf;
exports.syncDeviceProfile = syncDeviceProfile;
exports.linkProfileToDevice = linkProfileToDevice;
/*
 * Profil automatique d'un automate : après chaque lecture de ses objets, l'organ
 *  - crée un profil à partir des endpoints de l'automate et le lie à l'automate (comme « Link to profile »,
 *    ce qui garde la liaison BIM), si aucun profil n'est lié ;
 *  - tient à jour le profil automatique déjà lié : nouveaux objets ajoutés, noms mis à jour, intervalle de
 *    supervision de chaque objet aligné sur celui de sa famille (`autoIntervals`), objets disparus retirés de la
 *    supervision (mais gardés dans le profil : leurs liens BIM restent valides).
 * Un profil créé à la main (sans `info.autoProfile`) n'est jamais modifié.
 *
 * Structure (identique au plugin « device profile », lue par ProfileManager) :
 *   deviceProfileContext ─hasDevice→ deviceProfile ─hasParts→ device (profil)
 *     ─hasBacnetValues→ BacnetValues ─has<Groupe>s→ groupe ─has<Groupe>→ item (attributs « default » : IDX, NAME, type, typeId)
 *     ─hasGlobalSupervision→ Supervision ─hasGlobalMeasures→ Measures ─hasIntervalTimeNode→ intervalle ─hasIntervalTime→ items
 */
const spinal_model_graph_1 = require("spinal-model-graph");
const spinal_env_viewer_graph_service_1 = require("spinal-env-viewer-graph-service");
const spinal_env_viewer_plugin_documentation_service_1 = require("spinal-env-viewer-plugin-documentation-service");
const spinal_model_bmsnetwork_1 = require("spinal-model-bmsnetwork");
const crypto_1 = require("crypto");
const supervisionRules_1 = require("./supervisionRules");
/** Types d'objets repris dans un profil (noms compatibles avec ProfileManager et le plugin device profile) */
exports.PROFILE_OBJECT_TYPES = {
    0: { group: "Analog Input", groupType: "analogInputs", groupRel: "hasAnalogInputs", itemType: "analogInput", itemRel: "hasAnalogInput", category: "inputs" },
    1: { group: "Analog Output", groupType: "analogOutputs", groupRel: "hasAnalogOutputs", itemType: "analogOutput", itemRel: "hasAnalogOutput", category: "outputs" },
    2: { group: "Analog Values", groupType: "analogValues", groupRel: "hasAnalogValues", itemType: "analogValue", itemRel: "hasAnalogValue", category: "values" },
    3: { group: "Binary Input", groupType: "binaryInputs", groupRel: "hasBinaryInputs", itemType: "binaryInput", itemRel: "hasBinaryInput", category: "inputs" },
    4: { group: "Binary Output", groupType: "binaryOutputs", groupRel: "hasBinaryOutputs", itemType: "binaryOutput", itemRel: "hasBinaryOutput", category: "outputs" },
    5: { group: "Binary Values", groupType: "binaryValues", groupRel: "hasBinaryValues", itemType: "binaryValue", itemRel: "hasBinaryValue", category: "values" },
    12: { group: "Loop", groupType: "loopValues", groupRel: "hasLoopValues", itemType: "loopValue", itemRel: "hasLoopValue", category: "others" },
    13: { group: "Multi State Input", groupType: "multiStateInputs", groupRel: "hasMultiStateInputs", itemType: "multiStateInput", itemRel: "hasMultiStateInput", category: "inputs" },
    14: { group: "Multi State Output", groupType: "multiStateOutputs", groupRel: "hasMultiStateOutputs", itemType: "multiStateOutput", itemRel: "hasMultiStateOutput", category: "outputs" },
    19: { group: "Multi-State Value", groupType: "multiStateValues", groupRel: "hasMultiStateValues", itemType: "multiStateValue", itemRel: "hasMultiStateValue", category: "values" },
    39: { group: "Bit_String", groupType: "bitStringValues", groupRel: "hasBitStringValues", itemType: "bitstringValue", itemRel: "hasBitStringValue", category: "others" },
    40: { group: "CharacterString Value", groupType: "characterstringValues", groupRel: "hasCharacterstringValues", itemType: "characterstringValue", itemRel: "hasCharacterstringValue", category: "others" },
    45: { group: "Integer Value", groupType: "integerValues", groupRel: "hasIntegerValues", itemType: "integerValue", itemRel: "hasIntegerValue", category: "values" },
    46: { group: "Large Analog Value", groupType: "largeAnalogValues", groupRel: "hasLargeAnalogValues", itemType: "largeAnalogValue", itemRel: "hasLargeAnalogValue", category: "values" },
    48: { group: "Positive Integer Value", groupType: "positiveIntegerValues", groupRel: "hasPositiveIntegerValues", itemType: "positiveIntegerValue", itemRel: "hasPositiveIntegerValue", category: "values" },
    54: { group: "Lighting Output", groupType: "lightingOutputs", groupRel: "hasLightingOutputs", itemType: "lightingOutput", itemRel: "hasLightingOutput", category: "outputs" },
    55: { group: "Binary Lighting output", groupType: "binaryLightingOutputs", groupRel: "hasBinaryLightingOutputs", itemType: "binaryLightingOutput", itemRel: "hasBinaryLightingOutput", category: "outputs" },
};
const TYPE_BY_ITEM_TYPE = new Map(Object.entries(exports.PROFILE_OBJECT_TYPES).map(([id, def]) => [def.itemType.toLowerCase(), Number(id)]));
// profils historiques (plugin device profile) : « bitStringValue »
TYPE_BY_ITEM_TYPE.set("bitstringvalue", 39);
/**
 * Clé normalisée d'un intervalle : "COV", "0" (non supervisé) ou les millisecondes en texte.
 * « nan » vaut COV, comme dans SpinalMonitoring (un IntervalTime "COV" devient NaN dans ProfileManager).
 */
function intervalKey(value) {
    const text = String(value !== null && value !== void 0 ? value : "").trim().toLowerCase();
    if (text === "cov" || text === "nan")
        return "COV";
    const n = Number(text);
    return Number.isFinite(n) && n > 0 ? String(n) : "0";
}
/**
 * Intervalles par famille des profils créés automatiquement (ms, 0 = non supervisé, "COV").
 * Par défaut aucune famille n'est supervisée : le profil contient tous les objets, mais seuls ceux que
 * l'on choisit dans le Studio (réglage point par point) sont lus. BACNET_AUTO_PROFILE_INTERVALS (JSON)
 * rétablit des fréquences par famille, par exemple {"inputs":60000,"outputs":60000,"values":300000}.
 */
exports.DEFAULT_PROFILE_INTERVALS = (() => {
    const defaults = { inputs: 0, outputs: 0, values: 0, others: 0 };
    try {
        const env = process.env.BACNET_AUTO_PROFILE_INTERVALS;
        if (env)
            Object.assign(defaults, JSON.parse(env));
    }
    catch (error) {
        console.warn("[auto profile] BACNET_AUTO_PROFILE_INTERVALS invalide, valeurs par défaut utilisées");
    }
    return defaults;
})();
exports.PROFILE_CONTEXT_TYPE = "deviceProfileContext";
const PROFILE_TO_DEVICE = "hasDevice";
const PROFILE_TO_PART = "hasParts";
const AUTOMATE_TO_PROFILE = "hasBacnetProfile";
const INTERVAL_TYPE = "supervisionIntervalTime";
const PTR = spinal_model_graph_1.SPINAL_RELATION_PTR_LST_TYPE;
function autoProfileEnabled() {
    return !/^(0|false|no|off)$/i.test(process.env.BACNET_AUTO_PROFILE || "");
}
/////////////////////////////////////////////////////////////////
//                         helpers                             //
/////////////////////////////////////////////////////////////////
const contextPromises = new WeakMap();
/** Contexte des profils d'automate (créé s'il n'existe pas ; une seule création même en lectures parallèles) */
function getProfileContext(graph) {
    let promise = contextPromises.get(graph);
    if (!promise) {
        promise = (() => __awaiter(this, void 0, void 0, function* () {
            const contexts = yield graph.getChildren(["hasContext"]);
            const found = contexts.find((c) => c.getType().get() === exports.PROFILE_CONTEXT_TYPE);
            if (found)
                return found;
            return graph.addContext(new spinal_model_graph_1.SpinalContext(exports.PROFILE_CONTEXT_TYPE, exports.PROFILE_CONTEXT_TYPE));
        }))();
        promise.catch(() => contextPromises.delete(graph));
        contextPromises.set(graph, promise);
    }
    return promise;
}
function setInfo(node, key, value) {
    const info = node.info;
    if (info[key])
        info[key].set(value);
    else
        info.add_attr({ [key]: value });
}
function setAttributes(node, categoryName, attributes) {
    return __awaiter(this, void 0, void 0, function* () {
        const category = yield spinal_env_viewer_plugin_documentation_service_1.serviceDocumentation.addCategoryAttribute(node, categoryName);
        for (const [label, value] of Object.entries(attributes))
            spinal_env_viewer_plugin_documentation_service_1.serviceDocumentation.addAttributeByCategory(node, category, label, String(value));
    });
}
function getAttribute(node, categoryName, label) {
    return __awaiter(this, void 0, void 0, function* () {
        const attributes = yield spinal_env_viewer_plugin_documentation_service_1.serviceDocumentation.getAttributesByCategory(node, categoryName);
        const found = attributes.find((a) => a.label.get() === label);
        return found ? found.value.get() : undefined;
    });
}
function addChild(parent_1, child_1, relation_1, context_1) {
    return __awaiter(this, arguments, void 0, function* (parent, child, relation, context, type = PTR) {
        return parent.addChildInContext(child, relation, type, context);
    });
}
function firstChild(node, relation) {
    return __awaiter(this, void 0, void 0, function* () {
        const children = yield node.getChildren([relation]);
        return children[0];
    });
}
/** Objets de l'automate tels qu'ils sont dans le graphe (endpoints) */
function readDeviceObjects(deviceNode) {
    return __awaiter(this, void 0, void 0, function* () {
        const objects = [];
        const add = (endpoint) => {
            var _a, _b, _c, _d;
            const info = endpoint.info;
            const typeId = Number((_a = info.typeId) === null || _a === void 0 ? void 0 : _a.get());
            const instance = Number((_b = info.idNetwork) === null || _b === void 0 ? void 0 : _b.get());
            if (!Number.isInteger(typeId) || !Number.isInteger(instance) || ((_c = info.typeId) === null || _c === void 0 ? void 0 : _c.get()) === "")
                return;
            objects.push({ typeId, instance, name: ((_d = info.name) === null || _d === void 0 ? void 0 : _d.get()) || "" });
        };
        const groups = yield deviceNode.getChildren([spinal_model_bmsnetwork_1.SpinalBmsEndpointGroup.relationName]);
        for (const group of groups)
            (yield group.getChildren([spinal_model_bmsnetwork_1.SpinalBmsEndpoint.relationName])).forEach(add);
        (yield deviceNode.getChildren([spinal_model_bmsnetwork_1.SpinalBmsEndpoint.relationName])).forEach(add);
        return objects;
    });
}
/**
 * Signature des objets d'un automate (types, numéros et noms) : deux automates de même signature sont identiques.
 * "" si l'automate n'a aucun objet.
 */
function objectSignature(objects) {
    const lines = Array.from(new Set(objects.map((o) => `${o.typeId}_${o.instance}:${o.name || ""}`))).sort();
    if (!lines.length)
        return "";
    return (0, crypto_1.createHash)("sha1").update(lines.join("\n")).digest("hex");
}
/**
 * Profil marqué « modèle pour les automates identiques » dans le Studio (`info.template`), dont la signature
 * (`info.templateSignature`) est celle donnée.
 */
function findTemplateProfile(context, signature) {
    return __awaiter(this, void 0, void 0, function* () {
        var _a, _b;
        if (!signature)
            return undefined;
        for (const root of yield context.getChildren([PROFILE_TO_DEVICE])) {
            for (const profile of yield root.getChildren([PROFILE_TO_PART])) {
                const info = profile.info;
                if (((_a = info.template) === null || _a === void 0 ? void 0 : _a.get()) && ((_b = info.templateSignature) === null || _b === void 0 ? void 0 : _b.get()) === signature)
                    return profile;
            }
        }
        return undefined;
    });
}
function profileIntervalsOf(profile) {
    var _a;
    const raw = (_a = profile.info.autoIntervals) === null || _a === void 0 ? void 0 : _a.get();
    try {
        return Object.assign({}, exports.DEFAULT_PROFILE_INTERVALS, raw ? JSON.parse(raw) : {});
    }
    catch (error) {
        return Object.assign({}, exports.DEFAULT_PROFILE_INTERVALS);
    }
}
function createIntervalNode(measures, value, context) {
    return __awaiter(this, void 0, void 0, function* () {
        const key = intervalKey(value);
        const node = yield addChild(measures, new spinal_model_graph_1.SpinalNode(key === "0" ? "Not Monitored" : key, INTERVAL_TYPE), "hasIntervalTimeNode", context);
        yield setAttributes(node, "Supervision", { Monitoring: key !== "0", IntervalTime: key });
        return node;
    });
}
function createProfileSkeleton(name, deviceNode, context, intervals) {
    return __awaiter(this, void 0, void 0, function* () {
        const root = yield addChild(context, new spinal_model_graph_1.SpinalNode(name, "deviceProfile"), PROFILE_TO_DEVICE, context, spinal_model_graph_1.SPINAL_RELATION_LST_PTR_TYPE);
        const profile = yield addChild(root, new spinal_model_graph_1.SpinalNode(name, "device"), PROFILE_TO_PART, context, spinal_model_graph_1.SPINAL_RELATION_LST_PTR_TYPE);
        setInfo(profile, "autoProfile", true);
        setInfo(profile, "sourceDevice", deviceNode.getId().get());
        setInfo(profile, "autoIntervals", JSON.stringify(intervals));
        const supervision = yield addChild(profile, new spinal_model_graph_1.SpinalNode("Supervision", "globalDeviceSupervision"), "hasGlobalSupervision", context);
        const measures = yield addChild(supervision, new spinal_model_graph_1.SpinalNode("Measures", "deviceGlobalMeasures"), "hasGlobalMeasures", context);
        const alarms = yield addChild(supervision, new spinal_model_graph_1.SpinalNode("Alarms", "deviceGlobalAlarms"), "hasGlobalAlarms", context);
        yield addChild(supervision, new spinal_model_graph_1.SpinalNode("Commands", "deviceGlobalCommands"), "hasGlobalCommands", context);
        yield createIntervalNode(measures, 0, context);
        yield createIntervalNode(alarms, 0, context);
        yield addChild(profile, new spinal_model_graph_1.SpinalNode("BacnetValues", "bacnetValues"), "hasBacnetValues", context);
        return profile;
    });
}
function readProfileStructure(profile) {
    return __awaiter(this, void 0, void 0, function* () {
        const bacnetValues = yield firstChild(profile, "hasBacnetValues");
        const supervision = yield firstChild(profile, "hasGlobalSupervision");
        const measures = supervision && (yield firstChild(supervision, "hasGlobalMeasures"));
        if (!bacnetValues || !measures)
            return undefined;
        const intervals = new Map();
        for (const node of yield measures.getChildren(["hasIntervalTimeNode"])) {
            const key = intervalKey(yield getAttribute(node, "Supervision", "IntervalTime"));
            if (!intervals.has(key))
                intervals.set(key, node);
        }
        const groups = new Map();
        const items = new Map();
        const groupRelations = Object.values(exports.PROFILE_OBJECT_TYPES).map((d) => d.groupRel);
        for (const group of yield bacnetValues.getChildren(groupRelations)) {
            const itemRelations = Object.values(exports.PROFILE_OBJECT_TYPES).map((d) => d.itemRel);
            for (const item of yield group.getChildren(itemRelations)) {
                const typeId = TYPE_BY_ITEM_TYPE.get(item.getType().get().toLowerCase());
                const idx = Number(yield getAttribute(item, "default", "IDX"));
                if (typeId === undefined || !Number.isInteger(idx))
                    continue;
                if (!groups.has(typeId))
                    groups.set(typeId, group);
                items.set(`${typeId}_${idx + 1}`, { node: item, typeId, instance: idx + 1 });
            }
            const typeFromGroup = Object.entries(exports.PROFILE_OBJECT_TYPES).find(([, d]) => d.groupType === group.getType().get());
            if (typeFromGroup && !groups.has(Number(typeFromGroup[0])))
                groups.set(Number(typeFromGroup[0]), group);
        }
        return { bacnetValues, measures, intervals, groups, items };
    });
}
/** Place l'item dans l'intervalle voulu (un seul intervalle de mesure par item) ; true si déplacé */
function placeInInterval(item, target, structure, context) {
    return __awaiter(this, void 0, void 0, function* () {
        const intervalNodes = new Set(Array.from(structure.intervals.values()));
        const parents = (yield item.getParents("hasIntervalTime")).filter((p) => intervalNodes.has(p));
        if (parents.length === 1 && parents[0] === target)
            return false;
        for (const parent of parents)
            yield parent.removeChild(item, "hasIntervalTime", PTR).catch(() => undefined);
        yield target.addChildInContext(item, "hasIntervalTime", PTR, context);
        return true;
    });
}
/////////////////////////////////////////////////////////////////
//                      synchronisation                        //
/////////////////////////////////////////////////////////////////
/**
 * Crée ou met à jour le profil automatique de l'automate. `objects` : objets de l'automate (lus dans le graphe si omis).
 * `link(profile)` lie le profil à l'automate (voir linkProfileToDevice) ; appelé à la création et quand des objets sont ajoutés.
 */
function syncDeviceProfile(graph, deviceNode, link, objects) {
    return __awaiter(this, void 0, void 0, function* () {
        var _a, _b, _c, _d, _e, _f, _g, _h;
        const result = { action: "unchanged", added: 0, renamed: 0, moved: 0 };
        objects = (objects || (yield readDeviceObjects(deviceNode))).filter((o) => exports.PROFILE_OBJECT_TYPES[o.typeId] && o.instance >= 0);
        // signature des objets : le Studio regroupe les automates identiques
        const signature = objectSignature(objects);
        if (signature && ((_a = deviceNode.info.objectSignature) === null || _a === void 0 ? void 0 : _a.get()) !== signature)
            setInfo(deviceNode, "objectSignature", signature);
        const linked = yield firstChild(deviceNode, AUTOMATE_TO_PROFILE);
        if (linked && !((_b = linked.info.autoProfile) === null || _b === void 0 ? void 0 : _b.get()))
            return Object.assign(Object.assign({}, result), { action: "manual", profile: linked });
        // profil automatique d'un autre automate, lié aussi à celui-ci depuis le Studio : il suit les objets de son automate
        // d'origine ; le mettre à jour d'après celui-ci retirerait de la supervision les objets que l'autre est seul à avoir
        const owner = (_d = (_c = linked === null || linked === void 0 ? void 0 : linked.info) === null || _c === void 0 ? void 0 : _c.sourceDevice) === null || _d === void 0 ? void 0 : _d.get();
        if (linked && owner && owner !== deviceNode.getId().get())
            return Object.assign(Object.assign({}, result), { action: "manual", profile: linked });
        if (!linked && objects.length === 0)
            return Object.assign(Object.assign({}, result), { action: "empty" });
        const context = yield getProfileContext(graph);
        let profile = linked;
        if (!profile) {
            // automate identique à un automate dont le profil est le modèle : il partage ce profil
            const template = yield findTemplateProfile(context, signature);
            if (template) {
                yield link(template);
                return Object.assign(Object.assign({}, result), { action: "shared", profile: template });
            }
        }
        // règles de supervision du site : fréquence des nouveaux points
        const rules = (0, supervisionRules_1.readRules)(context);
        if (!profile) {
            const name = `${deviceNode.getName().get() || "Automate"} – profil auto`;
            profile = yield createProfileSkeleton(name, deviceNode, context, exports.DEFAULT_PROFILE_INTERVALS);
            result.action = "created";
        }
        result.profile = profile;
        const structure = yield readProfileStructure(profile);
        if (!structure)
            throw new Error(`profil « ${profile.getName().get()} » incomplet (BacnetValues ou Supervision manquant)`);
        const intervals = profileIntervalsOf(profile);
        const intervalNode = (value) => __awaiter(this, void 0, void 0, function* () {
            const key = intervalKey(value);
            let node = structure.intervals.get(key);
            if (!node) {
                node = yield createIntervalNode(structure.measures, key, context);
                structure.intervals.set(key, node);
            }
            return node;
        });
        const present = new Set();
        for (const object of objects) {
            const key = `${object.typeId}_${object.instance}`;
            if (present.has(key))
                continue;
            present.add(key);
            const def = exports.PROFILE_OBJECT_TYPES[object.typeId];
            const name = object.name || `${def.itemType}${object.instance}`;
            const existing = structure.items.get(key);
            // réglage fait point par point dans le Studio (`intervalOverride`), sinon intervalle de la famille
            const override = existing && ((_e = existing.node.info.intervalOverride) === null || _e === void 0 ? void 0 : _e.get());
            // nouveau point avec des règles : fréquence de la règle, mémorisée comme un réglage du point
            const ruleKey = !existing && rules ? (0, supervisionRules_1.ruleIntervalFor)(rules, { category: def.category, name }) : "";
            const target = yield intervalNode(ruleKey || (override ? override : intervals[def.category]));
            if (!existing) {
                let group = structure.groups.get(object.typeId);
                if (!group) {
                    group = yield addChild(structure.bacnetValues, new spinal_model_graph_1.SpinalNode(def.group, def.groupType), def.groupRel, context);
                    structure.groups.set(object.typeId, group);
                }
                const item = yield addChild(group, new spinal_model_graph_1.SpinalNode(name, def.itemType), def.itemRel, context);
                yield setAttributes(item, "default", { IDX: object.instance - 1, NAME: name, type: def.itemType, typeId: object.typeId });
                if (ruleKey)
                    setInfo(item, "intervalOverride", ruleKey);
                yield target.addChildInContext(item, "hasIntervalTime", PTR, context);
                structure.items.set(key, { node: item, typeId: object.typeId, instance: object.instance });
                result.added++;
                continue;
            }
            if ((_f = existing.node.info.absent) === null || _f === void 0 ? void 0 : _f.get()) {
                setInfo(existing.node, "absent", false); // objet revenu sur l'automate
                result.renamed++;
            }
            if (existing.node.getName().get() !== name) {
                existing.node.info.name.set(name);
                yield setAttributes(existing.node, "default", { NAME: name });
                result.renamed++;
            }
            if (yield placeInInterval(existing.node, target, structure, context))
                result.moved++;
        }
        // objets disparus de l'automate : plus supervisés, mais gardés (liens BIM)
        for (const [key, item] of structure.items) {
            if (present.has(key))
                continue;
            if (!((_g = item.node.info.absent) === null || _g === void 0 ? void 0 : _g.get()))
                setInfo(item.node, "absent", true);
            if (yield placeInInterval(item.node, yield intervalNode(0), structure, context))
                result.moved++;
        }
        if (result.action === "created" || result.added)
            yield link(profile);
        if (result.action !== "created" && (result.added || result.renamed || result.moved))
            result.action = "updated";
        if (result.action !== "unchanged") {
            // ProfileManager surveille cette date : la supervision en cours prend en compte le profil modifié
            (_h = profile.info.directModificationDate) === null || _h === void 0 ? void 0 : _h.set(Date.now());
        }
        return result;
    });
}
/**
 * Lie le profil à l'automate comme « Link to profile » (LinkBmsDeviceService : relation automate → profil
 * et liens endpoint → item utilisés par la liaison BIM). À défaut, pose seulement la relation automate → profil.
 */
function linkProfileToDevice(networkContext, deviceNode, profile, profileContext) {
    return __awaiter(this, void 0, void 0, function* () {
        for (const node of [networkContext, deviceNode, profile, profileContext])
            if (node)
                spinal_env_viewer_graph_service_1.SpinalGraphService._addNode(node);
        try {
            const { LinkBmsDeviceService } = require("spinal-env-viewer-plugin-network-tree-service");
            yield LinkBmsDeviceService.linkProfilToBmsDevice(networkContext.getId().get(), deviceNode.getId().get(), profile.getId().get());
        }
        catch (error) {
            console.warn(`[auto profile] liaison complète impossible (${error.message}) : relation automate → profil seule`);
        }
        const linked = yield firstChild(deviceNode, AUTOMATE_TO_PROFILE);
        if (linked && linked.getId().get() === profile.getId().get())
            return;
        if (linked)
            yield deviceNode.removeChild(linked, AUTOMATE_TO_PROFILE, PTR).catch(() => undefined);
        yield deviceNode.addChild(profile, AUTOMATE_TO_PROFILE, PTR);
    });
}
//# sourceMappingURL=SpinalAutoProfile.js.map