"use strict";
/*
 * Copyright 2022 SpinalCom - www.spinalcom.com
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
exports.DigitalTwinNotFoundError = exports.NETWORK_CONTEXT_TYPE = exports.DEFAULT_NETWORK_CONTEXT_NAME = exports.DEFAULT_DIGITAL_TWIN_PATH = void 0;
exports.registrationSettings = registrationSettings;
exports.loadDigitalTwin = loadDigitalTwin;
exports.registerOrganInNetworkContext = registerOrganInNetworkContext;
const spinal_core_connectorjs_type_1 = require("spinal-core-connectorjs_type");
const spinal_model_graph_1 = require("spinal-model-graph");
/** chemin du jumeau numérique quand DIGITAL_TWIN_PATH n'est pas défini (celui des autres organs) */
exports.DEFAULT_DIGITAL_TWIN_PATH = "/__users__/admin/Digital twin";
/** contexte réseau où l'organ s'inscrit quand NETWORK_CONTEXT_NAME n'est pas défini */
exports.DEFAULT_NETWORK_CONTEXT_NAME = "Bacnet Network context";
/** type des contextes réseau du Studio (bouton « Add Organ ») */
exports.NETWORK_CONTEXT_TYPE = "Network";
/** Jumeau numérique introuvable : l'organ s'arrête. */
class DigitalTwinNotFoundError extends Error {
    constructor(path, reason) {
        super(`Jumeau numérique introuvable à « ${path} »${reason ? ` (${reason})` : ""}. Vérifiez DIGITAL_TWIN_PATH dans le .env.`);
        this.name = "DigitalTwinNotFoundError";
    }
}
exports.DigitalTwinNotFoundError = DigitalTwinNotFoundError;
function registrationSettings(env = process.env) {
    var _a, _b;
    return {
        digitalTwinPath: ((_a = env.DIGITAL_TWIN_PATH) === null || _a === void 0 ? void 0 : _a.trim()) || exports.DEFAULT_DIGITAL_TWIN_PATH,
        contextName: ((_b = env.NETWORK_CONTEXT_NAME) === null || _b === void 0 ? void 0 : _b.trim()) || exports.DEFAULT_NETWORK_CONTEXT_NAME,
    };
}
/** Charge le graphe du jumeau numérique ; rejette avec DigitalTwinNotFoundError s'il n'existe pas. */
function loadDigitalTwin(connect, path) {
    return new Promise((resolve, reject) => {
        spinal_core_connectorjs_type_1.spinalCore.load(connect, path, (graph) => {
            if (!graph || typeof graph.getContext !== "function")
                return reject(new DigitalTwinNotFoundError(path, "ce fichier n'est pas un graphe"));
            resolve(graph);
        }, () => reject(new DigitalTwinNotFoundError(path)));
    });
}
/**
 * Inscrit l'organ dans le contexte réseau `contextName` du graphe, comme le bouton « Add Organ » du Studio.
 * - contexte absent : créé (type « Network ») ;
 * - organ déjà rattaché à ce contexte : rien n'est fait ; ses autres rattachements sont conservés ;
 * - contexte du même nom mais d'un autre type : erreur, aucun second contexte n'est créé.
 */
function registerOrganInNetworkContext(graph_1, organModel_1, contextName_1) {
    return __awaiter(this, arguments, void 0, function* (graph, organModel, contextName, createContext = (name) => new spinal_model_graph_1.SpinalContext(name, exports.NETWORK_CONTEXT_TYPE)) {
        let context = yield graph.getContext(contextName);
        let contextCreated = false;
        if (context) {
            const type = context.getType().get();
            if (type !== exports.NETWORK_CONTEXT_TYPE) {
                throw new Error(`Le contexte « ${contextName} » existe déjà avec le type « ${type} » (attendu : « ${exports.NETWORK_CONTEXT_TYPE} ») : l'organ n'y est pas inscrit. Changez NETWORK_CONTEXT_NAME.`);
            }
        }
        else {
            context = yield graph.addContext(createContext(contextName));
            contextCreated = true;
        }
        const contextId = context.getId().get();
        if (organModel.isReferencedInContext(contextId))
            return { context, contextCreated, linked: false };
        yield organModel.linkOrganToContext(context);
        return { context, contextCreated, linked: true };
    });
}
//# sourceMappingURL=organRegistration.js.map