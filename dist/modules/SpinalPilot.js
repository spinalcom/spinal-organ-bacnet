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
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.spinalPilot = exports.timedReleases = exports.PILOT_FEATURES = void 0;
const spinal_connector_service_1 = require("spinal-connector-service");
const BacnetUtilities_1 = __importDefault(require("../utilities/BacnetUtilities"));
const SpinalMonitoring_1 = require("./SpinalMonitoring");
const priorityArray_1 = require("../utilities/priorityArray");
const commissioningTests_1 = require("../utilities/commissioningTests");
const pointStatus_1 = require("../utilities/pointStatus");
const organHealth_1 = require("../utilities/organHealth");
const serviceElection_1 = require("../utilities/serviceElection");
const SpinalObjectReader_1 = require("./SpinalObjectReader");
const commandLog_1 = require("./commandLog");
const TimedReleases_1 = require("./TimedReleases");
/** demandes du Studio qui renvoient un résultat (lectures, relâchements, tests de commissioning) */
const isResultRequest = (r) => (0, pointStatus_1.isPointStatusRequest)(r) || (0, organHealth_1.isHealthRequest)(r) || (0, TimedReleases_1.isTimedWriteRequest)(r) || (0, priorityArray_1.isPriorityReadRequest)(r) || (0, priorityArray_1.isPriorityReleaseRequest)(r) || (0, commissioningTests_1.isPresentValueReadRequest)(r) || (0, commissioningTests_1.isWriteCheckRequest)(r);
/** fonctionnalités annoncées au Studio (attribut bacnetFeatures de l'organ) */
exports.PILOT_FEATURES = ["pointStatus", "timedWrite", "commandLog", "health", "pointValues"];
const serviceCanRelease = () => BacnetUtilities_1.default.getServiceInfo().capabilities.includes(priorityArray_1.RELEASE_CAPABILITY);
/** commandes temporaires : relâchées par l'organ à l'échéance */
exports.timedReleases = new TimedReleases_1.TimedReleases({
    readPriorityArray: (address, sadr, objectId) => BacnetUtilities_1.default.readPriorityArray(address, sadr, objectId),
    write: (request) => BacnetUtilities_1.default.sendPilotRequest(request),
    canRelease: serviceCanRelease,
    refresh: (request) => void SpinalMonitoring_1.spinalMonitoring.refreshAfterWrite(request),
});
/** exécute une commande et la note au journal, réussie ou non */
function logged(target, details, action) {
    return __awaiter(this, void 0, void 0, function* () {
        const { meta, priority } = details, rest = __rest(details, ["meta", "priority"]);
        const entry = Object.assign(Object.assign(Object.assign({}, rest), (Number(priority) ? { priority: Number(priority) } : {})), meta);
        try {
            const result = yield action();
            commandLog_1.commandLog.record(target, Object.assign(Object.assign({}, entry), { ok: true }));
            return result;
        }
        catch (error) {
            commandLog_1.commandLog.record(target, Object.assign(Object.assign({}, entry), { ok: false, error: (error === null || error === void 0 ? void 0 : error.message) || String(error) }));
            throw error;
        }
    });
}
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
                    const canRelease = serviceCanRelease();
                    const results = [];
                    for (const request of requests) {
                        const { test } = request;
                        const result = yield (0, commissioningTests_1.writeCheck)(test, {
                            canRelease,
                            readPriorityArray: (address, sadr, objectId) => BacnetUtilities_1.default.readPriorityArray(address, sadr, objectId),
                            write: (request) => BacnetUtilities_1.default.sendPilotRequest(request),
                        });
                        if (result.status !== "ok")
                            console.log(`[_handlePilot] test d'écriture ${test.address} ${test.objectId.type}:${test.objectId.instance} : ${result.status} — ${result.reason}`);
                        if (result.status !== "skipped")
                            commandLog_1.commandLog.record(test, Object.assign(Object.assign({ action: "test", value: result.value, priority: commissioningTests_1.TEST_PRIORITY, ok: result.status === "ok" }, (result.status === "ok" ? {} : { error: result.reason })), (0, commandLog_1.metaOf)(request)));
                        results.push(result);
                    }
                    setPilotResult(pilot, JSON.stringify(results));
                    pilot.changeState(spinal_connector_service_1.PILOT_STATES.success);
                    return;
                }
                // état réel des points (alarme, défaut, forcé localement, hors service) et libellés : aucune écriture
                if (requests.every(pointStatus_1.isPointStatusRequest)) {
                    const results = [];
                    for (const request of requests)
                        results.push(yield (0, pointStatus_1.readPointStatus)(request, (device, objects, texts, values) => BacnetUtilities_1.default.getPointStatus(device, objects, texts, values)));
                    setPilotResult(pilot, JSON.stringify(results));
                    pilot.changeState(spinal_connector_service_1.PILOT_STATES.success);
                    return;
                }
                // santé de l'organ et du service
                if (requests.every(organHealth_1.isHealthRequest)) {
                    const health = yield (0, organHealth_1.collectHealth)({
                        service: () => BacnetUtilities_1.default.getServiceHealth(),
                        serviceInfo: () => BacnetUtilities_1.default.getServiceInfo(),
                        hostsService: () => serviceElection_1.serviceHosting.here,
                        monitoring: () => SpinalMonitoring_1.spinalMonitoring.stats(),
                        objectReads: () => SpinalObjectReader_1.objectReadQueue.stats(),
                        timedReleases: () => exports.timedReleases.list().length,
                    });
                    setPilotResult(pilot, JSON.stringify([health]));
                    pilot.changeState(spinal_connector_service_1.PILOT_STATES.success);
                    return;
                }
                // commande temporaire : écrite puis relâchée par l'organ à l'échéance
                if (requests.every(TimedReleases_1.isTimedWriteRequest)) {
                    const results = [];
                    for (const request of requests) {
                        const { timed } = request;
                        const meta = (0, commandLog_1.metaOf)(request);
                        const until = Date.now() + Number(timed.durationS) * 1000;
                        results.push(yield logged(timed, Object.assign({ action: "timed", value: timed.value, priority: timed.priority, meta }, (Number.isFinite(until) && { until })), () => exports.timedReleases.write(request, meta)));
                        void SpinalMonitoring_1.spinalMonitoring.refreshAfterWrite(timed);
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
                    if (!serviceCanRelease()) {
                        throw new Error("service BACnet trop ancien pour relâcher une priorité : mettez-le à jour");
                    }
                    const results = [];
                    for (const request of requests) {
                        const { release } = request;
                        const priority = Number(release.priority);
                        if (!(0, priorityArray_1.isReleasablePriority)(priority))
                            throw new Error(`priorité ${release.priority} non relâchable`);
                        const write = { address: release.address, SADR: release.SADR, deviceId: release.deviceId, objectId: release.objectId, priority, value: 0, release: true };
                        yield exports.timedReleases.lock.run((0, TimedReleases_1.targetKey)(write), () => logged(write, { action: "release", priority, meta: (0, commandLog_1.metaOf)(request) }, () => __awaiter(this, void 0, void 0, function* () {
                            yield BacnetUtilities_1.default.sendPilotRequest(write);
                            exports.timedReleases.cancel(write);
                        })));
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
                    const _a = request, { meta } = _a, write = __rest(_a, ["meta"]);
                    const released = write.release === true || write.value === null;
                    yield exports.timedReleases.lock.run((0, TimedReleases_1.targetKey)(write), () => logged(write, Object.assign(Object.assign({ action: released ? "release" : "write" }, (released ? {} : { value: write.value })), { priority: write.priority, meta: (0, commandLog_1.metaOf)(request) }), () => __awaiter(this, void 0, void 0, function* () {
                        yield BacnetUtilities_1.default.sendPilotRequest(write);
                        exports.timedReleases.cancel(write);
                    })));
                }
                console.log("[_handlePilot] pilot success");
                pilot.changeState(spinal_connector_service_1.PILOT_STATES.success);
                // relecture en arrière-plan : elle ne retarde ni la réponse, ni les commandes suivantes
                for (const request of requests)
                    void SpinalMonitoring_1.spinalMonitoring.refreshAfterWrite(request);
            }
            catch (error) {
                console.error(`[_handlePilot] pilot failed due to: "${error.message}"`);
                // raison du refus rendue au Studio, pour une écriture aussi (objet en lecture seule, automate injoignable…)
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