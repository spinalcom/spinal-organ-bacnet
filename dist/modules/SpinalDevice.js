"use strict";
/*
 * Copyright 2021 SpinalCom - www.spinalcom.com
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
Object.defineProperty(exports, "__esModule", { value: true });
exports.SpinalDevice = void 0;
exports.normalizeTimeSeriesSaveMode = normalizeTimeSeriesSaveMode;
exports.reportValueModelProgress = reportValueModelProgress;
exports.setModelAttr = setModelAttr;
const lodash = __importStar(require("lodash"));
const spinal_model_bmsnetwork_1 = require("spinal-model-bmsnetwork");
const events_1 = require("events");
const spinal_model_graph_1 = require("spinal-model-graph");
// import { store } from "../store";
const GlobalVariables_1 = require("../utilities/GlobalVariables");
const BacnetUtilities_1 = require("../utilities/BacnetUtilities");
const spinal_model_bacnet_1 = require("spinal-model-bacnet");
const Functions_1 = require("../utilities/Functions");
const profileManager_1 = __importDefault(require("../utilities/profileManager"));
const SpinalNetworkUtilities_1 = require("../utilities/SpinalNetworkUtilities");
const missingPoints_1 = require("../utilities/missingPoints");
const DeviceCommunicationIndicators_1 = require("../indicators/DeviceCommunicationIndicators");
const indicatorConfiguration_1 = require("../indicators/indicatorConfiguration");
const DevicePingMonitor_1 = require("../indicators/DevicePingMonitor");
const communicationControlEndpoints_1 = require("../indicators/communicationControlEndpoints");
const historyDeadband_1 = require("../utilities/historyDeadband");
const eventLog_1 = require("./eventLog");
function normalizeTimeSeriesSaveMode(value) {
    if (typeof value === "boolean")
        return value;
    const normalizedValue = String(value).trim().toLowerCase();
    if (normalizedValue === "onchange")
        return "onChange";
    return normalizedValue === "true";
}
class SpinalDevice extends events_1.EventEmitter {
    // private client: bacnet;
    constructor(device) {
        super();
        this.indicators = new DeviceCommunicationIndicators_1.DeviceCommunicationIndicators();
        this._pingMonitor = new DevicePingMonitor_1.DevicePingMonitor();
        this.covData = [];
        // private _networkService: NetworkService;
        this._profileData = {};
        this._communicationMetricsLogTimer = null;
        this._communicationControlEndpointSync = Promise.resolve();
        this._communicationControlEndpointSyncTimer = null;
        /**
         * Suit le réglage des indicateurs de l'automate (attributs de son listener, modifiés depuis le Studio) :
         * un changement est appliqué tout de suite si l'automate est supervisé, sans le redémarrer.
         */
        this._indicatorState = { bacnet: false, ping: false };
        this._indicatorBinding = null;
        this.device = device;
        this._listenProfileEvent();
    }
    _listenProfileEvent() {
        const instance = profileManager_1.default.getInstance();
        instance.on("changed", ({ profileId, data }) => {
            var _a;
            if (((_a = this._profile) === null || _a === void 0 ? void 0 : _a.getId().get()) !== profileId)
                return;
            // les points supervisés sont mis à jour par SpinalMonitoring (reloadDeviceProfile), sans redémarrer
            // l'automate ni toucher à l'indicateur « monitored » du graphe
            this._profileData = this._classifyChildrenByInterval(data);
        });
    }
    /** use this function only if device is not created yet */
    init() {
        if (!this.device)
            throw new Error("Device info is not defined");
        return this._getDeviceInfo(this.device)
            .then((deviceInfo) => __awaiter(this, void 0, void 0, function* () {
            // this.info = deviceInfo;
            this.device = deviceInfo;
            this.emit("initialized", this);
            return true;
        }))
            .catch((err) => {
            this.emit("error", err);
            return false;
        });
    }
    initExistingDevice(listenerModel) {
        return __awaiter(this, void 0, void 0, function* () {
            try {
                this._listenerModel = listenerModel;
                this._bindIndicatorSettings(listenerModel);
                const { graph, context, network, organ, bmsDevice, profile } = yield this._getDeviceStructureFromGraph(listenerModel);
                this._graph = graph;
                this._context = context;
                this._network = network;
                this._organ = organ;
                this._bmsDevice = bmsDevice;
                this._profile = profile;
                if (this._bmsDevice)
                    this.device = this._bmsDevice.info.get(); // set the device info from the graph
                yield this.initializeControlPoints();
                return true;
            }
            catch (error) {
                console.error("[initExistingDevice] Error initializing existing device", error);
                return false;
            }
        });
    }
    get Id() {
        var _a;
        return (_a = this.device) === null || _a === void 0 ? void 0 : _a.id;
    }
    get Name() {
        var _a;
        return (_a = this.device) === null || _a === void 0 ? void 0 : _a.name;
    }
    /** id du profil lié à l'automate */
    get ProfileId() {
        var _a;
        return (_a = this._profile) === null || _a === void 0 ? void 0 : _a.getId().get();
    }
    getBmsDeviceNode() {
        return this._bmsDevice;
    }
    getCommunicationIndicators() {
        return Object.assign(Object.assign({}, this.indicators.fetchCurrentIndicators()), this._pingMonitor.fetchCurrentIndicators());
    }
    _startDevicePing() {
        var _a;
        this._pingMonitor.start((_a = this.device) === null || _a === void 0 ? void 0 : _a.address, () => this.scheduleCommunicationControlEndpointUpdate(0, "icmpPing", true));
    }
    _bindIndicatorSettings(listenerModel) {
        var _a, _b, _c, _d, _e;
        if (((_a = this._indicatorBinding) === null || _a === void 0 ? void 0 : _a.model) === listenerModel)
            return;
        if (this._indicatorBinding)
            (_c = (_b = this._indicatorBinding.model).unbind) === null || _c === void 0 ? void 0 : _c.call(_b, this._indicatorBinding.process);
        for (const kind of indicatorConfiguration_1.INDICATOR_KINDS)
            this._indicatorState[kind] = (0, indicatorConfiguration_1.readListenerIndicator)(listenerModel, kind);
        const process = (_e = (_d = listenerModel).bind) === null || _e === void 0 ? void 0 : _e.call(_d, () => this._onIndicatorSettingsChanged(), false);
        this._indicatorBinding = { model: listenerModel, process };
    }
    _onIndicatorSettingsChanged() {
        const monitored = this.isMonitored();
        for (const kind of indicatorConfiguration_1.INDICATOR_KINDS) {
            const enabled = this.isIndicatorEnabled(kind);
            if (enabled === this._indicatorState[kind])
                continue;
            this._indicatorState[kind] = enabled;
            console.log(`[indicators] [${this.Name}] ${kind} indicators ${enabled ? "enabled" : "disabled"}`);
            if (monitored)
                this.applyIndicatorState(kind, enabled);
        }
    }
    /** Démarre ou arrête le suivi d'une famille d'indicateurs et crée ses points à l'activation. */
    applyIndicatorState(kind, enabled) {
        if (kind === "bacnet") {
            if (enabled) {
                this.startCommunicationMetricsLogging();
                void this.updateCommunicationControlEndpoints(false);
            }
            else
                this.stopCommunicationMetricsLogging();
            return;
        }
        if (enabled) {
            this.startDevicePingMonitoring();
            void this.updateCommunicationControlEndpoints(false, "icmpPing");
        }
        else
            this.stopDevicePingMonitoring();
    }
    initializeControlPoints() {
        return __awaiter(this, void 0, void 0, function* () {
            yield this.updateCommunicationControlEndpoints(false);
            yield this.updateCommunicationControlEndpoints(false, "icmpPing");
        });
    }
    /** Indicateurs de cette famille activés pour cet automate (réglage de son listener, absent = non). */
    isIndicatorEnabled(kind) {
        return (0, indicatorConfiguration_1.readListenerIndicator)(this._listenerModel, kind);
    }
    /** Supervision démarrée pour cet automate (réglage de son listener). */
    isMonitored() {
        var _a, _b, _c;
        return Boolean((_c = (_b = (_a = this._listenerModel) === null || _a === void 0 ? void 0 : _a.monitored) === null || _b === void 0 ? void 0 : _b.get) === null || _c === void 0 ? void 0 : _c.call(_b));
    }
    /** Démarre les pings si l'automate est supervisé et ses indicateurs ping activés ; sinon aucun ping n'est envoyé. */
    startDevicePingMonitoring() {
        if (!this.isMonitored())
            return;
        if ((0, communicationControlEndpoints_1.getEnabledCommunicationControlProfiles)("icmpPing", (kind) => this.isIndicatorEnabled(kind)).length === 0)
            return;
        this._startDevicePing();
    }
    stopDevicePingMonitoring() {
        this._pingMonitor.stop();
    }
    startCommunicationMetricsLogging() {
        if (!this.isIndicatorEnabled("bacnet"))
            return;
        if (this._communicationMetricsLogTimer)
            return;
        this.indicators.setMonitoringActive(true);
        this._logCommunicationMetrics();
        this._communicationMetricsLogTimer = setInterval(() => this._logCommunicationMetrics(), 60000);
        this._communicationMetricsLogTimer.unref();
    }
    stopCommunicationMetricsLogging() {
        this.indicators.setMonitoringActive(false);
        if (!this._communicationMetricsLogTimer)
            return;
        clearInterval(this._communicationMetricsLogTimer);
        this._communicationMetricsLogTimer = null;
        this._logCommunicationMetrics();
    }
    updateCommunicationControlEndpoints() {
        return __awaiter(this, arguments, void 0, function* (recordTimeSeries = true, trigger) {
            // A disabled profile is deliberately left untouched in the graph. This also
            // avoids creating the indicators context when no profile is enabled.
            const isEnabled = (kind) => this.isIndicatorEnabled(kind);
            if ((0, communicationControlEndpoints_1.getEnabledCommunicationControlProfiles)(trigger, isEnabled).length === 0)
                return;
            const update = this._communicationControlEndpointSync.then(() => __awaiter(this, void 0, void 0, function* () {
                if (!this._graph || !this._bmsDevice)
                    throw new Error("BMS device node or graph is not initialized");
                const indicatorContext = yield SpinalNetworkUtilities_1.SpinalNetworkUtilities.getOrCreateIndicatorsContext(this._graph);
                yield SpinalNetworkUtilities_1.SpinalNetworkUtilities.updateCommunicationControlEndpoints(this._bmsDevice, indicatorContext, this.getCommunicationIndicators(), recordTimeSeries, trigger, isEnabled);
            }));
            this._communicationControlEndpointSync = update.catch((error) => {
                console.error(`[updateCommunicationControlEndpoints] [${this.Name}] - Failed to synchronize communication indicators:`, error);
            });
            yield this._communicationControlEndpointSync;
        });
    }
    scheduleCommunicationControlEndpointUpdate(delay = 250, trigger, recordTimeSeries = false) {
        if (this._communicationControlEndpointSyncTimer)
            clearTimeout(this._communicationControlEndpointSyncTimer);
        this._communicationControlEndpointSyncTimer = setTimeout(() => {
            this._communicationControlEndpointSyncTimer = null;
            void this.updateCommunicationControlEndpoints(recordTimeSeries, trigger);
        }, delay);
        this._communicationControlEndpointSyncTimer.unref();
    }
    _logCommunicationMetrics() {
        // console.log("[_logCommunicationMetrics] ", { device: this.Name, indicators: this.getCommunicationIndicators() });
    }
    getListenerModel() {
        return this._listenerModel;
    }
    getProfileData() {
        return __awaiter(this, void 0, void 0, function* () {
            if (!this._profile)
                return [];
            const intervals = yield profileManager_1.default.getInstance().getProfileData(this._profile);
            this._profileData = this._classifyChildrenByInterval(intervals);
            return intervals;
        });
    }
    getAllIntervals() {
        return Object.keys(this._profileData);
    }
    getProfileDataByInterval(interval) {
        const data = this._profileData[interval] || [];
        const allChildren = data.reduce((acc, el) => {
            acc.push(...(el.children || []));
            return acc;
        }, []);
        return allChildren.reduce((acc, curr) => {
            if (typeof curr === "undefined")
                return acc;
            acc.push({ instance: curr.instance, type: curr.type });
            return acc;
        }, []);
    }
    getAllItemsMonitored() {
        const intervals = this.getAllIntervals();
        const res = [];
        for (const interval of intervals) {
            const items = this.getProfileDataByInterval(parseInt(interval));
            res.push(...items);
        }
        return res;
    }
    /**  add item to covList */
    pushToCovList(children = []) {
        if (!Array.isArray(children))
            children = [children];
        if (children.length === 0)
            return this.covData;
        console.log("[pushToCovList] Childrens' number ", children.length, " has been added to COV ", this.Name);
        this.covData.push(...children);
        return this.covData;
    }
    /** clear covList */
    clearCovList() {
        this.covData = [];
    }
    createDeviceNodeInGraph(graph, context, network, deviceNode) {
        return __awaiter(this, void 0, void 0, function* () {
            if (!deviceNode) {
                deviceNode = yield SpinalNetworkUtilities_1.SpinalNetworkUtilities.createNetworkElementNode(this.device, spinal_model_bmsnetwork_1.SpinalBmsDevice.nodeTypeName);
                deviceNode = yield network.addChildInContext(deviceNode, spinal_model_bmsnetwork_1.SpinalBmsDevice.relationName, spinal_model_graph_1.SPINAL_RELATION_PTR_LST_TYPE, context);
            }
            else {
                yield SpinalNetworkUtilities_1.SpinalNetworkUtilities.updateNetworkElementNode(deviceNode, this.device);
            }
            this._graph = graph;
            this._context = context;
            this._network = network;
            this._bmsDevice = deviceNode;
            yield this.initializeControlPoints();
            return deviceNode;
        });
    }
    /**
     * Lit les objets de l'automate et crée les points dans le graphe.
     * Renvoie true en cas de succès. Avec `markErrorOnFailure: false` (une nouvelle tentative est prévue),
     * l'échec n'est pas publié dans le modèle.
     */
    createDeviceItemList(context_1, deviceNode_1, spinalBacnetValueModel_1) {
        return __awaiter(this, arguments, void 0, function* (context, deviceNode, spinalBacnetValueModel, options = {}) {
            var _a;
            const deviceName = (_a = this.device) === null || _a === void 0 ? void 0 : _a.name;
            const { markErrorOnFailure = true } = options;
            try {
                console.log(`[createDeviceItemList] - [${deviceName}] - getting object list${options.useFragment ? " (item by item)" : ""}`);
                const { requested, sensors, details: objectListDetails } = yield this.fetchAllBacnetObjectList(spinalBacnetValueModel, deviceName, options);
                console.log(`[createDeviceItemList] - [${deviceName}] - ${objectListDetails.length} object(s) retrieved`);
                const listes = this._groupAndFormatItems(objectListDetails);
                reportValueModelProgress(spinalBacnetValueModel, "graph", 0);
                spinalBacnetValueModel.changeState(spinal_model_bacnet_1.BACNET_VALUES_STATE.progress);
                // create items in graph
                console.log(`[createDeviceItemList] - [${deviceName}] - creating items in graph`);
                yield this._createEndpointGroupWithChildren(context, deviceNode, listes, spinalBacnetValueModel);
                yield this._reportMissingPoints(deviceNode, requested, objectListDetails, sensors);
                if (options.beforeSuccess) {
                    reportValueModelProgress(spinalBacnetValueModel, "profile", null);
                    yield options.beforeSuccess();
                }
                yield spinalBacnetValueModel.changeState(spinal_model_bacnet_1.BACNET_VALUES_STATE.success);
                return true;
            }
            catch (error) {
                console.error(`[createDeviceItemList] [${deviceName}] - items creation failed due to "${error.message}"`);
                if (markErrorOnFailure)
                    yield spinalBacnetValueModel.changeState(spinal_model_bacnet_1.BACNET_VALUES_STATE.error);
                return false;
            }
        });
    }
    fetchAllBacnetObjectList(spinalBacnetValueModel_1, deviceName_1) {
        return __awaiter(this, arguments, void 0, function* (spinalBacnetValueModel, deviceName, options = {}) {
            let sensors = this._getSensors(spinalBacnetValueModel);
            // Lecture d'Object_List en une fois (ReadPropertyMultiple / ReadProperty) ; le service bascule de lui-même
            // sur la lecture élément par élément si l'automate refuse (pas de segmentation, liste trop longue, timeout).
            // Auparavant la lecture fragmentée était forcée pour tous les automates : beaucoup plus lente, et sans fin
            // sur les automates qui ne signalent pas la fin de liste par une erreur. Elle reste utilisée pour la relance.
            const useFragment = !!options.useFragment;
            const result = yield this._getObjectListDetails(sensors, useFragment, (stage, percent) => reportValueModelProgress(spinalBacnetValueModel, stage, percent), options.timeoutMs);
            return Object.assign(Object.assign({}, result), { sensors });
        });
    }
    /**
     * Note sur le nœud de l'automate les objets qu'il annonce mais qui n'ont pas pu être créés dans le graphe
     * (avant : une simple ligne de journal). Ne fait jamais échouer la lecture.
     */
    _reportMissingPoints(deviceNode, requested, details, sensors) {
        return __awaiter(this, void 0, void 0, function* () {
            var _a, _b, _c, _d;
            try {
                const existing = yield SpinalNetworkUtilities_1.SpinalNetworkUtilities._getAllEndpointsInGraph(deviceNode);
                const missing = (0, missingPoints_1.findMissingPoints)(requested, details, existing);
                const info = deviceNode.info;
                const value = (0, missingPoints_1.serializeMissingPoints)(missing, sensors, (_b = (_a = info[missingPoints_1.MISSING_POINTS_ATTR]) === null || _a === void 0 ? void 0 : _a.get) === null || _b === void 0 ? void 0 : _b.call(_a), existing);
                if (value || info[missingPoints_1.MISSING_POINTS_ATTR])
                    setModelAttr(info, missingPoints_1.MISSING_POINTS_ATTR, value);
                if (missing.length > 0) {
                    const sample = missing.slice(0, 10).map((el) => `${el.type}:${el.instance} (${el.reason})`);
                    console.error(`[createDeviceItemList] - [${(_c = this.device) === null || _c === void 0 ? void 0 : _c.name}] - ${missing.length} object(s) not created: ${sample.join(", ")}${missing.length > 10 ? ", ..." : ""}`);
                }
            }
            catch (error) {
                console.error(`[createDeviceItemList] - [${(_d = this.device) === null || _d === void 0 ? void 0 : _d.name}] - missing objects not checked: ${(error === null || error === void 0 ? void 0 : error.message) || error}`);
            }
        });
    }
    /** Check and create endpoints if they do not exist */
    checkAndCreateEndpointsIfNotExist(endpointsToCreate) {
        return __awaiter(this, void 0, void 0, function* () {
            var _a, _b;
            try {
                const deviceName = (_a = this.device) === null || _a === void 0 ? void 0 : _a.name;
                if (this._skipInitialization()) {
                    console.log(`[checkAndCreateEndpointsIfNotExist] [${deviceName}] - skipping endpoints initialization as per environment settings`);
                    return [];
                }
                // const networkService = this.getNetworkService();
                console.log(`[checkAndCreateEndpointsIfNotExist] [${deviceName}] - check and create endpoints, if not exist`);
                if (!this._context || !this._bmsDevice) {
                    console.log(`[checkAndCreateEndpointsIfNotExist] [${deviceName}] - context or bmsDevice is not initialized, cannot create endpoints`);
                    return [];
                }
                // déjà dans le graphe : pas de relecture BACnet (avant, chaque démarrage relisait le détail de
                // tous les points du profil, automate par automate, avant de lancer la supervision)
                if (!this._refreshExistingEndpoints()) {
                    const existing = yield SpinalNetworkUtilities_1.SpinalNetworkUtilities._getAllEndpointsInGraph(this._bmsDevice);
                    const total = endpointsToCreate.length;
                    endpointsToCreate = endpointsToCreate.filter((el) => !existing[`${el.type}_${el.instance}`]);
                    if (endpointsToCreate.length === 0) {
                        console.log(`[checkAndCreateEndpointsIfNotExist] [${deviceName}] - all ${total} endpoints already exist`);
                        return [];
                    }
                    console.log(`[checkAndCreateEndpointsIfNotExist] [${deviceName}] - ${endpointsToCreate.length} / ${total} endpoints to create`);
                }
                const childrenGroups = yield this.formatAndGroupEndpoints(deviceName, endpointsToCreate);
                if (Object.keys(childrenGroups).length === 0) {
                    console.error(`[checkAndCreateEndpointsIfNotExist] [${deviceName}] - no endpoints found, device might not respond`);
                    return [];
                }
                const result = yield this.generateNetworkEndpoints(childrenGroups);
                console.log(`[checkAndCreateEndpointsIfNotExist] [${deviceName}] - ${result.flat().length} endpoints created`);
                return result.flat();
            }
            catch (error) {
                console.error(`[checkAndCreateEndpointsIfNotExist] [${(_b = this.device) === null || _b === void 0 ? void 0 : _b.name}] - check and create endpoints failed due to "${error.message}"`);
                return [];
            }
        });
    }
    /** REFRESH_ENDPOINTS_ON_START=true : ancien comportement, relit aussi les points existants (noms, unités…) */
    _refreshExistingEndpoints() {
        const refresh = process.env.REFRESH_ENDPOINTS_ON_START || "";
        return refresh === "true" || refresh === "1";
    }
    _skipInitialization() {
        const skip = process.env.SKIP_ENDPOINTS_INITIALIZATION || "";
        return skip === "true" || skip === "1";
    }
    generateNetworkEndpoints(childrenGroups) {
        return __awaiter(this, void 0, void 0, function* () {
            const promises = Array.from(Object.keys(childrenGroups)).map((childKey) => {
                return SpinalNetworkUtilities_1.SpinalNetworkUtilities.createEndpointsInGroup(this._context, this._bmsDevice, childKey, childrenGroups[childKey]);
            });
            const result = yield Promise.all(promises);
            return result;
        });
    }
    formatAndGroupEndpoints(deviceName, endpointsToCreate) {
        return __awaiter(this, void 0, void 0, function* () {
            if (!this.device) {
                console.log(`[formatAndGroupEndpoints] [${deviceName}] - device is not found, cannot create endpoints`);
                return [];
            }
            const endpointToCreateFormatted = endpointsToCreate.map((el) => ({ type: el.type, instance: el.instance }));
            const objectListDetails = yield BacnetUtilities_1.BacnetUtilities._getObjectDetail(this.device, endpointToCreateFormatted);
            const childrenGroups = lodash.groupBy(lodash.flattenDeep(objectListDetails), function (item) {
                return item.type;
            });
            return childrenGroups;
        });
    }
    updateEndpoints(interval) {
        return __awaiter(this, void 0, void 0, function* () {
            if (!this.device) {
                console.log("[updateEndpoints] device is not defined, cannot update endpoints");
                return false;
            }
            const children = this.getProfileDataByInterval(interval);
            if (children.length === 0)
                return true;
            const deviceName = this.device.name;
            try {
                console.log(`[updateEndpoints] [${deviceName}] ===> updating endpoints for interval [${interval}]`);
                let objectListDetails;
                try {
                    objectListDetails = yield this._readMonitoredValues(children);
                    if (!objectListDetails || objectListDetails.length === 0)
                        throw new Error("Failed to retreive endpoints on device");
                }
                catch (error) {
                    eventLog_1.eventLog.deviceFailed(this.device, error);
                    throw error;
                }
                eventLog_1.eventLog.deviceAnswered(this.device);
                if (!this._bmsDevice || !this._network)
                    throw new Error("BMS Device or network is not defined, cannot update endpoints");
                const spinalDevice = this;
                yield SpinalNetworkUtilities_1.SpinalNetworkUtilities.updateEndpointInGraph(spinalDevice, objectListDetails);
                return true;
            }
            catch (error) {
                console.error(`[updateEndpoints] [${deviceName}] - Error updating endpoints for device due to "${error.message}"`);
                return false;
            }
        });
    }
    /** Relit un seul point et met à jour le graphe. Renvoie la valeur lue, ou undefined si le point n'est pas dans le graphe (il n'est pas créé). */
    refreshObject(type, instance) {
        return __awaiter(this, void 0, void 0, function* () {
            if (!this.device || !this._bmsDevice)
                return undefined;
            const endpoints = yield SpinalNetworkUtilities_1.SpinalNetworkUtilities._getAllEndpointsInGraph(this._bmsDevice);
            if (!endpoints[`${type}_${instance}`])
                return undefined;
            const values = yield BacnetUtilities_1.BacnetUtilities._getChildrenNewValue(this.device, [{ type, instance }]);
            if (!(values === null || values === void 0 ? void 0 : values.length))
                return undefined;
            yield SpinalNetworkUtilities_1.SpinalNetworkUtilities.updateEndpointInGraph(this, values);
            return values[0].currentValue;
        });
    }
    _readMonitoredValues(children) {
        return __awaiter(this, void 0, void 0, function* () {
            if (!this.isIndicatorEnabled("bacnet"))
                return BacnetUtilities_1.BacnetUtilities._getChildrenNewValue(this.device, children);
            let outcome;
            try {
                outcome = yield BacnetUtilities_1.BacnetUtilities._getChildrenNewValueWithMetrics(this.device, children);
                if (!(outcome === null || outcome === void 0 ? void 0 : outcome.telemetry))
                    throw new Error("BACnet service returned no communication telemetry; deploy the telemetry-enabled service");
            }
            catch (error) {
                this.indicators.recordRequestFailure(children.length, error);
                yield this.updateCommunicationControlEndpoints();
                throw error;
            }
            this.indicators.recordReadCycle(outcome.telemetry);
            yield this.updateCommunicationControlEndpoints();
            if (outcome.error)
                throw new Error(outcome.error);
            const values = outcome.values;
            const successfulPoints = outcome.telemetry.finalSuccesses;
            const complete = successfulPoints === children.length;
            if (!complete) {
                console.error(`[_readMonitoredValues] [${this.Name}] - Incomplete BACnet read: ${successfulPoints} values received for ${children.length} requested points`);
            }
            return values;
        });
    }
    shouldSaveTimeSeries(objectId) {
        if (!objectId || typeof objectId.savetimeseries === "undefined")
            return this._getDeviceTimeSeriesMode();
        const itemsMonitored = this.getAllItemsMonitored();
        const found = itemsMonitored.find((el) => el.instance == objectId.instance && el.type == objectId.type);
        if (!found)
            return this._getDeviceTimeSeriesMode();
        return this._getChildrenTimeSeries(found);
    }
    //////////////////////////////////////////////////////////////////////////////
    ////                      PRIVATES                                        ////
    //////////////////////////////////////////////////////////////////////////////
    /** seuil de variation de l'historique réglé pour cet automate (null : tout changement est enregistré) */
    historyDeadband() {
        return (0, historyDeadband_1.readListenerDeadband)(this._listenerModel);
    }
    _getDeviceTimeSeriesMode() {
        var _a, _b;
        return normalizeTimeSeriesSaveMode((_b = (_a = this._listenerModel) === null || _a === void 0 ? void 0 : _a.saveTimeSeries) === null || _b === void 0 ? void 0 : _b.get());
    }
    _getChildrenTimeSeries(objectId) {
        if (!(objectId === null || objectId === void 0 ? void 0 : objectId.savetimeseries))
            return this._getDeviceTimeSeriesMode();
        const timeSeries = objectId === null || objectId === void 0 ? void 0 : objectId.savetimeseries.get();
        return normalizeTimeSeriesSaveMode(timeSeries);
    }
    _getDeviceInfo(device) {
        return __awaiter(this, void 0, void 0, function* () {
            var _a, _b, _c, _d, _e;
            const deviceAddress = device.address;
            if (!deviceAddress)
                throw new Error("Device address is not defined");
            try {
                const objectId = { type: GlobalVariables_1.ObjectTypes.OBJECT_DEVICE, instance: device.deviceId };
                const deviceId = yield this._getDeviceId(deviceAddress, device.SADR, device.deviceId);
                return {
                    id: deviceId,
                    SADR: device.SADR,
                    deviceId,
                    name: (_a = device.name) !== null && _a !== void 0 ? _a : (yield this._getDataValue(deviceAddress, device.SADR, objectId, GlobalVariables_1.PropertyIds.PROP_OBJECT_NAME)),
                    address: deviceAddress,
                    typeId: objectId.type,
                    type: BacnetUtilities_1.BacnetUtilities._getObjectTypeByCode(objectId.type),
                    description: (_b = device.description) !== null && _b !== void 0 ? _b : (yield this._getDataValue(deviceAddress, device.SADR, objectId, GlobalVariables_1.PropertyIds.PROP_DESCRIPTION)),
                    segmentation: (_c = device.segmentation) !== null && _c !== void 0 ? _c : (yield this._getDataValue(deviceAddress, device.SADR, objectId, GlobalVariables_1.PropertyIds.PROP_SEGMENTATION_SUPPORTED)),
                    vendorId: (_d = device.vendorId) !== null && _d !== void 0 ? _d : (yield this._getDataValue(deviceAddress, device.SADR, objectId, GlobalVariables_1.PropertyIds.PROP_VENDOR_IDENTIFIER)),
                    maxApdu: (_e = device.maxApdu) !== null && _e !== void 0 ? _e : (yield this._getDataValue(deviceAddress, device.SADR, objectId, GlobalVariables_1.PropertyIds.PROP_MAX_APDU_LENGTH_ACCEPTED)),
                };
            }
            catch (error) {
                if (error.message.includes("ERR_TIMEOUT")) {
                    throw error;
                }
                console.error(`[_getDeviceInfo] Error getting device info for device at address ${deviceAddress} with ID ${device.deviceId} due to "${error.message}"`);
                throw error;
            }
        });
    }
    _groupAndFormatItems(objectListDetails) {
        const itemsGrouped = lodash.groupBy(objectListDetails, function (item) {
            return item.type;
        });
        const listes = Array.from(Object.keys(itemsGrouped)).map((key) => [key, itemsGrouped[key]]);
        return listes;
    }
    _getDataValue(address, sadr, objectId, PropertyId) {
        return __awaiter(this, void 0, void 0, function* () {
            const formated = yield BacnetUtilities_1.BacnetUtilities._getPropertyValue(address, sadr, objectId, PropertyId);
            const propertyName = BacnetUtilities_1.BacnetUtilities._getPropertyNameByCode(PropertyId);
            if (formated && propertyName)
                return formated[propertyName];
        });
    }
    _getSensors(spinalBacnetValueModel) {
        if (spinalBacnetValueModel) {
            spinalBacnetValueModel.changeState(spinal_model_bacnet_1.BACNET_VALUES_STATE.recover);
            return spinalBacnetValueModel.sensor.get();
        }
        return GlobalVariables_1.SENSOR_TYPES;
    }
    _getObjectListDetails(sensors_1) {
        return __awaiter(this, arguments, void 0, function* (sensors, useFragment = false, onProgress, timeoutMs) {
            if (!this.device)
                throw new Error("Device is not defined");
            const toPercent = (progress) => (progress.total ? Math.floor((100 * (progress.done || 0)) / progress.total) : null);
            onProgress === null || onProgress === void 0 ? void 0 : onProgress("objectList", null);
            const objectLists = yield BacnetUtilities_1.BacnetUtilities._getDeviceObjectList(this.device, sensors, useFragment, {
                timeoutMs,
                onProgress: (progress) => progress.stage === "objectList" && (onProgress === null || onProgress === void 0 ? void 0 : onProgress("objectList", toPercent(progress))),
            });
            onProgress === null || onProgress === void 0 ? void 0 : onProgress("objectDetail", 0);
            const requested = objectLists.map((el) => el.value);
            const details = yield BacnetUtilities_1.BacnetUtilities._getObjectDetail(this.device, requested, { timeoutMs, onProgress: (progress) => progress.stage === "objectDetail" && (onProgress === null || onProgress === void 0 ? void 0 : onProgress("objectDetail", toPercent(progress))) });
            return { requested, details };
        });
    }
    _getDeviceId(deviceAdress, sadr, deviceId) {
        return __awaiter(this, void 0, void 0, function* () {
            if (typeof deviceId === "number" && deviceId !== GlobalVariables_1.PropertyIds.MAX_BACNET_PROPERTY_ID)
                return deviceId;
            return BacnetUtilities_1.BacnetUtilities.getDeviceId(deviceAdress, sadr);
        });
    }
    _createEndpointGroupWithChildren(context, deviceNode, listes, spinalBacnetValueModel) {
        return __awaiter(this, void 0, void 0, function* () {
            const maxLength = listes.length;
            while (listes.length > 0) {
                const item = listes.pop();
                if (!item)
                    continue;
                const [key, value] = item;
                yield SpinalNetworkUtilities_1.SpinalNetworkUtilities.createEndpointsInGroup(context, deviceNode, key, value);
                const percent = Math.floor((100 * (maxLength - listes.length)) / maxLength);
                spinalBacnetValueModel.progress.set(percent);
            }
        });
    }
    _getDeviceStructureFromGraph(listenerModel) {
        return __awaiter(this, void 0, void 0, function* () {
            const treeList = [listenerModel.graph, listenerModel.context, listenerModel.network, listenerModel.organ, listenerModel.bmsDevice, listenerModel.profile];
            const promises = treeList.map((ptr) => (0, Functions_1.loadPtrValue)(ptr));
            return Promise.all(promises).then(([graph, context, network, organ, bmsDevice, profile]) => {
                return { graph, context, network, organ, bmsDevice, profile };
            });
        });
    }
    _classifyChildrenByInterval(intervals) {
        const res = {};
        for (const intervalData of intervals) {
            const interval = intervalData.interval;
            if (typeof interval === "undefined")
                continue;
            if (!res[interval])
                res[interval] = [];
            res[interval].push(intervalData);
        }
        return res;
    }
}
exports.SpinalDevice = SpinalDevice;
/**
 * Publie l'étape et l'avancement (0-100, ou -1 si inconnu) dans le SpinalBacnetValueModel.
 * L'attribut `stage` n'existe pas dans spinal-model-bacnet : il est ajouté à la volée (ignoré par les
 * anciennes interfaces). Écritures limitées aux changements pour ne pas saturer le Hub.
 */
function reportValueModelProgress(model, stage, percent) {
    try {
        const value = percent === null ? -1 : Math.max(0, Math.min(100, percent));
        setModelAttr(model, "stage", stage);
        if (model.progress && model.progress.get() !== value)
            model.progress.set(value);
    }
    catch (error) {
        /* information d'interface uniquement */
    }
}
/** Crée ou met à jour un attribut simple d'un modèle (attributs ajoutés par l'organ, absents du type d'origine). */
function setModelAttr(model, key, value) {
    if (!model)
        return;
    if (!model[key])
        model.add_attr({ [key]: value });
    else if (model[key].get() !== value)
        model[key].set(value);
}
//# sourceMappingURL=SpinalDevice.js.map