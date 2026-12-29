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
exports.spinalPilot = void 0;
const spinal_connector_service_1 = require("spinal-connector-service");
const BacnetUtilities_1 = __importDefault(require("../utilities/BacnetUtilities"));
const SpinalMonitoring_1 = require("./SpinalMonitoring");
const priorityArray_1 = require("../utilities/priorityArray");
const commissioningTests_1 = require("../utilities/commissioningTests");
/** demandes du Studio qui renvoient un résultat (lectures, relâchements, tests de commissioning) */
const isResultRequest = (r) => (0, priorityArray_1.isPriorityReadRequest)(r) || (0, priorityArray_1.isPriorityReleaseRequest)(r) || (0, commissioningTests_1.isPresentValueReadRequest)(r) || (0, commissioningTests_1.isWriteCheckRequest)(r);
/** Une commande part tout de suite : le délai par défaut de SpinalQueue (3 s) sert à regrouper de gros lots. */
const PILOT_DEBOUNCE_MS = 10;
/** résultat d'une lecture renvoyé au Studio dans la demande elle-même (attribut « result », JSON) */
function setPilotResult(pilot, json) {
    const model = pilot;
    if (model.result && typeof model.result.set === "function")
        model.result.set(json);
    else if (typeof model.add_attr === "function")
        model.add_attr({ result: json });
}
function isReadPilot(pilot) {
    try {
        const requests = pilot.requests.get();
        return Array.isArray(requests) && requests.some(isResultRequest);
    }
    catch (_a) {
        return false;
    }
}
class SpinalPilot {
    constructor() {
        this.queue = new spinal_connector_service_1.SpinalQueue(PILOT_DEBOUNCE_MS);
        this.isProcessing = false;
    }
    static getInstance() {
        if (!this.instance) {
            this.instance = new SpinalPilot();
            this.instance.init();
        }
        return this.instance;
    }
    init() {
        this.queue.on("start", () => {
            console.log("[onCallback] start pilot...");
            this.pilot();
        });
    }
    addToPilotList(spinalPilotModel) {
        return __awaiter(this, void 0, void 0, function* () {
            this.queue.addToQueue(spinalPilotModel);
        });
    }
    pilot() {
        return __awaiter(this, void 0, void 0, function* () {
            if (this.isProcessing)
                return;
            this.isProcessing = true;
            try {
                while (!this.queue.isEmpty()) {
                    const pilot = this.queue.dequeue();
                    if (!pilot) {
                        continue;
                    }
                    yield this._handlePilot(pilot);
                }
            }
            finally {
                this.isProcessing = false;
            }
        });
    }
    _handlePilot(pilot) {
        return __awaiter(this, void 0, void 0, function* () {
            const actualState = pilot.state.get();
            // if the pilot is already treated, we remove it from the graph and exit
            if (actualState === spinal_connector_service_1.PILOT_STATES.error || actualState === spinal_connector_service_1.PILOT_STATES.success) {
                console.log("[_handlePilot] pilot already treated with state:", actualState);
                yield pilot.removeFromGraph();
                return;
            }
            try {
                pilot.changeState(spinal_connector_service_1.PILOT_STATES.processing);
                const requests = pilot.requests.get();
                if (!Array.isArray(requests) || requests.length === 0) {
                    throw new Error("Pilot request list is empty");
                }
                // analyse de commissioning : lecture en direct (aucune écriture)
                if (requests.every(commissioningTests_1.isPresentValueReadRequest)) {
                    const results = yield (0, commissioningTests_1.readPresentValues)(requests, {
                        readProperty: (address, sadr, objectId, property) => BacnetUtilities_1.default.readPropertyRaw(address, sadr, objectId, property),
                    });
                    setPilotResult(pilot, JSON.stringify(results));
                    pilot.changeState(spinal_connector_service_1.PILOT_STATES.success);
                    return;
                }
                // analyse de commissioning : test d'écriture non intrusif (valeur actuelle réécrite en P16, puis relâchée)
                if (requests.every(commissioningTests_1.isWriteCheckRequest)) {
                    const canRelease = BacnetUtilities_1.default.getServiceInfo().capabilities.includes(priorityArray_1.RELEASE_CAPABILITY);
                    const results = [];
                    for (const { test } of requests) {
                        const result = yield (0, commissioningTests_1.writeCheck)(test, {
                            canRelease,
                            readPriorityArray: (address, sadr, objectId) => BacnetUtilities_1.default.readPriorityArray(address, sadr, objectId),
                            write: (request) => BacnetUtilities_1.default.sendPilotRequest(request),
                        });
                        if (result.status !== "ok")
                            console.log(`[_handlePilot] test d'écriture ${test.address} ${test.objectId.type}:${test.objectId.instance} : ${result.status} — ${result.reason}`);
                        results.push(result);
                    }
                    setPilotResult(pilot, JSON.stringify(results));
                    pilot.changeState(spinal_connector_service_1.PILOT_STATES.success);
                    return;
                }
                // lecture du tableau de priorités demandée par le Studio : aucune écriture
                if (requests.every(priorityArray_1.isPriorityReadRequest)) {
                    const results = [];
                    for (const { read } of requests)
                        results.push(yield BacnetUtilities_1.default.readPriorityArray(read.address, read.SADR, read.objectId));
                    setPilotResult(pilot, JSON.stringify(results));
                    pilot.changeState(spinal_connector_service_1.PILOT_STATES.success);
                    return;
                }
                // relâchement d'une priorité : NULL écrit à cette priorité, puis tableau relu pour le Studio
                if (requests.every(priorityArray_1.isPriorityReleaseRequest)) {
                    if (!BacnetUtilities_1.default.getServiceInfo().capabilities.includes(priorityArray_1.RELEASE_CAPABILITY)) {
                        throw new Error("service BACnet trop ancien pour relâcher une priorité : mettez-le à jour");
                    }
                    const results = [];
                    for (const { release } of requests) {
                        const priority = Number(release.priority);
                        if (!(0, priorityArray_1.isReleasablePriority)(priority))
                            throw new Error(`priorité ${release.priority} non relâchable`);
                        const write = { address: release.address, SADR: release.SADR, deviceId: release.deviceId, objectId: release.objectId, priority, value: 0, release: true };
                        yield BacnetUtilities_1.default.sendPilotRequest(write);
                        results.push(yield BacnetUtilities_1.default.readPriorityArray(release.address, release.SADR, release.objectId));
                        void SpinalMonitoring_1.spinalMonitoring.refreshAfterWrite(write);
                    }
                    setPilotResult(pilot, JSON.stringify(results));
                    pilot.changeState(spinal_connector_service_1.PILOT_STATES.success);
                    return;
                }
                if (requests.some(isResultRequest))
                    throw new Error("Pilot request mixes reads, releases, tests and writes");
                for (const request of requests) {
                    yield BacnetUtilities_1.default.sendPilotRequest(request);
                }
                console.log("[_handlePilot] pilot success");
                pilot.changeState(spinal_connector_service_1.PILOT_STATES.success);
                // relecture en arrière-plan : elle ne retarde ni la réponse, ni les commandes suivantes
                for (const request of requests)
                    void SpinalMonitoring_1.spinalMonitoring.refreshAfterWrite(request);
            }
            catch (error) {
                console.error(`[_handlePilot] pilot failed due to: "${error.message}"`);
                if (isReadPilot(pilot))
                    setPilotResult(pilot, JSON.stringify({ error: String((error === null || error === void 0 ? void 0 : error.message) || error) }));
                pilot.changeState(spinal_connector_service_1.PILOT_STATES.error);
            }
            finally {
                yield pilot.removeFromGraph();
            }
        });
    }
}
const spinalPilot = SpinalPilot.getInstance();
exports.spinalPilot = spinalPilot;
exports.default = spinalPilot;
//# sourceMappingURL=SpinalPilot.js.map