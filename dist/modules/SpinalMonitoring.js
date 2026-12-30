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
exports.spinalMonitoring = void 0;
const priority_queue_1 = require("@datastructures-js/priority-queue");
const SpinalCov_1 = require("./SpinalCov");
const spinal_connector_service_1 = require("spinal-connector-service");
const SpinalNetworkUtilities_1 = require("../utilities/SpinalNetworkUtilities");
const profileManager_1 = __importDefault(require("../utilities/profileManager"));
const BacnetUtilities_1 = require("../utilities/BacnetUtilities");
const DEVICE_UPDATE_CONCURRENCY = 4;
/** relectures d'un point commandé : tout de suite, puis tant que la valeur n'est pas celle demandée */
const REFRESH_AFTER_WRITE_MS = [0, 500, 1000, 1500];
class SpinalMonitoring {
    constructor() {
        this.queue = new spinal_connector_service_1.SpinalQueue();
        this.priorityQueue = new priority_queue_1.MinPriorityQueue();
        this.initIsProcessing = false;
        this._controlPointsInitialized = false;
        this.intervalTimesMap = new Map();
        this.binded = new Map();
        this.devices = {};
        this._itemToAddToMap = new spinal_connector_service_1.SpinalQueue();
        this._endpointsCreationQueue = new spinal_connector_service_1.SpinalQueue();
        /** automates dont les points sont encore en création : pas encore lus par la supervision */
        this._awaitingEndpoints = new Set();
        /** dernier démarrage de chaque automate : un démarrage plus ancien (arrêt puis relance) ne doit plus rien faire */
        this._startTokens = new Map();
        this._isProcessingEndpointCreation = false;
        this._profileReloads = new Map();
        this._runningIntervals = new Set(); // intervalles en cours de lecture : remis en file à la fin
        this._writeRefreshes = new Map(); // dernière commande de chaque point : elle seule est suivie
    }
    static getInstance() {
        if (!this.instance) {
            this.instance = new SpinalMonitoring();
            this.instance.init();
        }
        return this.instance;
    }
    // this function is used to add a spinal listener model to the monitoring Queue
    addToMonitoringList(spinalListenerModel) {
        return __awaiter(this, void 0, void 0, function* () {
            this.queue.addToQueue(spinalListenerModel);
        });
    }
    // initialize the monitoring system
    init() {
        // process the monitoring queue
        this.queue.on("start", () => this.startDeviceInitialisation());
        // process the item to add to map queue
        this._itemToAddToMap.on("start", () => __awaiter(this, void 0, void 0, function* () { return this._processToAddItemToMap(); }));
        // process the endpoints creation queue
        this._endpointsCreationQueue.on("start", () => __awaiter(this, void 0, void 0, function* () { return this.processToEndpointsCreation(); }));
        // profil modifié (changements déjà regroupés par ProfileManager) : mise à jour des automates supervisés
        profileManager_1.default.getInstance().on("changed", ({ profileId }) => {
            for (const device of Object.values(this.devices)) {
                if ((device === null || device === void 0 ? void 0 : device.ProfileId) === profileId)
                    void this.reloadDeviceProfile(device);
            }
        });
    }
    /**
     * Applique le profil courant à un automate supervisé, sans le redémarrer : ses intervalles sont
     * remplacés (les lectures en cours continuent) et seuls les points COV ajoutés ou retirés sont
     * abonnés ou désabonnés. Les appels pour un même automate sont exécutés l'un après l'autre.
     */
    reloadDeviceProfile(device) {
        const id = device === null || device === void 0 ? void 0 : device.Id;
        if (typeof id === "undefined")
            return Promise.resolve();
        const previous = this._profileReloads.get(id) || Promise.resolve();
        const next = previous
            .then(() => this._reloadDeviceProfile(device))
            .catch((error) => console.error(`[reloadDeviceProfile] [${device.Name}]`, error));
        this._profileReloads.set(id, next);
        void next.then(() => {
            if (this._profileReloads.get(id) === next)
                this._profileReloads.delete(id);
        });
        return next;
    }
    _reloadDeviceProfile(device) {
        return __awaiter(this, void 0, void 0, function* () {
            const id = device.Id;
            if (this.devices[id] !== device)
                return; // automate non supervisé : il lira son profil au démarrage
            const intervals = yield device.getProfileData();
            if (this.devices[id] !== device)
                return; // arrêté pendant la lecture du profil
            const { children, covItems, pollItems } = this._splitProfileData(intervals);
            this.removeFromMonitoringMaps(id);
            for (const { interval } of pollItems)
                this._addDeviceIntervalToMonitoringMap(device, Number(interval));
            const previousCov = [...(device.covData || [])];
            device.clearCovList();
            if (covItems.length)
                device.pushToCovList(covItems);
            const { added, removed } = SpinalCov_1.SpinalCov.getInstance().updateDeviceSubscriptions(device, previousCov, covItems);
            void this._addToEndpointCreationQueue(device, children); // déjà supervisé : pas besoin d'attendre la création
            const polled = pollItems.reduce((sum, el) => { var _a; return sum + (((_a = el.children) === null || _a === void 0 ? void 0 : _a.length) || 0); }, 0);
            console.log(`[reloadDeviceProfile] ${device.Name} - profile applied: ${polled} polled point(s) in ${pollItems.length} interval(s), ${covItems.length} COV (+${added.length} / -${removed.length})`);
        });
    }
    /**
     * Relit un point juste après sa commande, sans attendre le prochain passage de son intervalle.
     * Sans effet si l'automate n'est pas supervisé ou si le point n'est pas dans le graphe. Ne lève jamais d'erreur : la lecture périodique reste active.
     */
    refreshAfterWrite(request_1) {
        return __awaiter(this, arguments, void 0, function* (request, delays = REFRESH_AFTER_WRITE_MS) {
            const objectId = request === null || request === void 0 ? void 0 : request.objectId;
            if (!objectId || typeof request.deviceId === "undefined")
                return;
            const device = Object.values(this.devices).find((el) => { var _a; return ((_a = el === null || el === void 0 ? void 0 : el.device) === null || _a === void 0 ? void 0 : _a.deviceId) == request.deviceId; });
            if (!device)
                return;
            const key = `${request.deviceId}_${objectId.type}_${objectId.instance}`;
            const token = Symbol(key);
            this._writeRefreshes.set(key, token);
            // après une relâche, la valeur à venir est inconnue : toutes les relectures sont faites
            const target = request.release === true || request.value === null ? null : Number(request.value);
            try {
                for (const delay of delays) {
                    if (delay)
                        yield this.waitFct(delay);
                    if (this._writeRefreshes.get(key) !== token || this.devices[device.Id] !== device)
                        return;
                    const value = yield device.refreshObject(objectId.type, objectId.instance);
                    if (typeof value === "undefined")
                        return;
                    if (target !== null && Math.abs(Number(value) - target) < 1e-3)
                        return;
                }
            }
            catch (error) {
                console.error(`[refreshAfterWrite] [${device.Name}]`, error);
            }
            finally {
                if (this._writeRefreshes.get(key) === token)
                    this._writeRefreshes.delete(key);
            }
        });
    }
    /** nombre d'automates supervisés et d'intervalles de lecture (santé de l'organ) */
    stats() {
        return { devices: Object.values(this.devices).filter(Boolean).length, intervals: this.intervalTimesMap.size };
    }
    /** points du profil : tous, ceux en COV et les intervalles de lecture périodique */
    _splitProfileData(intervals) {
        var _a, _b;
        const children = intervals
            .map((interval) => interval.children)
            .flat()
            .filter((child) => typeof child !== "undefined" && child !== null);
        const covItems = [];
        const pollItems = [];
        for (const interval of intervals) {
            if (!((_a = interval.children) === null || _a === void 0 ? void 0 : _a.length))
                continue;
            const key = (_b = interval.interval) === null || _b === void 0 ? void 0 : _b.toString().toLowerCase();
            if (key === "cov" || key === "nan")
                covItems.push(...interval.children);
            else if (Number.isFinite(Number(interval.interval)))
                pollItems.push(interval);
        }
        return { children, covItems, pollItems };
    }
    /**
     * Création des points manquants, plusieurs automates à la fois (ENDPOINT_CREATION_CONCURRENCY, 3 par défaut) :
     * le service sérialise déjà les lectures lourdes d'un même automate, et un automate lent ne retarde plus les autres.
     */
    processToEndpointsCreation() {
        return __awaiter(this, void 0, void 0, function* () {
            if (this._isProcessingEndpointCreation)
                return;
            this._isProcessingEndpointCreation = true;
            const concurrency = Math.max(1, Number(process.env.ENDPOINT_CREATION_CONCURRENCY) || 3);
            const worker = () => __awaiter(this, void 0, void 0, function* () {
                var _a;
                while (!this._endpointsCreationQueue.isEmpty()) {
                    try {
                        const item = this._endpointsCreationQueue.dequeue();
                        if (!item)
                            continue;
                        try {
                            yield item.spinalDevice.checkAndCreateEndpointsIfNotExist(item.children);
                        }
                        finally {
                            (_a = item.done) === null || _a === void 0 ? void 0 : _a.call(item);
                        }
                    }
                    catch (error) {
                        console.error("[processToEndpointsCreation] ", error);
                    }
                }
            });
            try {
                yield Promise.all(Array.from({ length: concurrency }, () => worker()));
            }
            finally {
                this._isProcessingEndpointCreation = false;
            }
        });
    }
    _processToAddItemToMap() {
        while (!this._itemToAddToMap.isEmpty()) {
            const item = this._itemToAddToMap.dequeue();
            if (item && typeof item.id !== "undefined") {
                const device = this.devices[item.id];
                if (device)
                    this._addDeviceIntervalToMonitoringMap(device, item.interval);
            }
        }
    }
    startDeviceInitialisation() {
        return __awaiter(this, void 0, void 0, function* () {
            console.log("[startDeviceInitialisation] start device(s) initialization...");
            const devices = yield this._initListenerModels();
            console.log(`[startDeviceInitialisation] ${devices.length} devices found`);
            const devicesInitialized = yield this._initAllDevices(devices);
            if (this.initIsProcessing)
                return;
            // if monitoring is not already initialized
            this.initIsProcessing = true;
            for (const device of devicesInitialized) {
                this._addDeviceIntervalsToMonitoringMap(device); // add to monitoring map
            }
            // Avant : la supervision attendait la création des points de TOUS les automates ; un seul automate
            // lent ou hors ligne retardait tous les autres. Maintenant elle démarre tout de suite et chaque automate
            // est lu (et abonné en COV) dès que ses propres points sont prêts (voir _handleMonitoredDevice).
            this.startMonitoring();
            SpinalCov_1.SpinalCov.getInstance().startCovProcessing(); // start cov processing
            yield this._waitEndpointCreation();
            console.log(`[startDeviceInitialisation] All devices initialized`);
            this._controlPointsInitialized = true;
            for (const device of devicesInitialized)
                device.startDevicePingMonitoring();
        });
    }
    startMonitoring() {
        return __awaiter(this, void 0, void 0, function* () {
            console.log("[startMonitoring] start monitoring...");
            let p = true;
            while (p) {
                // if the priority queue is empty, wait for 500ms, it prevents the loop from being too CPU intensive
                if (this.priorityQueue.isEmpty()) {
                    yield this.waitFct(500);
                    continue;
                }
                //@ts-ignore
                const { priority, element } = this.priorityQueue.dequeue();
                const itsTimeToExecute = priority && priority <= Date.now();
                if (itsTimeToExecute) {
                    // Non bloquant : un intervalle lent (automates hors ligne, timeouts) ne retarde plus
                    // les autres intervalles. L'élément n'est remis en file qu'à la fin de launchUpdating,
                    // il ne peut donc pas y avoir deux exécutions simultanées du même intervalle.
                    this.triggerIntervalUpdate(element).catch((error) => {
                        console.error("[startMonitoring] interval update failed", error);
                        this._addToPriorityQueue(element.interval, Date.now() + element.interval);
                    });
                }
                else
                    yield this.requeueIfNotReady(element, priority);
            }
        });
    }
    requeueIfNotReady(element, priority) {
        return __awaiter(this, void 0, void 0, function* () {
            this._addToPriorityQueue(element.interval, priority);
            yield this.waitFct(500);
        });
    }
    triggerIntervalUpdate(element) {
        return __awaiter(this, void 0, void 0, function* () {
            let ids = this.intervalTimesMap.get(element.interval);
            if (ids) {
                ids = !Array.isArray(ids) ? [ids] : ids;
                this._runningIntervals.add(element.interval);
                try {
                    yield this.launchUpdating(ids, element.interval);
                }
                finally {
                    this._runningIntervals.delete(element.interval);
                }
            }
            // this.intervalTimesMap.delete(element.interval);
        });
    }
    _initListenerModels() {
        return __awaiter(this, void 0, void 0, function* () {
            const queueList = this.queue.toArray();
            this.queue.clear();
            const promises = [];
            for (const listenerModel of queueList) {
                promises.push(SpinalNetworkUtilities_1.SpinalNetworkUtilities.initSpinalListenerModel(listenerModel));
            }
            return Promise.all(promises);
        });
    }
    _initAllDevices(devices) {
        const promises = devices.map((device) => this._initDevice(device));
        return Promise.all(promises);
    }
    _initDevice(device) {
        const id = device.Id;
        return new Promise((resolve) => {
            if (typeof id === "undefined")
                return resolve(device);
            const deviceAlreadyBinded = this.binded.get(id);
            // Device already binded
            if (deviceAlreadyBinded)
                return resolve(device);
            const process = this._bindDeviceListener(device, resolve);
            this.binded.set(id, process);
        });
    }
    _bindDeviceListener(device, resolve) {
        const listenerModel = device.getListenerModel();
        return listenerModel.monitored.bind(() => __awaiter(this, void 0, void 0, function* () {
            const isMonitored = listenerModel.monitored.get();
            if (isMonitored) {
                yield this._handleMonitoredDevice(device, resolve);
                return;
            }
            yield this._handleStoppedDevice(device, resolve);
        }), true);
    }
    _handleMonitoredDevice(device, resolve) {
        return __awaiter(this, void 0, void 0, function* () {
            device.startCommunicationMetricsLogging();
            if (this._controlPointsInitialized)
                yield device.updateCommunicationControlEndpoints();
            const id = device.Id;
            this.devices[id] = device;
            // const alreadyInit = this.devices[String(id)];
            const deviceName = device.Name;
            console.log(`[_handleMonitoredDevice] ${deviceName} is monitored, it will be initialized`);
            // get All data monitor inside the profile
            const intervals = yield device.getProfileData();
            const { children, covItems, pollItems } = this._splitProfileData(intervals);
            // l'automate n'est lu qu'une fois ses points créés ; les autres automates n'attendent pas
            const startToken = Symbol(String(id));
            this._startTokens.set(id, startToken);
            this._awaitingEndpoints.add(id);
            const endpointsReady = this._addToEndpointCreationQueue(device, children); // add to endpoint creation queue
            this._addToIntervalQueue(id, pollItems); // add to interval queue
            void endpointsReady.then(() => __awaiter(this, void 0, void 0, function* () {
                if (this.devices[id] !== device || this._startTokens.get(id) !== startToken)
                    return; // arrêté ou relancé entre-temps
                this._awaitingEndpoints.delete(id);
                // COV après la création : la première notification (valeur initiale) trouve son point dans le graphe
                yield this._addToCovQueue(device, covItems);
                if (this._controlPointsInitialized)
                    device.startDevicePingMonitoring(); // relance après un arrêt (sans effet si le ping est désactivé)
                console.log(`[_handleMonitoredDevice] ${deviceName} endpoints ready, monitoring started`);
            }));
            resolve(device);
            return device;
        });
    }
    _handleStoppedDevice(device, resolve) {
        return __awaiter(this, void 0, void 0, function* () {
            device.stopCommunicationMetricsLogging();
            device.stopDevicePingMonitoring();
            if (this._controlPointsInitialized)
                yield device.updateCommunicationControlEndpoints();
            const id = device.Id;
            const alreadyInit = this.devices[id];
            const deviceName = device.Name;
            console.log(`[_handleStoppedDevice] ${deviceName} is stopped`);
            yield this.removeFromMonitoringMaps(id); // remove from monitoring maps
            this._awaitingEndpoints.delete(id);
            this._startTokens.delete(id);
            if (device === null || device === void 0 ? void 0 : device.covData)
                SpinalCov_1.SpinalCov.getInstance().addToStopCovQueue({ spinalDevice: device, children: device.covData });
            yield (device === null || device === void 0 ? void 0 : device.clearCovList());
            // Keep the device in the list even if not initialized
            if (alreadyInit) {
                delete this.devices[id];
                // this.devices[id as string | number] = device;
            }
            resolve(device);
        });
    }
    _addToCovQueue(spinalDevice, children) {
        return __awaiter(this, void 0, void 0, function* () {
            if (children.length === 0)
                return;
            const covData = spinalDevice.pushToCovList(children);
            SpinalCov_1.SpinalCov.getInstance().addToCovQueue({ spinalDevice, children: covData });
        });
    }
    _addToIntervalQueue(id, intervals) {
        for (const { interval } of intervals) {
            if (typeof interval !== "undefined" && interval !== null && !isNaN(Number(interval))) {
                this._itemToAddToMap.addToQueue({ id, interval });
            }
        }
    }
    /**
     *  Add an item to the monitoring map and priority queue
     * @param id
     * @param interval
     * @param func
     */
    _addDeviceIntervalsToMonitoringMap(spinalDevice) {
        const id = spinalDevice.Id;
        if (typeof id === "undefined")
            return;
        for (const interval of spinalDevice.getAllIntervals()) {
            const intervalAsNumber = Number(interval);
            this._addDeviceIntervalToMonitoringMap(spinalDevice, intervalAsNumber);
        }
    }
    _addDeviceIntervalToMonitoringMap(spinalDevice, interval) {
        const id = spinalDevice.Id;
        if (typeof id === "undefined" || !Number.isFinite(interval))
            return;
        const values = this.intervalTimesMap.get(interval) || [];
        if (!values.some((item) => item.id === id))
            values.push({ id });
        this.intervalTimesMap.set(interval, values);
        this._addToPriorityQueue(interval, Date.now() + interval);
    }
    _addToPriorityQueue(interval, priority) {
        // en cours de lecture : launchUpdating le remettra en file à la fin, pas de seconde lecture parallèle
        if (this._runningIntervals.has(interval))
            return;
        const priorities = this.priorityQueue.toArray().map((el) => el.element);
        // if the same id with the same interval already exist in the priority queue, do not add it again
        if (!priorities.some((el) => el.interval === interval))
            this.priorityQueue.enqueue({ interval, priority }, priority);
    }
    removeFromMonitoringMaps(deviceId) {
        // this.removeFromPriorityQueue(deviceId);
        const intervals = Array.from(this.intervalTimesMap.keys());
        for (const interval of intervals) {
            const value = this.intervalTimesMap.get(interval);
            if (!value)
                continue;
            const valueCopy = !Array.isArray(value) ? [value] : value;
            const valueFiltered = valueCopy.filter((el) => el.id !== deviceId);
            if (valueFiltered.length === 0)
                this.intervalTimesMap.delete(interval);
            else
                this.intervalTimesMap.set(interval, valueFiltered);
        }
    }
    launchUpdating(deviceToUpdate, interval) {
        return __awaiter(this, void 0, void 0, function* () {
            const successful = [];
            const failed = [];
            const skipped = [];
            let attempted = 0;
            let nextDeviceIndex = 0;
            const updateNextDevice = () => __awaiter(this, void 0, void 0, function* () {
                while (nextDeviceIndex < deviceToUpdate.length) {
                    const item = deviceToUpdate[nextDeviceIndex++];
                    const device = this.devices[item.id];
                    if (!device)
                        continue;
                    if (this._awaitingEndpoints.has(item.id)) {
                        skipped.push(item); // points encore en création : lu au prochain passage
                        continue;
                    }
                    attempted++;
                    try {
                        if (yield device.updateEndpoints(interval))
                            successful.push(item);
                        else
                            failed.push(item);
                    }
                    catch (error) {
                        console.error("[launchUpdating] ", error);
                        failed.push(item);
                    }
                }
            });
            const workerCount = Math.min(DEVICE_UPDATE_CONCURRENCY, deviceToUpdate.length);
            yield Promise.all(Array.from({ length: workerCount }, () => updateNextDevice()));
            if (attempted > 0 && failed.length === attempted) {
                try {
                    yield BacnetUtilities_1.BacnetUtilities.resetClient();
                }
                catch (error) {
                    console.error("[launchUpdating] Failed to reset BACnet client after all monitored devices failed", error);
                }
            }
            // La liste de l'intervalle a pu changer pendant la lecture (automate ajouté, retiré ou redémarré) :
            // on la réordonne (réussis d'abord, échecs ensuite) sans jamais réintroduire un automate retiré
            // ni perdre un automate ajouté entre-temps.
            const current = this.intervalTimesMap.get(interval);
            if (!current) {
                this._runningIntervals.delete(interval);
                return; // plus aucun automate sur cet intervalle : il sera remis en file à son prochain ajout
            }
            const currentList = Array.isArray(current) ? current : [current];
            const stillMonitored = new Set(currentList.map((el) => el.id));
            const ordered = [...successful, ...skipped, ...failed].filter((el) => stillMonitored.has(el.id));
            const kept = new Set(ordered.map((el) => el.id));
            for (const el of currentList)
                if (!kept.has(el.id))
                    ordered.push(el); // ajoutés pendant la lecture
            this.intervalTimesMap.set(interval, ordered);
            this._runningIntervals.delete(interval);
            const new_priority = Date.now() + interval;
            this._addToPriorityQueue(interval, new_priority);
        });
    }
    /** Met en file la création des points d'un automate ; la promesse est résolue une fois traitée (réussie ou non). */
    _addToEndpointCreationQueue(spinalDevice, children) {
        return new Promise((resolve) => {
            try {
                // Traiter la creation des endpoinrs dans une Queue,
                // pour eviter l'envoie de plusieurs requête bacnet
                this._endpointsCreationQueue.addToQueue({ spinalDevice, children, done: resolve });
            }
            catch (error) {
                console.error("[_addToEndpointCreationQueue] ", error);
                resolve();
            }
        });
    }
    waitFct(nb) {
        return new Promise((resolve) => {
            setTimeout(() => resolve(), nb >= 0 ? nb : 0);
        });
    }
    _waitEndpointCreation() {
        return new Promise((resolve) => {
            const wait = () => {
                setTimeout(() => {
                    if (this._endpointsCreationQueue.isEmpty() && !this._isProcessingEndpointCreation)
                        resolve(undefined);
                    else
                        wait();
                }, 400);
            };
            wait();
        });
    }
}
const spinalMonitoring = SpinalMonitoring.getInstance();
exports.spinalMonitoring = spinalMonitoring;
// spinalMonitoring.init();
exports.default = spinalMonitoring;
//# sourceMappingURL=SpinalMonitoring.js.map