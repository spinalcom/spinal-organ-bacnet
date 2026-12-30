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
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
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
var _a;
Object.defineProperty(exports, "__esModule", { value: true });
require("json5/lib/register");
const debugLog_1 = require("./utilities/debugLog");
const spinal_core_connectorjs_type_1 = require("spinal-core-connectorjs_type");
const UnansweredTargets_1 = require("./modules/UnansweredTargets");
const spinal_model_bacnet_1 = require("spinal-model-bacnet");
const spinal_connector_service_1 = require("spinal-connector-service");
const Functions_1 = require("./utilities/Functions");
const spinal_lib_organ_monitoring_1 = __importDefault(require("spinal-lib-organ-monitoring"));
const nodePath = __importStar(require("path"));
const BacnetUtilities_1 = __importDefault(require("./utilities/BacnetUtilities"));
const bacnetService = __importStar(require("spinal-bacnet-service"));
const clearOrgan_1 = require("./utilities/clearOrgan");
const config_1 = require("./config");
const organRegistration_1 = require("./utilities/organRegistration");
const serviceElection_1 = require("./utilities/serviceElection");
const commandLog_1 = require("./modules/commandLog");
const eventLog_1 = require("./modules/eventLog");
const SpinalPilot_1 = require("./modules/SpinalPilot");
const shutdown_1 = require("./utilities/shutdown");
const { launchBacnetService, SERVICE_NAME } = bacnetService;
/** avant de quitter sur une erreur au démarrage : pm2 relance l'organ, sans boucle serrée */
const STARTUP_ERROR_EXIT_DELAY_MS = 10000;
(0, debugLog_1.configureLogging)();
const shutdown = (0, shutdown_1.createShutdown)({
    before: [() => BacnetUtilities_1.default.prepareShutdown(), () => SpinalPilot_1.timedReleases.stop(), () => commandLog_1.commandLog.flush(), () => eventLog_1.eventLog.flush()],
    stopService: (timeoutMs) => __awaiter(void 0, void 0, void 0, function* () {
        // absent d'une copie plus ancienne du service : il s'arrête alors avec le processus, comme avant
        const stop = bacnetService.stopBacnetService;
        return serviceElection_1.serviceHosting.here && typeof stop === "function" ? stop(timeoutMs) : undefined;
    }),
});
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
// const { protocol, host, port, userId, password, path, name } = config.spinalConnector;
//// Load environment variables for the organ configuration
const { protocol, host, port, userId, password, path, name } = (_a = (0, config_1.getConfig)()) === null || _a === void 0 ? void 0 : _a.spinalConnector;
// Délai de regroupement des changements avant leur envoi au Hub (250 ms par défaut dans la bibliothèque) :
// plus court, une commande est confirmée plus vite, au prix de plus de requêtes vers le Hub.
const hubChangeDelay = Number(process.env.HUB_CHANGE_DELAY_MS);
if (hubChangeDelay > 0)
    Object.assign(spinal_core_connectorjs_type_1.FileSystem, { change_delay: hubChangeDelay, change_max_delay: Math.min(1000, hubChangeDelay * 4) });
const url = `${protocol}://${userId}:${password}@${host}:${port}/`;
const connect = spinal_core_connectorjs_type_1.spinalCore.connect(url);
const organInfo = {
    name: name,
    type: spinal_model_bacnet_1.BACNET_ORGAN_TYPE,
    path: nodePath.normalize(`${path}/${name}`),
    model: new spinal_model_bacnet_1.SpinalOrganConfigModel(name, spinal_model_bacnet_1.BACNET_ORGAN_TYPE),
};
const spinalConnectorService = spinal_connector_service_1.SpinalConnectorService.getInstance();
spinalConnectorService
    .initialize(connect, organInfo)
    .then((_a) => __awaiter(void 0, [_a], void 0, function* ({ alreadyExists, node: organModel }) {
    var _b, _c;
    yield organModel.initializeModelsList(); // initialize the list of models in the organ
    const message = alreadyExists ? "organ found !" : "organ not found, creating new organ !";
    console.log("[thenCallback] ", message);
    if (alreadyExists) {
        const { valid, message } = yield organModel.checkOrganDataValidity();
        if (!valid) {
            const clear = process.env.CLEAR_ORGAN_IF_NOT_COMPATIBLE == "1" || process.env.CLEAR_ORGAN_IF_NOT_COMPATIBLE == "true";
            // if the organ is not compatible and the clear flag is not set, throw an error
            if (!clear)
                throw new Error(message);
            yield (0, clearOrgan_1.clearOrgan)(organModel);
        }
    }
    // inscription automatique de l'organ dans son contexte réseau (comme « Add Organ » dans le Studio)
    const { digitalTwinPath, contextName } = (0, organRegistration_1.registrationSettings)();
    const graph = yield (0, organRegistration_1.loadDigitalTwin)(connect, digitalTwinPath); // jumeau introuvable : l'organ s'arrête
    try {
        const { contextCreated, linked } = yield (0, organRegistration_1.registerOrganInNetworkContext)(graph, organModel, contextName);
        const what = linked ? "organ inscrit" : "organ déjà inscrit";
        console.log(`[registration] ${what} dans le contexte « ${contextName} »${contextCreated ? " (contexte créé)" : ""}`);
    }
    catch (error) {
        console.error(`[registration] ${error.message || error}`);
    }
    const bacnetServicePort = ((_b = process.env.BACNET_SERVICE_PORT) === null || _b === void 0 ? void 0 : _b.trim()) || "47810";
    const serverServiceName = SERVICE_NAME;
    // mode « auto » (par défaut) : un seul service BACnet par machine, hébergé par le premier organ qui démarre
    if ((0, serviceElection_1.serviceModeOf)(process.env.LAUNCH_OWN_BACNET_SERVICE) === "auto") {
        const servicePort = Number(bacnetServicePort);
        const launch = (p) => launchBacnetService(p, serverServiceName);
        const role = yield (0, serviceElection_1.ensureServiceAvailable)(servicePort, launch, { log: console.warn });
        serviceElection_1.serviceHosting.here = role === "hosted";
        console.log(role === "hosted"
            ? `[bacnet service] service BACnet hébergé par cet organ (port ${servicePort}) : les autres organs de la machine s'y connectent`
            : `[bacnet service] connecté au service BACnet déjà présent sur la machine (port ${servicePort})`);
        // relève : si l'organ hôte s'arrête, l'un des organs restants reprend le service
        const takeoverDelayMs = (0, serviceElection_1.takeoverDelayOf)(process.env.BACNET_SERVICE_TAKEOVER_DELAY_MS);
        BacnetUtilities_1.default.setBeforeReconnect((since) => __awaiter(void 0, void 0, void 0, function* () {
            const newRole = yield (0, serviceElection_1.ensureServiceAvailable)(servicePort, launch, { since, takeoverDelayMs, log: console.warn });
            serviceElection_1.serviceHosting.here = newRole === "hosted";
            if (newRole === "hosted")
                console.log(`[bacnet service] relève : service BACnet repris par cet organ (port ${servicePort})`);
        }));
    }
    const clientServiceName = process.env.ORGAN_NAME || `spinal-organ-bacnet_${Date.now()}`;
    yield BacnetUtilities_1.default.initAndConnect(clientServiceName, serverServiceName, Number(bacnetServicePort)); // initialize and connect to the bacnet server
    // API health : utile, mais son échec n'empêche pas l'organ de fonctionner
    try {
        yield spinal_lib_organ_monitoring_1.default.init(connect, name, host, protocol, Number(port));
    }
    catch (error) {
        console.error(`[startup] suivi de l'état de l'organ indisponible : ${(error === null || error === void 0 ? void 0 : error.message) || error}`);
    }
    const pm2_instance = yield (0, Functions_1.GetPm2Instance)(name).catch((error) => {
        console.error(`[startup] pm2 injoignable, redémarrage depuis le Studio indisponible : ${(error === null || error === void 0 ? void 0 : error.message) || error}`);
        return undefined;
    });
    const pm2_id = pm2_instance === null || pm2_instance === void 0 ? void 0 : pm2_instance.pm_id;
    // if it is running by pm2, bind the restart function to restart the process
    // (0 est un identifiant valide : celui du premier programme lancé par pm2)
    if (pm2_id !== undefined && pm2_id !== null) {
        (_c = organModel.restart) === null || _c === void 0 ? void 0 : _c.set(false);
        organModel.restart.bind(() => {
            var _a;
            if (!((_a = organModel.restart) === null || _a === void 0 ? void 0 : _a.get()))
                return;
            (0, Functions_1.restartProcessById)(pm2_id);
        });
    }
    commandLog_1.commandLog.start(organModel); // avant les commandes : reprend le journal enregistré
    eventLog_1.eventLog.start(organModel); // avant la supervision : alarmes et automates perdus
    (0, Functions_1.bindAllModels)(organModel);
    SpinalPilot_1.timedReleases.start(organModel); // commandes temporaires à relâcher, même échues pendant l'arrêt
    UnansweredTargets_1.unansweredWatch.start(organModel); // IP de découverte sans réponse : resondées périodiquement
    // l'ancien assistant HTTP (spinal-bacnet-toolkit) publiait son adresse dans le modèle : on la retire
    if (organModel.bacnetAssistant)
        organModel.rem_attr("bacnetAssistant");
}))
    .catch((err) => {
    if (err instanceof organRegistration_1.DigitalTwinNotFoundError) {
        console.error(`[startup] ${err.message} Arrêt de l'organ.`);
        process.exit(1);
    }
    // avant : l'organ restait en marche sans rien faire ; il s'arrête pour que pm2 le relance
    console.error(`[startup] erreur au démarrage, arrêt de l'organ dans ${STARTUP_ERROR_EXIT_DELAY_MS / 1000} s`, err);
    setTimeout(() => process.exit(1), STARTUP_ERROR_EXIT_DELAY_MS);
});
//# sourceMappingURL=index.js.map