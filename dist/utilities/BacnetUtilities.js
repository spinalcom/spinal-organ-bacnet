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
exports.BacnetUtilities = void 0;
const versions_1 = require("./versions");
const pointStatus_1 = require("./pointStatus");
const priorityArray_1 = require("./priorityArray");
const bacstack_1 = __importDefault(require("bacstack"));
const GlobalVariables_1 = require("./GlobalVariables");
const SpinalCov_1 = require("../modules/SpinalCov");
const uuid_1 = require("uuid");
const node_ipc_1 = __importDefault(require("node-ipc"));
const bacnetService = __importStar(require("spinal-bacnet-service"));
const { SERVICE_NAME, COV_EVENT_NAME, MESSAGE_EVENT_NAME, RESPONSE_EVENT_NAME, BACNET_COV_EVENT_NAME, CLIENT_RESET_EVENT } = bacnetService;
// protocole 2 : constantes absentes des anciennes versions du service, d'où les valeurs de repli
const PROGRESS_EVENT_NAME = bacnetService.PROGRESS_EVENT_NAME || "bacnet_progress";
const CANCEL_EVENT_NAME = bacnetService.CANCEL_EVENT_NAME || "bacnet_cancel";
const HELLO_REQUEST = bacnetService.HELLO_REQUEST || "__hello";
const HEALTH_REQUEST = bacnetService.HEALTH_REQUEST || "__health";
/**
 * Politique par méthode : durée d'exécution maximale et possibilité de renvoyer la requête après une
 * reconnexion (lectures sans effet de bord uniquement ; jamais une écriture ni une découverte).
 */
const METHOD_POLICIES = {
    discoverDevices: { timeoutMs: 5 * 60000, idempotent: false },
    _getDeviceObjectList: { timeoutMs: 15 * 60000, idempotent: true },
    getItemListByFragment: { timeoutMs: 15 * 60000, idempotent: true },
    _getObjectDetail: { timeoutMs: 15 * 60000, idempotent: true },
    _getObjectDetailWithReadPropertyMultiple: { timeoutMs: 2 * 60000, idempotent: true },
    _getObjectDetailWithReadProperty: { timeoutMs: 2 * 60000, idempotent: true },
    _getChildrenNewValue: { timeoutMs: 2 * 60000, idempotent: true },
    _getChildrenNewValueWithMetrics: { timeoutMs: 2 * 60000, idempotent: true },
    _getPropertyValue: { timeoutMs: 60000, idempotent: true },
    readProperty: { timeoutMs: 60000, idempotent: true },
    getPointStatus: { timeoutMs: 2 * 60000, idempotent: true },
    getDeviceId: { timeoutMs: 60000, idempotent: true },
    pingDevice: { timeoutMs: 15000, idempotent: true },
    writeProperty: { timeoutMs: 30000, idempotent: false },
    [CLIENT_RESET_EVENT]: { timeoutMs: 30000, idempotent: false },
    [HELLO_REQUEST]: { timeoutMs: 10000, idempotent: true },
    [HEALTH_REQUEST]: { timeoutMs: 10000, idempotent: true },
};
const DEFAULT_POLICY = { timeoutMs: 2 * 60000, idempotent: false };
class BacnetUtilitiesClass {
    constructor() {
        this._client = null;
        this._ipcClient = null;
        this._clientId = "";
        this._serverServiceName = "";
        this._reconnectPromise = null;
        this._reconnectTimer = null;
        /** début de la coupure en cours (0 = connecté) */
        this._disconnectedAt = 0;
        /** avant chaque tentative de reconnexion (mode « auto » : reprendre le service si plus personne ne l'héberge) */
        this._beforeReconnect = null;
        this._reconnectedListeners = [];
        this._pending = new Map();
        this._connected = false;
        /** arrêt de l'organ en cours : ne plus se reconnecter (ni reprendre le service) */
        this._closing = false;
        this._serviceInfo = { protocol: 1, version: "unknown", capabilities: [] };
        this.clientState = {
            consecutiveFailures: 0,
        };
    }
    /** Protocole et version du service BACnet connecté (connu après la poignée de main). */
    getServiceInfo() {
        return this._serviceInfo;
    }
    /** État des files du service (protocole 2). */
    getServiceHealth() {
        return this._sendDataToBacnetServer(HEALTH_REQUEST, []);
    }
    static getInstance() {
        if (!this.instance)
            this.instance = new BacnetUtilitiesClass();
        return this.instance;
    }
    initAndConnect(clientServiceName, serverServiceName, port) {
        return __awaiter(this, void 0, void 0, function* () {
            this._clientId = clientServiceName;
            this._serverServiceName = serverServiceName;
            this._ipcClient = yield this._connectToServer(port);
            yield this._authenticate(this._ipcClient, port);
            this._connected = true;
            this._attachIpcClientHandlers(this._ipcClient, port);
            console.log("[initAndConnect] connected to bacnet service using port", port);
            yield this._handshake();
        });
    }
    /**
     * Preuve mutuelle de la clé partagée (voir serviceAuth du service). Refus : connexion fermée et erreur levée
     * (l'organ s'arrête au démarrage, ou réessaie toutes les 5 s après une coupure).
     */
    _authenticate(client, port) {
        return __awaiter(this, void 0, void 0, function* () {
            try {
                const authenticated = yield bacnetService.authenticateToService(client, { port, clientId: this._clientId });
                if (authenticated)
                    console.log("[service auth] clé partagée vérifiée des deux côtés");
            }
            catch (error) {
                node_ipc_1.default.disconnect(this._serverServiceName || SERVICE_NAME);
                throw error;
            }
        });
    }
    /**
     * Poignée de main : détecte la version du protocole du service. Un service ancien (protocole 1)
     * reste utilisable, mais sans échéance côté service, progression ni annulation.
     */
    _handshake() {
        return __awaiter(this, void 0, void 0, function* () {
            try {
                const info = yield this._sendDataToBacnetServer(HELLO_REQUEST, []);
                this._serviceInfo = {
                    protocol: Number(info === null || info === void 0 ? void 0 : info.protocol) || 1,
                    version: String((info === null || info === void 0 ? void 0 : info.version) || "unknown"),
                    capabilities: Array.isArray(info === null || info === void 0 ? void 0 : info.capabilities) ? info.capabilities : [],
                };
                console.log(`[handshake] BACnet service v${this._serviceInfo.version}, protocol ${this._serviceInfo.protocol} (${this._serviceInfo.capabilities.join(", ")})`);
                if ((0, versions_1.isServiceOutdated)(this._serviceInfo.version))
                    console.warn(`[handshake] service BACnet v${this._serviceInfo.version} plus ancien que la version attendue par cet organ (v${versions_1.MIN_SERVICE_VERSION}) : mettez à jour spinal-bacnet-service.`);
            }
            catch (error) {
                this._serviceInfo = { protocol: 1, version: "unknown", capabilities: [] };
                console.warn("[handshake] BACnet service is outdated (protocol 1): no per-request deadline, progress or cancellation. " +
                    "Update and restart spinal-bacnet-service to avoid stuck requests.");
            }
        });
    }
    get _isProtocol2() {
        return this._serviceInfo.protocol >= 2;
    }
    /** à l'arrêt de l'organ : la coupure avec le service est voulue */
    prepareShutdown() {
        this._closing = true;
        if (this._reconnectTimer)
            clearTimeout(this._reconnectTimer);
        this._reconnectTimer = null;
    }
    setBeforeReconnect(hook) {
        this._beforeReconnect = hook;
    }
    /** après chaque reconnexion au service (qui a pu redémarrer, ou changer d'organ hôte) */
    onReconnected(listener) {
        this._reconnectedListeners.push(listener);
    }
    _attachIpcClientHandlers(client, port) {
        client.on("disconnect", () => {
            if (this._ipcClient !== client)
                return;
            this._connected = false;
            if (!this._disconnectedAt)
                this._disconnectedAt = Date.now();
            this._onServiceDisconnected(client);
            void this._reconnectToServer(port);
        });
        client.on(BACNET_COV_EVENT_NAME, (result) => {
            SpinalCov_1.SpinalCov.getInstance().emit(result.eventName, result);
        });
    }
    _reconnectToServer(port) {
        if (this._closing)
            return Promise.resolve();
        if (this._reconnectPromise)
            return this._reconnectPromise;
        const before = this._beforeReconnect ? this._beforeReconnect(this._disconnectedAt || Date.now()) : Promise.resolve();
        this._reconnectPromise = before
            .then(() => this._connectToServer(port))
            .then((client) => __awaiter(this, void 0, void 0, function* () {
            yield this._authenticate(client, port); // avant toute requête, y compris celles en attente
            if (this._reconnectTimer) {
                clearTimeout(this._reconnectTimer);
                this._reconnectTimer = null;
            }
            this._connected = true;
            this._attachIpcClientHandlers(client, port);
            console.log("[thenCallback] reconnected to BACnet service using port", port);
            this._disconnectedAt = 0;
            // le service a pu être redémarré (et mis à jour) : on refait la poignée de main puis on renvoie les lectures en attente
            return this._handshake().then(() => {
                this._resendAfterReconnect();
                for (const listener of this._reconnectedListeners) {
                    try {
                        listener();
                    }
                    catch (error) {
                        console.error("[reconnect] listener failed", error);
                    }
                }
            });
        }))
            .catch((error) => {
            console.error("[catchCallback] Failed to reconnect to BACnet service", error);
            if (!this._reconnectTimer) {
                this._reconnectTimer = setTimeout(() => {
                    this._reconnectTimer = null;
                    void this._reconnectToServer(port);
                }, 5000);
            }
        })
            .finally(() => {
            this._reconnectPromise = null;
        });
        return this._reconnectPromise;
    }
    _connectToServer(port) {
        return new Promise((resolve, reject) => {
            const serverServiceName = this._serverServiceName || SERVICE_NAME;
            const clientServiceName = this._clientId;
            node_ipc_1.default.config.id = clientServiceName; // Set the IPC client ID to the organ name or a default value
            node_ipc_1.default.config.retry = 5000; // Retry every 5 seconds if connection to server is lost
            node_ipc_1.default.config.silent = true; // Disable IPC debug logs
            const ipcServerPort = port;
            let settled = false;
            let lastError = null;
            const settleReject = (error) => {
                if (settled)
                    return;
                settled = true;
                clearTimeout(connectionTimeout);
                reject(error instanceof Error ? error : new Error(String(error)));
            };
            const settleResolve = (client) => {
                if (settled)
                    return;
                settled = true;
                clearTimeout(connectionTimeout);
                this._ipcClient = client;
                resolve(client);
            };
            const connectionTimeout = setTimeout(() => {
                const reason = (lastError === null || lastError === void 0 ? void 0 : lastError.message) ? ` Last error: ${lastError.message}` : "";
                settleReject(new Error(`Failed to connect to IPC server '${serverServiceName}' on port ${ipcServerPort}: timeout.${reason}`));
            }, 15000);
            node_ipc_1.default.connectToNet(serverServiceName, "127.0.0.1", ipcServerPort, () => {
                var _a;
                if (settled)
                    return;
                const client = node_ipc_1.default.of[serverServiceName];
                if (!client) {
                    settleReject(new Error(`IPC client '${serverServiceName}' is unavailable after connection`));
                    return;
                }
                const onConnect = () => {
                    if (typeof client.off === "function")
                        client.off("error", onError);
                    settleResolve(client);
                };
                const onError = (error) => {
                    lastError = error;
                };
                client.on("connect", onConnect);
                client.on("error", onError);
                if (((_a = client.socket) === null || _a === void 0 ? void 0 : _a.readyState) === "open") {
                    onConnect();
                }
            });
        });
    }
    createNewBacnetClient() {
        const client = new bacstack_1.default({ adpuTimeout: 10000 });
        return client;
    }
    getClient() {
        return new Promise((resolve) => {
            if (!this._client)
                this._client = this.createNewBacnetClient();
            return resolve(this._client);
        });
    }
    sendCovRequest(data) {
        data._clientId = this._clientId;
        data.timestamp = Date.now();
        if (this._ipcClient)
            this._ipcClient.emit(COV_EVENT_NAME, data);
    }
    ////////////////////////////////////////////////////////////////
    ////                  GET ALL BACNET OBJECT LIST              //
    ////////////////////////////////////////////////////////////////
    _getDeviceObjectList(device_1, SENSOR_TYPES_1) {
        return __awaiter(this, arguments, void 0, function* (device, SENSOR_TYPES, getListUsingFragment = false, options = {}) {
            return this._sendDataToBacnetServer("_getDeviceObjectList", [device, SENSOR_TYPES, getListUsingFragment], options);
        });
    }
    discoverDevices(networkInfo, options = {}) {
        return this._sendDataToBacnetServer("discoverDevices", [networkInfo], options);
    }
    getItemListByFragment(device, objectId) {
        return __awaiter(this, void 0, void 0, function* () {
            return this._sendDataToBacnetServer("getItemListByFragment", [device, objectId]);
        });
    }
    resetClient() {
        return __awaiter(this, void 0, void 0, function* () {
            return this._sendDataToBacnetServer(CLIENT_RESET_EVENT, []);
        });
    }
    pingDevice(host) {
        return this._sendDataToBacnetServer("pingDevice", [host]);
    }
    ////////////////////////////////////////////////////////////////
    ////                  GET OBJECT DETAIL                       //
    ////////////////////////////////////////////////////////////////
    _getObjectDetail(device_1, objects_1) {
        return __awaiter(this, arguments, void 0, function* (device, objects, options = {}) {
            return this._sendDataToBacnetServer("_getObjectDetail", [device, objects], options);
        });
    }
    _getObjectDetailWithReadPropertyMultiple(device, objects) {
        return __awaiter(this, void 0, void 0, function* () {
            return this._sendDataToBacnetServer("_getObjectDetailWithReadPropertyMultiple", [device, objects]);
        });
    }
    _getObjectDetailWithReadProperty(device, objectId) {
        return __awaiter(this, void 0, void 0, function* () {
            return this._sendDataToBacnetServer("_getObjectDetailWithReadProperty", [device, objectId]);
        });
    }
    _getChildrenNewValue(device, children) {
        return __awaiter(this, void 0, void 0, function* () {
            return this._sendDataToBacnetServer("_getChildrenNewValue", [device, children]);
        });
    }
    _getChildrenNewValueWithMetrics(device, children) {
        return __awaiter(this, void 0, void 0, function* () {
            return this._sendDataToBacnetServer("_getChildrenNewValueWithMetrics", [device, children]);
        });
    }
    //////////////////////////////////////////////////////////////////////
    ////                             OTHER UTILITIES                  ////
    //////////////////////////////////////////////////////////////////////
    _getPropertyValue(address, sadr, objectId, propertyId) {
        return __awaiter(this, void 0, void 0, function* () {
            return this._sendDataToBacnetServer("_getPropertyValue", [address, sadr, objectId, propertyId]);
        });
    }
    getDeviceId(address, sadr) {
        return __awaiter(this, void 0, void 0, function* () {
            return this._sendDataToBacnetServer("getDeviceId", [address, sadr]);
        });
    }
    /** Tableau de priorités (87) et valeur de repli (104) d'un objet commandable ; lecture seule. */
    readPriorityArray(address, sadr, objectId) {
        return __awaiter(this, void 0, void 0, function* () {
            const raw = yield this._sendDataToBacnetServer("readProperty", [address, sadr, objectId, priorityArray_1.PROP_PRIORITY_ARRAY]);
            const relinquish = yield this._sendDataToBacnetServer("readProperty", [address, sadr, objectId, priorityArray_1.PROP_RELINQUISH_DEFAULT]).catch(() => undefined);
            return (0, priorityArray_1.formatPriorityArray)(raw, relinquish);
        });
    }
    /** ReadProperty brut (bacstack : { values: [{ type, value }] }) */
    readPropertyRaw(address, sadr, objectId, property) {
        return this._sendDataToBacnetServer("readProperty", [address, sadr, objectId, property]);
    }
    /** État réel (Status_Flags, Reliability), libellés et valeur (`values`) des objets ; lecture seule. */
    getPointStatus(device_1, objects_1) {
        return __awaiter(this, arguments, void 0, function* (device, objects, texts = false, values = false) {
            if (!this._serviceInfo.capabilities.includes(pointStatus_1.POINT_STATUS_CAPABILITY))
                throw new Error("service BACnet trop ancien pour lire l'état des points : mettez-le à jour");
            if (values && !this._serviceInfo.capabilities.includes(pointStatus_1.POINT_VALUES_CAPABILITY))
                throw new Error("service BACnet trop ancien pour relire les alarmes : mettez-le à jour");
            return this._sendDataToBacnetServer("getPointStatus", [device, objects, { texts, values }]);
        });
    }
    sendPilotRequest(request) {
        return this._sendDataToBacnetServer("writeProperty", [request]);
    }
    /////////////////////////////////////////////////////////
    //                         UTILS                      //
    ////////////////////////////////////////////////////////
    _getObjValue(value) {
        var _a;
        if (typeof value !== "object")
            return value;
        let temp_value = Array.isArray(value) ? (_a = value[0]) === null || _a === void 0 ? void 0 : _a.value : value.value;
        return typeof temp_value === "object" ? "" : temp_value;
    }
    _getPropertyNameByCode(type) {
        const property = GlobalVariables_1.PropertyNames[type];
        if (property)
            return property.toLocaleLowerCase().replace("prop_", "");
        return;
    }
    _getObjectTypeByCode(typeCode) {
        const property = GlobalVariables_1.ObjectTypesCode[typeCode];
        if (property)
            return property.toLocaleLowerCase().replace("object_", "");
        return;
    }
    ////////////////////////////////////////////////////////////////
    ////             COMMUNICATION AVEC LE SERVICE (IPC)          //
    ////////////////////////////////////////////////////////////////
    /**
     * Envoie une requête au service BACnet et attend sa réponse.
     *
     * Protocole 2 : l'échéance d'exécution est transmise au service (qui abandonne la requête au-delà),
     * le service renvoie progression et battements de cœur ; sans signe de vie pendant STALL_TIMEOUT_MS
     * la requête est annulée des deux côtés. Une coupure avec le service fait échouer immédiatement
     * les requêtes en cours, sauf les lectures, renvoyées une fois après la reconnexion.
     * Protocole 1 (ancien service) : délai fixe de 5 min, comme auparavant.
     */
    _sendDataToBacnetServer(functionName, parameters = [], options = {}) {
        const policy = METHOD_POLICIES[functionName] || DEFAULT_POLICY;
        return new Promise((resolve, reject) => {
            const request = {
                id: (0, uuid_1.v4)(),
                name: functionName,
                parameters,
                timeoutMs: options.timeoutMs || policy.timeoutMs,
                idempotent: policy.idempotent,
                attempts: 0,
                onProgress: options.onProgress,
                resolve,
                reject,
                timers: [],
            };
            this._pending.set(request.id, request);
            this._dispatch(request);
        });
    }
    _dispatch(request) {
        const client = this._ipcClient;
        if (!client) {
            this._settle(request, new Error("BACnet IPC client is not connected"));
            return;
        }
        if (!this._connected) {
            // service en cours de reconnexion : une lecture attend (puis part à la reconnexion), le reste échoue tout de suite
            if (request.idempotent && request.attempts < 2)
                this._parkUntilReconnect(request);
            else
                this._settle(request, Object.assign(new Error(`[${request.name}] BACnet service disconnected`), { code: "disconnected" }));
            return;
        }
        request.attempts++;
        request.lastState = undefined;
        request.runPhase = false;
        request.client = client;
        this._clearTimers(request);
        const responseEvent = `${RESPONSE_EVENT_NAME}_${request.id}`;
        const progressEvent = `${PROGRESS_EVENT_NAME}_${request.id}`;
        const onResponse = (response) => {
            if ((response === null || response === void 0 ? void 0 : response.status) === "error") {
                const error = new Error(response.error);
                if (response.code)
                    Object.assign(error, { code: response.code });
                return this._settle(request, error);
            }
            this._settle(request, undefined, response === null || response === void 0 ? void 0 : response.data);
        };
        const onProgress = (progress) => {
            this._armStallTimer(request);
            request.lastState = progress === null || progress === void 0 ? void 0 : progress.state;
            if ((progress === null || progress === void 0 ? void 0 : progress.state) === "running" && !request.runPhase && this._isProtocol2) {
                // démarrée côté service : le délai global repart pour la seule exécution
                request.runPhase = true;
                this._armTotalTimer(request, Math.max(request.timeoutMs, BacnetUtilitiesClass.MAX_RUN_MS) + 15000);
            }
            if (!request.onProgress || !progress)
                return;
            try {
                request.onProgress(progress);
            }
            catch (error) {
                /* le rappel de progression ne doit pas casser la requête */
            }
        };
        client.on(responseEvent, onResponse);
        client.on(progressEvent, onProgress);
        request.detach = () => {
            client.off(responseEvent, onResponse);
            client.off(progressEvent, onProgress);
        };
        // délai global, filet de sécurité : le service répond lui-même à l'échéance (glissante tant que la requête
        // progresse). Protocole 2 : d'abord l'attente en file (la plus longue, celle des lectures lourdes), puis,
        // dès que le service annonce le démarrage, la durée maximale d'exécution ; ancien service : délai fixe historique.
        const total = this._isProtocol2
            ? Math.max(BacnetUtilitiesClass.QUEUE_TIMEOUT_MS, BacnetUtilitiesClass.BULK_QUEUE_TIMEOUT_MS) + 15000
            : Math.max(request.timeoutMs + 30000, BacnetUtilitiesClass.LEGACY_REQUEST_TIMEOUT_MS);
        this._armTotalTimer(request, total);
        this._armStallTimer(request);
        try {
            client.emit(MESSAGE_EVENT_NAME, {
                name: request.name,
                id: request.id,
                parameters: request.parameters,
                _clientId: this._clientId,
                timestamp: Date.now(),
                timeoutMs: request.timeoutMs,
            });
        }
        catch (error) {
            this._settle(request, error instanceof Error ? error : new Error(String(error)));
        }
    }
    _armTotalTimer(request, total) {
        if (request.totalTimer)
            clearTimeout(request.totalTimer);
        const timer = setTimeout(() => {
            this._cancelOnService(request);
            const phase = request.runPhase ? "running" : "waiting in the service queue";
            this._settle(request, Object.assign(new Error(`[${request.name}] BACnet service response timed out after ${total}ms (${phase})`), { code: "timeout" }));
        }, total);
        request.totalTimer = timer;
        request.timers.push(timer);
    }
    /** Surveillance d'activité : réarmée à chaque progression / battement de cœur (protocole 2 uniquement). */
    _armStallTimer(request) {
        if (!this._isProtocol2 || request.name === HELLO_REQUEST)
            return;
        if (request.stallTimer)
            clearTimeout(request.stallTimer);
        const timer = setTimeout(() => {
            // en file côté service : un service récent envoie des signaux pendant l'attente, un ancien non ;
            // l'attente est de toute façon bornée par le service (BACNET_SERVICE_QUEUE_TIMEOUT_MS) et le délai global
            if (request.lastState === "queued")
                return this._armStallTimer(request);
            this._cancelOnService(request);
            this._settle(request, Object.assign(new Error(`[${request.name}] no sign of life from the BACnet service for ${BacnetUtilitiesClass.STALL_TIMEOUT_MS}ms`), { code: "stalled" }));
        }, BacnetUtilitiesClass.STALL_TIMEOUT_MS);
        request.stallTimer = timer;
        request.timers.push(timer);
    }
    _cancelOnService(request) {
        var _a;
        if (!this._isProtocol2)
            return;
        try {
            (_a = request.client) === null || _a === void 0 ? void 0 : _a.emit(CANCEL_EVENT_NAME, { id: request.id });
        }
        catch (error) {
            /* service injoignable : il annulera la requête à la déconnexion */
        }
    }
    _clearTimers(request) {
        var _a;
        request.timers.forEach((timer) => clearTimeout(timer));
        request.timers = [];
        request.stallTimer = undefined;
        request.totalTimer = undefined;
        (_a = request.detach) === null || _a === void 0 ? void 0 : _a.call(request);
        request.detach = undefined;
    }
    _settle(request, error, data) {
        if (!this._pending.has(request.id))
            return;
        this._pending.delete(request.id);
        this._clearTimers(request);
        if (error)
            request.reject(error);
        else
            request.resolve(data);
    }
    /** Coupure : échec immédiat (au lieu d'attendre 5 min), sauf les lectures gardées pour être renvoyées. */
    _onServiceDisconnected(client) {
        for (const request of Array.from(this._pending.values())) {
            if (request.client !== client)
                continue;
            this._clearTimers(request);
            if (request.idempotent && request.attempts < 2) {
                this._parkUntilReconnect(request);
                continue;
            }
            this._settle(request, Object.assign(new Error(`[${request.name}] BACnet service disconnected`), { code: "disconnected" }));
        }
    }
    _parkUntilReconnect(request) {
        this._clearTimers(request);
        request.awaitingReconnect = true;
        request.timers.push(setTimeout(() => this._settle(request, Object.assign(new Error(`[${request.name}] BACnet service disconnected`), { code: "disconnected" })), BacnetUtilitiesClass.RECONNECT_GRACE_MS));
    }
    _resendAfterReconnect() {
        for (const request of Array.from(this._pending.values())) {
            if (!request.awaitingReconnect)
                continue;
            request.awaitingReconnect = false;
            console.log(`[reconnect] resending "${request.name}" after BACnet service reconnection`);
            this._dispatch(request);
        }
    }
}
/** service de protocole 1 (sans échéance ni battement de cœur) : délai fixe comme auparavant */
BacnetUtilitiesClass.LEGACY_REQUEST_TIMEOUT_MS = 300 * 1000;
/** sans aucun signe de vie du service (progression ou battement de cœur, ~10 s) pendant ce délai, la requête est abandonnée */
BacnetUtilitiesClass.STALL_TIMEOUT_MS = Number(process.env.BACNET_SERVICE_STALL_TIMEOUT_MS) || 60 * 1000;
/** attente maximale en file côté service (doit rester >= BACNET_SERVICE_QUEUE_TIMEOUT_MS du service) */
BacnetUtilitiesClass.QUEUE_TIMEOUT_MS = Number(process.env.BACNET_SERVICE_QUEUE_TIMEOUT_MS) || 5 * 60 * 1000;
/** attente maximale en file des lectures lourdes côté service (doit rester >= BACNET_SERVICE_BULK_QUEUE_TIMEOUT_MS du service) */
BacnetUtilitiesClass.BULK_QUEUE_TIMEOUT_MS = Number(process.env.BACNET_SERVICE_BULK_QUEUE_TIMEOUT_MS) || 60 * 60 * 1000;
/**
 * durée maximale d'une requête qui progresse encore (doit rester >= BACNET_SERVICE_MAX_RUN_MS du service) :
 * le service repousse l'échéance d'une lecture qui avance, l'organ ne doit pas la couper avant lui
 */
BacnetUtilitiesClass.MAX_RUN_MS = Number(process.env.BACNET_SERVICE_MAX_RUN_MS) || 2 * 60 * 60 * 1000;
/** délai pour renvoyer une lecture après une coupure avec le service */
BacnetUtilitiesClass.RECONNECT_GRACE_MS = 30 * 1000;
const BacnetUtilities = BacnetUtilitiesClass.getInstance();
exports.BacnetUtilities = BacnetUtilities;
exports.default = BacnetUtilities;
//# sourceMappingURL=BacnetUtilities.js.map