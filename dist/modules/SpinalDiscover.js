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
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.spinalDiscover = void 0;
const events_1 = require("events");
const spinal_connector_service_1 = require("spinal-connector-service");
const spinal_model_bmsnetwork_1 = require("spinal-model-bmsnetwork");
const SpinalDevice_1 = require("./SpinalDevice");
const spinal_connector_service_2 = require("spinal-connector-service");
const SpinalNetworkUtilities_1 = require("../utilities/SpinalNetworkUtilities");
const BacnetUtilities_1 = __importDefault(require("../utilities/BacnetUtilities"));
const config_1 = require("../config");
const UnansweredTargets_1 = require("./UnansweredTargets");
class SpinalDiscover {
    constructor(model) {
        var _a, _b;
        this.devices = new Map();
        this.discoverModel = model;
        this.CONNECTION_TIME_OUT = ((_b = (_a = model.network) === null || _a === void 0 ? void 0 : _a.timeout) === null || _b === void 0 ? void 0 : _b.get()) || 15000;
        // this.init(model)
    }
    init() {
        return __awaiter(this, void 0, void 0, function* () {
            // this.client = await BacnetUtilities.getClient();
            this._bindState();
        });
    }
    _bindState() {
        this.bindSateProcess = this.discoverModel.state.bind(() => {
            switch (this.discoverModel.state.get()) {
                case spinal_connector_service_2.STATES.discovering:
                    this._discover();
                    break;
                case spinal_connector_service_2.STATES.creating:
                    this._createNodes();
                default:
                    break;
            }
        });
    }
    getNetworkInfo() {
        var _a;
        const tempNetwork = ((_a = this.discoverModel.network) === null || _a === void 0 ? void 0 : _a.get()) || {};
        return {
            mode: tempNetwork.useBroadcast ? "broadcast" : "unicast",
            broadcastAddress: tempNetwork.address || "255.255.255.255",
            port: tempNetwork.port || 47808,
            interface: tempNetwork.interface || "",
            apduTimeout: tempNetwork.apduTimeout || 3000,
            ips: tempNetwork.ips || [],
        };
    }
    _discover() {
        return __awaiter(this, void 0, void 0, function* () {
            const networkInfo = this.getNetworkInfo();
            try {
                console.log("[_discover] Starting discovery using:", networkInfo.mode);
                // délai proportionnel au nombre de cibles : le service sonde par lots de 8 les adresses muettes
                // (≈ 2 délais APDU par lot), plus l'attente des I-Am
                const targets = Array.isArray(networkInfo.ips) ? networkInfo.ips.length : 0;
                const apduTimeout = Number(networkInfo.apduTimeout) || 3000;
                const timeoutMs = Math.max(5 * 60000, 60000 + Math.ceil(targets / 8) * apduTimeout * 3);
                const devices = yield BacnetUtilities_1.default.discoverDevices(networkInfo, { timeoutMs });
                this._recordUnanswered(networkInfo, devices || []);
                if (devices.length === 0) {
                    console.log("[_discover] No device found, timeout !");
                    this.discoverModel.changeState(spinal_connector_service_2.STATES.timeout);
                    return;
                }
                this.discoverModel.setTreeDiscovered(devices);
                this.discoverModel.changeState(spinal_connector_service_2.STATES.discovered);
            }
            catch (error) {
                console.log("[_discover] No device found, timeout !");
                this._recordUnanswered(networkInfo, []);
                this.discoverModel.changeState(spinal_connector_service_2.STATES.timeout);
            }
        });
    }
    /** IP unicast restées muettes : mémorisées pour le rapport du Studio et resondées (UnansweredTargets) */
    _recordUnanswered(networkInfo, devices) {
        var _a, _b, _c;
        try {
            UnansweredTargets_1.unansweredWatch.recordDiscovery(networkInfo, devices, ((_c = (_b = (_a = this.discoverModel.network) === null || _a === void 0 ? void 0 : _a.name) === null || _b === void 0 ? void 0 : _b.get) === null || _c === void 0 ? void 0 : _c.call(_b)) || "");
        }
        catch (error) {
            console.warn("[_discover] IP sans réponse non mémorisées :", (error === null || error === void 0 ? void 0 : error.message) || error);
        }
    }
    _createNodes() {
        return __awaiter(this, void 0, void 0, function* () {
            console.log("[_createNodes] creating nodes in graph...");
            try {
                const queue = yield this._getDevicesSelected(this.discoverModel);
                const { context, graph, organ, network } = yield SpinalNetworkUtilities_1.SpinalNetworkUtilities.initSpinalDiscoverNetwork(this.discoverModel);
                const devicesObj = yield this._getDevicesNodes(network);
                while (!queue.isEmpty()) {
                    const device = queue.dequeue();
                    if (typeof device === "undefined")
                        continue;
                    const deviceId = device.deviceId;
                    const deviceAlreadyExist = devicesObj[deviceId];
                    let spinalDevice = this.devices.get(deviceId);
                    if (!spinalDevice) {
                        spinalDevice = new SpinalDevice_1.SpinalDevice(device);
                        yield spinalDevice.init();
                        this.devices.set(deviceId, spinalDevice);
                    }
                    if (spinalDevice)
                        yield spinalDevice.createDeviceNodeInGraph(graph, context, network, deviceAlreadyExist);
                    // if (deviceAlreadyExist) continue;
                }
                this.discoverModel.changeState(spinal_connector_service_2.STATES.created);
                console.log("[_createNodes] nodes created with success!");
            }
            catch (error) {
                this.discoverModel.changeState(spinal_connector_service_2.STATES.error);
                console.error("[_createNodes] Error creating nodes:", error.message || error);
            }
            finally {
                const state = this.discoverModel.state.get();
                if (state === spinal_connector_service_2.STATES.created) {
                    this.discoverModel.state.unbind(this.bindSateProcess);
                    this.discoverModel.removeFromGraph();
                }
            }
        });
    }
    _getDevicesNodes(network) {
        return __awaiter(this, void 0, void 0, function* () {
            var _a;
            const obj = {};
            const devices = yield network.getChildren(spinal_model_bmsnetwork_1.SpinalBmsDevice.relationName);
            for (const device of devices) {
                const id = (_a = device.info.idNetwork) === null || _a === void 0 ? void 0 : _a.get();
                if (typeof id !== "undefined")
                    obj[id] = device;
            }
            return obj;
        });
    }
    _getDevicesSelected(discoverModel) {
        return __awaiter(this, void 0, void 0, function* () {
            var _a;
            const queue = new spinal_connector_service_1.SpinalQueue();
            const { protocol, host, port } = (_a = (0, config_1.getConfig)()) === null || _a === void 0 ? void 0 : _a.spinalConnector;
            const url = `${protocol}://${host}:${port}`;
            console.log("[_getDevicesSelected] ", url);
            const list = yield discoverModel.getTreeToCreate(url);
            queue.addToQueue(list);
            return queue;
        });
    }
}
class Discover extends events_1.EventEmitter {
    constructor() {
        super();
        this._discoverQueue = new spinal_connector_service_1.SpinalQueue();
        this._isProcess = false;
        this._listenEvent();
    }
    static getInstance() {
        if (!this.instance)
            this.instance = new Discover();
        return this.instance;
    }
    addToQueue(model) {
        this._discoverQueue.addToQueue(model);
    }
    _listenEvent() {
        this._discoverQueue.on("start", () => {
            if (!this._isProcess) {
                this._isProcess = true;
                this._discoverNext();
            }
        });
        this.on("next", () => {
            this._discoverNext();
        });
    }
    _discoverNext() {
        if (this._discoverQueue.isEmpty()) {
            this._isProcess = false;
            return;
        }
        const model = this._discoverQueue.dequeue();
        if (!model) {
            this.emit("next");
            return;
        }
        const spinalDiscover = new SpinalDiscover(model);
        spinalDiscover.init();
        let timeout = false;
        let bindSateProcess = model.state.bind(() => {
            const state = model.state.get();
            switch (state) {
                case spinal_connector_service_2.STATES.discovered:
                    model.state.unbind(bindSateProcess);
                    if (!timeout)
                        this.emit("next");
                    break;
                case spinal_connector_service_2.STATES.timeout:
                    if (!timeout)
                        this.emit("next");
                    timeout = true;
                default:
                    break;
            }
        });
    }
}
exports.spinalDiscover = Discover.getInstance();
exports.default = exports.spinalDiscover;
//# sourceMappingURL=SpinalDiscover.js.map