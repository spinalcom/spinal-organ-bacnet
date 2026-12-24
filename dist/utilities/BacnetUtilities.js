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
const bacstack_1 = __importDefault(require("bacstack"));
const GlobalVariables_1 = require("./GlobalVariables");
const SpinalCov_1 = require("../modules/SpinalCov");
const uuid_1 = require("uuid");
const node_ipc_1 = __importDefault(require("node-ipc"));
const spinal_bacnet_service_1 = require("spinal-bacnet-service");
const readOnly_1 = require("./readOnly");
class BacnetUtilitiesClass {
    constructor() {
        this._client = null;
        this._ipcClient = null;
        this._clientId = "";
        this._serverServiceName = "";
        this._reconnectPromise = null;
        this._reconnectTimer = null;
        this.clientState = {
            consecutiveFailures: 0,
        };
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
            this._attachIpcClientHandlers(this._ipcClient, port);
            console.log("[initAndConnect] connected to bacnet service using port", port);
        });
    }
    _attachIpcClientHandlers(client, port) {
        client.on("disconnect", () => {
            if (this._ipcClient !== client)
                return;
            void this._reconnectToServer(port);
        });
        client.on(spinal_bacnet_service_1.BACNET_COV_EVENT_NAME, (result) => {
            SpinalCov_1.SpinalCov.getInstance().emit(result.eventName, result);
        });
    }
    _reconnectToServer(port) {
        if (this._reconnectPromise)
            return this._reconnectPromise;
        this._reconnectPromise = this._connectToServer(port)
            .then((client) => {
            if (this._reconnectTimer) {
                clearTimeout(this._reconnectTimer);
                this._reconnectTimer = null;
            }
            this._attachIpcClientHandlers(client, port);
            console.log("[thenCallback] reconnected to BACnet service using port", port);
        })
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
            const serverServiceName = this._serverServiceName || spinal_bacnet_service_1.SERVICE_NAME;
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
            this._ipcClient.emit(spinal_bacnet_service_1.COV_EVENT_NAME, data);
    }
    ////////////////////////////////////////////////////////////////
    ////                  GET ALL BACNET OBJECT LIST              //
    ////////////////////////////////////////////////////////////////
    _getDeviceObjectList(device_1, SENSOR_TYPES_1) {
        return __awaiter(this, arguments, void 0, function* (device, SENSOR_TYPES, getListUsingFragment = false) {
            return this._sendDataToBacnetServer("_getDeviceObjectList", [device, SENSOR_TYPES, getListUsingFragment]);
        });
    }
    discoverDevices(networkInfo) {
        return this._sendDataToBacnetServer("discoverDevices", [networkInfo]);
    }
    getItemListByFragment(device, objectId) {
        return __awaiter(this, void 0, void 0, function* () {
            return this._sendDataToBacnetServer("getItemListByFragment", [device, objectId]);
        });
    }
    resetClient() {
        return __awaiter(this, void 0, void 0, function* () {
            return this._sendDataToBacnetServer(spinal_bacnet_service_1.CLIENT_RESET_EVENT, []);
        });
    }
    pingDevice(host) {
        return this._sendDataToBacnetServer("pingDevice", [host]);
    }
    ////////////////////////////////////////////////////////////////
    ////                  GET OBJECT DETAIL                       //
    ////////////////////////////////////////////////////////////////
    _getObjectDetail(device, objects) {
        return __awaiter(this, void 0, void 0, function* () {
            return this._sendDataToBacnetServer("_getObjectDetail", [device, objects]);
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
    sendPilotRequest(request) {
        // the only call that writes to a device
        if ((0, readOnly_1.isReadOnly)())
            return Promise.reject(new Error(readOnly_1.READ_ONLY_MESSAGE));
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
    _sendDataToBacnetServer(functionName, parameters = []) {
        return new Promise((resolve, reject) => {
            const client = this._ipcClient;
            if (!client) {
                reject(new Error("BACnet IPC client is not connected"));
                return;
            }
            const params = {
                name: functionName,
                id: (0, uuid_1.v4)(),
                parameters: parameters,
                _clientId: this._clientId,
                timestamp: Date.now(),
            };
            const responseEvent = `${spinal_bacnet_service_1.RESPONSE_EVENT_NAME}_${params.id}`;
            let timeout;
            const cleanup = () => {
                clearTimeout(timeout);
                client.off(responseEvent, onResponse);
            };
            const onResponse = (response) => {
                cleanup();
                if (response.status === "error") {
                    return reject(new Error(response.error));
                }
                resolve(response.data);
            };
            timeout = setTimeout(() => {
                client.off(responseEvent, onResponse);
                reject(new Error(`[${functionName}] BACnet service response timed out after ${BacnetUtilitiesClass.REQUEST_TIMEOUT_MS}ms`));
            }, BacnetUtilitiesClass.REQUEST_TIMEOUT_MS);
            client.once(responseEvent, onResponse);
            try {
                client.emit(spinal_bacnet_service_1.MESSAGE_EVENT_NAME, params);
            }
            catch (error) {
                cleanup();
                reject(error);
            }
        });
    }
}
BacnetUtilitiesClass.REQUEST_TIMEOUT_MS = 300 * 1000;
const BacnetUtilities = BacnetUtilitiesClass.getInstance();
exports.BacnetUtilities = BacnetUtilities;
exports.default = BacnetUtilities;
//# sourceMappingURL=BacnetUtilities.js.map