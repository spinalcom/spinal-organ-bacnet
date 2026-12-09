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
class BacnetUtilitiesClass {
    static REQUEST_TIMEOUT_MS = 300 * 1000;
    static instance;
    _client = null;
    _ipcClient = null;
    _clientId = "";
    _serverServiceName = "";
    _reconnectPromise = null;
    _reconnectTimer = null;
    constructor() { }
    clientState = {
        consecutiveFailures: 0,
    };
    static getInstance() {
        if (!this.instance)
            this.instance = new BacnetUtilitiesClass();
        return this.instance;
    }
    async initAndConnect(clientServiceName, serverServiceName, port) {
        this._clientId = clientServiceName;
        this._serverServiceName = serverServiceName;
        this._ipcClient = await this._connectToServer(port);
        this._attachIpcClientHandlers(this._ipcClient, port);
        console.log("[initAndConnect] connected to bacnet service using port", port);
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
                const reason = lastError?.message ? ` Last error: ${lastError.message}` : "";
                settleReject(new Error(`Failed to connect to IPC server '${serverServiceName}' on port ${ipcServerPort}: timeout.${reason}`));
            }, 15000);
            node_ipc_1.default.connectToNet(serverServiceName, "127.0.0.1", ipcServerPort, () => {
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
                if (client.socket?.readyState === "open") {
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
    async _getDeviceObjectList(device, SENSOR_TYPES, getListUsingFragment = false) {
        return this._sendDataToBacnetServer("_getDeviceObjectList", [device, SENSOR_TYPES, getListUsingFragment]);
    }
    discoverDevices(networkInfo) {
        return this._sendDataToBacnetServer("discoverDevices", [networkInfo]);
    }
    async getItemListByFragment(device, objectId) {
        return this._sendDataToBacnetServer("getItemListByFragment", [device, objectId]);
    }
    async resetClient() {
        return this._sendDataToBacnetServer(spinal_bacnet_service_1.CLIENT_RESET_EVENT, []);
    }
    pingDevice(host) {
        return this._sendDataToBacnetServer("pingDevice", [host]);
    }
    ////////////////////////////////////////////////////////////////
    ////                  GET OBJECT DETAIL                       //
    ////////////////////////////////////////////////////////////////
    async _getObjectDetail(device, objects) {
        return this._sendDataToBacnetServer("_getObjectDetail", [device, objects]);
    }
    async _getObjectDetailWithReadPropertyMultiple(device, objects) {
        return this._sendDataToBacnetServer("_getObjectDetailWithReadPropertyMultiple", [device, objects]);
    }
    async _getObjectDetailWithReadProperty(device, objectId) {
        return this._sendDataToBacnetServer("_getObjectDetailWithReadProperty", [device, objectId]);
    }
    async _getChildrenNewValue(device, children) {
        return this._sendDataToBacnetServer("_getChildrenNewValue", [device, children]);
    }
    async _getChildrenNewValueWithMetrics(device, children) {
        return this._sendDataToBacnetServer("_getChildrenNewValueWithMetrics", [device, children]);
    }
    //////////////////////////////////////////////////////////////////////
    ////                             OTHER UTILITIES                  ////
    //////////////////////////////////////////////////////////////////////
    async _getPropertyValue(address, sadr, objectId, propertyId) {
        return this._sendDataToBacnetServer("_getPropertyValue", [address, sadr, objectId, propertyId]);
    }
    async getDeviceId(address, sadr) {
        return this._sendDataToBacnetServer("getDeviceId", [address, sadr]);
    }
    sendPilotRequest(request) {
        return this._sendDataToBacnetServer("writeProperty", [request]);
    }
    /////////////////////////////////////////////////////////
    //                         UTILS                      //
    ////////////////////////////////////////////////////////
    _getObjValue(value) {
        if (typeof value !== "object")
            return value;
        let temp_value = Array.isArray(value) ? value[0]?.value : value.value;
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
const BacnetUtilities = BacnetUtilitiesClass.getInstance();
exports.BacnetUtilities = BacnetUtilities;
exports.default = BacnetUtilities;
//# sourceMappingURL=BacnetUtilities.js.map