"use strict";
/*
 * Copyright 2026 SpinalCom - www.spinalcom.com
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
exports.OBJECT_READ_FEATURES = exports.objectReadQueue = exports.ObjectReadQueue = void 0;
exports.readLockKey = readLockKey;
exports.readModeOf = readModeOf;
exports.deviceHasEndpoints = deviceHasEndpoints;
exports.readDatabaseRevision = readDatabaseRevision;
exports.updateAutoProfile = updateAutoProfile;
exports.updateStateLabels = updateStateLabels;
exports.processObjectReadJob = processObjectReadJob;
const spinal_model_bacnet_1 = require("spinal-model-bacnet");
const spinal_model_bmsnetwork_1 = require("spinal-model-bmsnetwork");
const BacnetUtilities_1 = require("../utilities/BacnetUtilities");
const missingPoints_1 = require("../utilities/missingPoints");
const SpinalDevice_1 = require("./SpinalDevice");
const SpinalAutoProfile_1 = require("./SpinalAutoProfile");
const Functions_1 = require("../utilities/Functions");
const SpinalNetworkUtilities_1 = require("../utilities/SpinalNetworkUtilities");
const pointStatus_1 = require("../utilities/pointStatus");
const DATABASE_REVISION = 155;
const DEVICE_OBJECT_TYPE = 8;
const RETRY_TIMEOUT_MS = 30 * 60 * 1000;
/** Clé de sérialisation : un automate IP, ou le routeur pour les automates MS/TP (SADR renseigné). */
function readLockKey(device) {
    const sadr = device === null || device === void 0 ? void 0 : device.SADR;
    const hasSadr = sadr && typeof sadr === "object" && Object.keys(sadr).length > 0;
    return hasSadr ? `router:${device.address}` : `device:${device.address}|${device.deviceId}`;
}
class ObjectReadQueue {
    constructor(runner, options = {}) {
        var _a, _b;
        this.runner = runner;
        this.options = options;
        this.waiting = [];
        this.running = new Set();
        this.locks = new Set();
        this.heartbeatTimer = null;
        this.concurrency = Math.max(1, (_a = options.concurrency) !== null && _a !== void 0 ? _a : 4);
        this.maxAttempts = Math.max(1, (_b = options.maxAttempts) !== null && _b !== void 0 ? _b : 2);
    }
    add(job) {
        const entry = Object.assign(Object.assign({}, job), { attempt: 1 });
        (0, SpinalDevice_1.reportValueModelProgress)(entry.model, "queued", null);
        this.touch(entry);
        this.waiting.push(entry);
        this.ensureHeartbeat();
        this.pump();
    }
    stats() {
        return { waiting: this.waiting.length, running: this.running.size, locks: Array.from(this.locks) };
    }
    /** Promesse résolue quand la file est vide (tests). */
    idle() {
        return new Promise((resolve) => {
            const check = () => (this.waiting.length === 0 && this.running.size === 0 ? resolve() : setTimeout(check, 20));
            check();
        });
    }
    pump() {
        for (let i = 0; i < this.waiting.length && this.running.size < this.concurrency;) {
            const job = this.waiting[i];
            const key = readLockKey(job.device);
            if (this.locks.has(key)) {
                i++;
                continue;
            }
            this.waiting.splice(i, 1);
            void this.run(job, key);
        }
    }
    run(job, key) {
        return __awaiter(this, void 0, void 0, function* () {
            var _a, _b;
            this.running.add(job);
            this.locks.add(key);
            const final = job.attempt >= this.maxAttempts;
            let outcome = "failed";
            try {
                outcome = yield this.runner(job, { retry: job.attempt > 1, final });
            }
            catch (error) {
                console.error(`[ObjectReadQueue] [${(_a = job.device) === null || _a === void 0 ? void 0 : _a.name}] unexpected error`, error);
            }
            this.running.delete(job);
            this.locks.delete(key);
            if (outcome === "failed") {
                if (!final) {
                    // nouvelle tentative en fin de file : les autres automates passent d'abord
                    job.attempt++;
                    console.log(`[ObjectReadQueue] [${(_b = job.device) === null || _b === void 0 ? void 0 : _b.name}] read failed, retry ${job.attempt}/${this.maxAttempts} queued`);
                    job.model.changeState(spinal_model_bacnet_1.BACNET_VALUES_STATE.wait);
                    (0, SpinalDevice_1.reportValueModelProgress)(job.model, "retry", null);
                    this.touch(job);
                    this.waiting.push(job);
                }
                else if (job.model.state.get() !== spinal_model_bacnet_1.BACNET_VALUES_STATE.error) {
                    job.model.changeState(spinal_model_bacnet_1.BACNET_VALUES_STATE.error);
                }
            }
            this.pump();
            if (this.waiting.length === 0 && this.running.size === 0)
                this.stopHeartbeat();
        });
    }
    touch(job) {
        try {
            (0, SpinalDevice_1.setModelAttr)(job.model, "heartbeat", Date.now());
        }
        catch (error) {
            /* modèle retiré du graphe entre-temps */
        }
    }
    ensureHeartbeat() {
        var _a, _b, _c;
        if (this.heartbeatTimer)
            return;
        this.heartbeatTimer = setInterval(() => {
            for (const job of [...this.waiting, ...this.running])
                this.touch(job);
        }, (_a = this.options.heartbeatMs) !== null && _a !== void 0 ? _a : 30 * 1000);
        (_c = (_b = this.heartbeatTimer).unref) === null || _c === void 0 ? void 0 : _c.call(_b);
    }
    stopHeartbeat() {
        if (this.heartbeatTimer)
            clearInterval(this.heartbeatTimer);
        this.heartbeatTimer = null;
    }
}
exports.ObjectReadQueue = ObjectReadQueue;
/////////////////////////////////////////////////////////////////
//                  traitement d'une demande                   //
/////////////////////////////////////////////////////////////////
function readModeOf(model) {
    var _a, _b;
    const mode = (_b = (_a = model.mode) === null || _a === void 0 ? void 0 : _a.get) === null || _b === void 0 ? void 0 : _b.call(_a);
    return mode === "missing" || mode === "changed" ? mode : "force";
}
/** L'automate a-t-il au moins un point (endpoint) dans le graphe ? */
function deviceHasEndpoints(node) {
    return __awaiter(this, void 0, void 0, function* () {
        const groups = yield node.getChildren([spinal_model_bmsnetwork_1.SpinalBmsEndpointGroup.relationName]);
        for (const group of groups) {
            const endpoints = yield group.getChildren([spinal_model_bmsnetwork_1.SpinalBmsEndpoint.relationName]);
            if (endpoints.length > 0)
                return true;
        }
        const direct = yield node.getChildren([spinal_model_bmsnetwork_1.SpinalBmsEndpoint.relationName]);
        return direct.length > 0;
    });
}
/** Database_Revision de l'automate, ou null si la propriété est illisible / non supportée. */
function readDatabaseRevision(device) {
    return __awaiter(this, void 0, void 0, function* () {
        try {
            const objectId = { type: DEVICE_OBJECT_TYPE, instance: device.deviceId };
            const formatted = yield BacnetUtilities_1.BacnetUtilities._getPropertyValue(device.address, device.SADR, objectId, DATABASE_REVISION);
            const name = BacnetUtilities_1.BacnetUtilities._getPropertyNameByCode(DATABASE_REVISION) || "database_revision";
            const value = Number(formatted === null || formatted === void 0 ? void 0 : formatted[name]);
            return Number.isFinite(value) ? value : null;
        }
        catch (error) {
            return null;
        }
    });
}
function storedRevision(node) {
    var _a, _b;
    const value = (_b = (_a = node.info.databaseRevision) === null || _a === void 0 ? void 0 : _a.get) === null || _b === void 0 ? void 0 : _b.call(_a);
    return typeof value === "number" ? value : null;
}
function hasMissingPoints(node) {
    var _a, _b;
    return !!(0, missingPoints_1.parseMissingPoints)((_b = (_a = node.info[missingPoints_1.MISSING_POINTS_ATTR]) === null || _a === void 0 ? void 0 : _a.get) === null || _b === void 0 ? void 0 : _b.call(_a));
}
/**
 * Profil automatique : créé et lié s'il n'y en a pas, mis à jour sinon (voir SpinalAutoProfile).
 * Ne fait jamais échouer la lecture.
 */
function updateAutoProfile(job) {
    return __awaiter(this, void 0, void 0, function* () {
        var _a, _b;
        if (!(0, SpinalAutoProfile_1.autoProfileEnabled)())
            return;
        const { node, context, model } = job;
        try {
            const graph = yield (0, Functions_1.loadPtrValue)(model.graph);
            if (!graph)
                return;
            const result = yield (0, SpinalAutoProfile_1.syncDeviceProfile)(graph, node, (profile) => __awaiter(this, void 0, void 0, function* () { return (0, SpinalAutoProfile_1.linkProfileToDevice)(context, node, profile, yield (0, SpinalAutoProfile_1.getProfileContext)(graph)); }));
            if (result.action === "created" || result.action === "updated") {
                console.log(`[auto profile] [${(_a = job.device) === null || _a === void 0 ? void 0 : _a.name}] profil ${result.action === "created" ? "créé" : "mis à jour"} : +${result.added} objet(s), ${result.renamed} renommé(s), ${result.moved} intervalle(s) modifié(s)`);
            }
            if (result.profile)
                (0, SpinalDevice_1.setModelAttr)(model, "profileAction", result.action);
        }
        catch (error) {
            console.error(`[auto profile] [${(_b = job.device) === null || _b === void 0 ? void 0 : _b.name}] mise à jour du profil impossible`, error);
        }
    });
}
/** Libellés des états (Marche / Arrêt, Auto / Manuel…) lus après les objets. Ne fait jamais échouer la lecture. */
function updateStateLabels(_a) {
    return __awaiter(this, arguments, void 0, function* ({ device, node }) {
        if (!BacnetUtilities_1.BacnetUtilities.getServiceInfo().capabilities.includes(pointStatus_1.POINT_STATUS_CAPABILITY))
            return;
        try {
            const endpoints = yield SpinalNetworkUtilities_1.SpinalNetworkUtilities._getAllEndpointsInGraph(node);
            yield (0, pointStatus_1.saveStateLabels)(device, endpoints, (d, objects, texts) => BacnetUtilities_1.BacnetUtilities.getPointStatus(d, objects, texts), SpinalDevice_1.setModelAttr);
        }
        catch (error) {
            console.error(`[state labels] [${device === null || device === void 0 ? void 0 : device.name}] libellés non lus : ${(error === null || error === void 0 ? void 0 : error.message) || error}`);
        }
    });
}
function skip(job, reason) {
    return __awaiter(this, void 0, void 0, function* () {
        const { model } = job;
        yield updateAutoProfile(job); // automate déjà lu mais peut-être encore sans profil
        (0, SpinalDevice_1.setModelAttr)(model, "skipReason", reason);
        (0, SpinalDevice_1.reportValueModelProgress)(model, "skipped", 100);
        model.changeState(spinal_model_bacnet_1.BACNET_VALUES_STATE.success);
        return "skipped";
    });
}
/**
 * Traite une demande : décide s'il faut lire (mode), lit, puis mémorise Database_Revision et la date
 * de lecture sur le nœud de l'automate (`info.databaseRevision`, `info.objectsReadAt`).
 */
function processObjectReadJob(job_1, _a) {
    return __awaiter(this, arguments, void 0, function* (job, { retry, final }) {
        const { device, node, context, model } = job;
        const mode = readModeOf(model);
        let revision;
        if (!retry && mode !== "force" && (yield deviceHasEndpoints(node))) {
            if (mode === "missing")
                return skip(job, "hasPoints");
            (0, SpinalDevice_1.reportValueModelProgress)(model, "revision", null);
            revision = yield readDatabaseRevision(device);
            const previous = storedRevision(node);
            if (revision === null)
                return skip(job, "noRevision"); // révision non supportée : « forcer » pour relire
            // des variables manquent encore : l'automate est relu même s'il n'a pas changé
            if (previous !== null && previous === revision && !hasMissingPoints(node))
                return skip(job, "unchanged");
        }
        const spinalDevice = new SpinalDevice_1.SpinalDevice(device);
        const ok = yield spinalDevice.createDeviceItemList(context, node, model, {
            useFragment: retry,
            timeoutMs: retry ? RETRY_TIMEOUT_MS : undefined,
            markErrorOnFailure: final,
            beforeSuccess: () => __awaiter(this, void 0, void 0, function* () {
                yield updateStateLabels(job);
                yield updateAutoProfile(job);
            }),
        });
        if (!ok)
            return "failed";
        try {
            if (revision === undefined)
                revision = yield readDatabaseRevision(device);
            if (revision !== null)
                (0, SpinalDevice_1.setModelAttr)(node.info, "databaseRevision", revision);
            (0, SpinalDevice_1.setModelAttr)(node.info, "objectsReadAt", Date.now());
        }
        catch (error) {
            /* la mémorisation n'est qu'une optimisation pour les lectures suivantes */
        }
        return "success";
    });
}
const envConcurrency = Number.parseInt(process.env.BACNET_OBJECT_READ_CONCURRENCY || "", 10);
exports.objectReadQueue = new ObjectReadQueue(processObjectReadJob, {
    concurrency: Number.isInteger(envConcurrency) && envConcurrency > 0 ? envConcurrency : 4,
    maxAttempts: 2,
});
/** Fonctionnalités annoncées dans le modèle de l'organ, lues par l'assistant du Studio. */
exports.OBJECT_READ_FEATURES = ["objectReadQueue", "readModes", "heartbeat", "autoProfile", "deviceIndicators"];
//# sourceMappingURL=SpinalObjectReader.js.map