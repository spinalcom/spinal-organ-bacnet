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
exports.GetPm2Instance = void 0;
exports.bindAllModels = bindAllModels;
exports.publishOrganFeatures = publishOrganFeatures;
exports.restartProcessById = restartProcessById;
exports.loadPtrValue = loadPtrValue;
exports.decodeBitStringValue = decodeBitStringValue;
const SpinalObjectReader_1 = require("../modules/SpinalObjectReader");
const commissioningTests_1 = require("./commissioningTests");
const spinal_model_bacnet_1 = require("spinal-model-bacnet");
const spinal_connector_service_1 = require("spinal-connector-service");
const SpinalNetworkUtilities_1 = require("./SpinalNetworkUtilities");
const SpinalDiscover_1 = require("../modules/SpinalDiscover");
const SpinalMonitoring_1 = require("../modules/SpinalMonitoring");
const SpinalPilot_1 = require("../modules/SpinalPilot");
const pm2_1 = __importDefault(require("pm2"));
const Q = require("q");
function bindAllModels(organModel) {
    const listenerAlreadyBinded = new Set();
    const discoverAlreadyBinded = new Set();
    ///////////////// listen discover model to browse bacnet network and get all devices (broadcast or unicast)
    bindDiscoverModel(organModel, discoverAlreadyBinded);
    ///////////////// listen pilot model to update bacnet value of devices
    bindPilotModels(organModel);
    ///////////////// listen listener model to monitor devices
    bindListenerModels(organModel, listenerAlreadyBinded);
    ///////////////// listen allbacnetvalues model to get bacnet values of devices
    bindAllBacnetValues(organModel);
    // annonce à l'assistant du Studio : lecture en lot (parallèle, modes, battement de cœur) disponible
    publishOrganFeatures(organModel, [...SpinalObjectReader_1.OBJECT_READ_FEATURES, ...commissioningTests_1.COMMISSIONING_FEATURES, ...SpinalPilot_1.PILOT_FEATURES, "historyDeadband", "eventLog"]);
}
function publishOrganFeatures(organModel, features) {
    const value = features.join(",");
    const model = organModel;
    if (!model.bacnetFeatures)
        model.add_attr({ bacnetFeatures: value });
    else if (model.bacnetFeatures.get() !== value)
        model.bacnetFeatures.set(value);
}
const GetPm2Instance = (organName) => {
    return new Promise((resolve, reject) => {
        pm2_1.default.list((err, apps) => {
            if (err) {
                return reject(err);
            }
            const instance = apps.find((app) => app.name === organName);
            resolve(instance);
        });
    });
};
exports.GetPm2Instance = GetPm2Instance;
/** délai avant de retirer une demande terminée du graphe : laisse le temps à l'interface de lire l'état final */
const FINISHED_VALUE_MODEL_TTL_MS = 60 * 1000;
function bindAllBacnetValues(organModel) {
    // Demandes déjà prises en charge par cet organ. Auparavant chaque ajout dans la liste faisait retraiter
    // TOUTES les demandes : une demande encore en attente était remise en file (automate relu plusieurs fois)
    // et une demande en cours était passée en erreur puis supprimée alors que sa lecture continuait.
    const handled = new Set();
    organModel.allBacnetValues.modification_date.bind(() => __awaiter(this, void 0, void 0, function* () {
        const allBacnetValuesList = yield organModel.getBacnetValuesModelFromGraph();
        if (!allBacnetValuesList) {
            console.error("[bindCallback] no bacnet values model found in graph");
            return;
        }
        for (const spinalBacnetValueModel of Array.from(allBacnetValuesList)) {
            const serverId = spinalBacnetValueModel._server_id;
            if (handled.has(serverId))
                continue;
            handled.add(serverId);
            watchValueModelCompletion(spinalBacnetValueModel, () => handled.delete(serverId));
            SpinalBacnetValueModelCallback(spinalBacnetValueModel, organModel);
        }
    }), true);
}
/** Retire la demande du graphe une fois terminée (succès ou erreur), après FINISHED_VALUE_MODEL_TTL_MS. */
function watchValueModelCompletion(model, onRemoved) {
    const isFinal = () => [spinal_model_bacnet_1.BACNET_VALUES_STATE.success, spinal_model_bacnet_1.BACNET_VALUES_STATE.error].includes(model.state.get());
    let scheduled = false;
    const schedule = () => {
        var _a;
        if (scheduled || !isFinal())
            return;
        scheduled = true;
        model.state.unbind(binding);
        const timer = setTimeout(() => __awaiter(this, void 0, void 0, function* () {
            try {
                yield model.removeFromGraph();
            }
            catch (error) {
                /* déjà retirée (par l'interface) */
            }
            onRemoved();
        }), FINISHED_VALUE_MODEL_TTL_MS);
        (_a = timer.unref) === null || _a === void 0 ? void 0 : _a.call(timer);
    };
    const binding = model.state.bind(schedule, false);
    schedule();
}
function bindListenerModels(organModel, listenerAlreadyBinded) {
    organModel.listener.modification_date.bind(() => __awaiter(this, void 0, void 0, function* () {
        const listenerList = yield organModel.getListenerModelFromGraph();
        if (!listenerList) {
            console.error("[bindCallback] no listener model found in graph");
            return;
        }
        for (let i = 0; i < listenerList.length; i++) {
            const spinalListenerModel = listenerList[i];
            if (listenerAlreadyBinded.has(spinalListenerModel._server_id))
                continue;
            SpinalListenerCallback(spinalListenerModel, organModel);
            listenerAlreadyBinded.add(spinalListenerModel._server_id);
        }
    }), true);
}
function bindPilotModels(organModel) {
    organModel.pilot.modification_date.bind(() => __awaiter(this, void 0, void 0, function* () {
        const pilotList = yield organModel.getPilotModelFromGraph();
        if (!pilotList) {
            console.error("[bindCallback] no pilot model found in graph");
            return;
        }
        for (const spinalPilotModel of pilotList) {
            SpinalPilotCallback(spinalPilotModel, organModel);
        }
    }), true);
}
function bindDiscoverModel(organModel, discoverAlreadyBinded) {
    organModel.discover.modification_date.bind(() => __awaiter(this, void 0, void 0, function* () {
        const discoverList = yield organModel.getDiscoverModelFromGraph();
        if (!discoverList) {
            console.error("[bindCallback] no discover model found in graph");
            return;
        }
        for (const spinalDiscoverModel of discoverList) {
            if (discoverAlreadyBinded.has(spinalDiscoverModel._server_id))
                continue;
            SpinalDiscoverCallback(spinalDiscoverModel, organModel);
            discoverAlreadyBinded.add(spinalDiscoverModel._server_id);
        }
    }));
}
function restartProcessById(instanceId) {
    return new Promise((resolve, reject) => {
        pm2_1.default.restart(instanceId, (err) => {
            if (err)
                return resolve(false);
            resolve(true);
        });
    });
}
////////////////////////////////////////////////
////                 CALLBACKS                //
////////////////////////////////////////////////
function SpinalDiscoverCallback(spinalDiscoverModel, organModel) {
    return __awaiter(this, void 0, void 0, function* () {
        try {
            // await WaitModelReady();
            //// this check is not necessary when not using load_type
            // const itsForThisOrgan = await checkOrgan(spinalDiscoverModel, organModel.id?.get() || '');
            // if (!itsForThisOrgan) return;
            const actualState = spinalDiscoverModel.state.get();
            // if the state is different than initial that means that the discover model was already treated
            if (actualState !== spinal_connector_service_1.STATES.discovering && actualState !== spinal_connector_service_1.STATES.initial) {
                spinalDiscoverModel.changeState(spinal_connector_service_1.STATES.error);
                return spinalDiscoverModel.removeFromGraph();
            }
            SpinalDiscover_1.spinalDiscover.addToQueue(spinalDiscoverModel);
            // new SpinalDiscover(spinalDiscoverModel);
        }
        catch (error) {
            spinalDiscoverModel.removeFromGraph();
        }
    });
}
function SpinalBacnetValueModelCallback(spinalBacnetValueModel, organModel) {
    return __awaiter(this, void 0, void 0, function* () {
        // await WaitModelReady();
        try {
            //// this check is not necessary when not using load_type
            // const itsForThisOrgan = await checkOrgan(spinalBacnetValueModel, organModel.id?.get() || '');
            // if (!itsForThisOrgan) return;
            const { context, device } = yield SpinalNetworkUtilities_1.SpinalNetworkUtilities.initSpinalBacnetValueModel(spinalBacnetValueModel);
            if (spinalBacnetValueModel.state.get() === spinal_model_bacnet_1.BACNET_VALUES_STATE.wait)
                SpinalObjectReader_1.objectReadQueue.add({ device: device.info.get(), node: device, context, model: spinalBacnetValueModel });
            else
                throw new Error("lost connection with bacnet network");
        }
        catch (error) {
            // sans ce message, le Studio affichait un échec que rien n'expliquait dans les journaux de l'organ
            console.error(`[object read] demande refusée : ${(error === null || error === void 0 ? void 0 : error.message) || error}`);
            yield spinalBacnetValueModel.changeState(spinal_model_bacnet_1.BACNET_VALUES_STATE.error);
            return spinalBacnetValueModel.removeFromGraph();
        }
    });
}
function SpinalListenerCallback(spinalListenerModel, organModel) {
    // await WaitModelReady();
    //// this check is not necessary when not using load_type
    // const itsForThisOrgan = await checkOrgan(spinalListenerModel, organModel.id?.get() || '');
    // if (itsForThisOrgan) spinalMonitoring.addToMonitoringList(spinalListenerModel);
    SpinalMonitoring_1.spinalMonitoring.addToMonitoringList(spinalListenerModel);
}
function SpinalPilotCallback(spinalPilotModel, organModel) {
    // await WaitModelReady();
    //// this check is not necessary when not using load_type
    // const itsForThisOrgan = await checkOrgan(spinalPilotModel, organModel.id?.get() || '');
    // if (itsForThisOrgan) spinalPilot.addToPilotList(spinalPilotModel);
    SpinalPilot_1.spinalPilot.addToPilotList(spinalPilotModel);
}
function loadPtrValue(ptrModel) {
    return new Promise((resolve) => {
        ptrModel.load((data) => resolve(data));
    });
}
function decodeBitStringValue(value, bitText = []) {
    if (!Array.isArray(bitText))
        bitText = [bitText];
    const result = [];
    const { value: valueArray, bitsUsed } = value;
    for (let i = 0; i < bitsUsed; i++) {
        const byteIndex = Math.floor(i / 8);
        const bitIndex = i % 8;
        const isActive = (valueArray[byteIndex] & (1 << bitIndex)) !== 0;
        const name = bitText[i] || `Bit ${i}`;
        result.push({ id: i, value: isActive, name });
    }
    return result;
}
//# sourceMappingURL=Functions.js.map