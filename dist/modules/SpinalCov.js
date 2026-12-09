"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.SpinalCov = void 0;
const spinal_connector_service_1 = require("spinal-connector-service");
const BacnetUtilities_1 = __importDefault(require("../utilities/BacnetUtilities"));
const GlobalVariables_1 = require("../utilities/GlobalVariables");
const SpinalNetworkUtilities_1 = require("../utilities/SpinalNetworkUtilities");
const events_1 = __importDefault(require("events"));
const indicatorConfiguration_1 = require("../indicators/indicatorConfiguration");
class SpinalCov extends events_1.default {
    static _instance;
    itemToWatchQueue = new spinal_connector_service_1.SpinalQueue(10000); // 5s delay before start item treatment, no auto start
    itemsToStopQueue = new spinal_connector_service_1.SpinalQueue();
    // private forkedProcess: ChildProcess | null = null; // process handling COV subscriptions
    _lastCovNotification = null;
    itemMonitored = new Map();
    _subscriptionOwnerByKey = new Map();
    constructor() {
        super();
        this._listenEvents(); // start listening to messages from cov process
        this.itemToWatchQueue.on("start", () => {
            const list = this.itemToWatchQueue.toArray();
            this.itemToWatchQueue.clear(); // clear queue to avoid duplicate processing
            this.processToDataTreatment(list, GlobalVariables_1.COV_EVENTS_NAMES.subscribe);
        });
        this.itemsToStopQueue.on("start", () => {
            const list = this.itemsToStopQueue.toArray();
            this.itemsToStopQueue.clear(); // clear queue to avoid duplicate processing
            this.processToDataTreatment(list, GlobalVariables_1.COV_EVENTS_NAMES.unsubscribe);
        });
    }
    static getInstance() {
        if (!this._instance)
            this._instance = new SpinalCov();
        return this._instance;
    }
    updateLastCovNotificationTime() {
        this._lastCovNotification = Date.now();
    }
    startCovProcessing() {
        const itemsToWatch = this.itemToWatchQueue.toArray();
        if (itemsToWatch.length > 0) {
            console.log("[startCovProcessing] start cov proccessing with", this.itemToWatchQueue.toArray().length, "items to monitor");
            this.itemToWatchQueue.start();
        }
    }
    stopAllCovSubscriptions() {
        const allItems = Array.from(this.itemMonitored.values());
        this.addToStopCovQueue(allItems);
        return allItems;
    }
    restartAllCovSubscriptions() {
        console.log("[restartAllCovSubscriptions] [COV] - Restarting all COV subscriptions after client reset");
        const allItems = Array.from(this.itemMonitored.values());
        this.addToCovQueue(allItems);
        setTimeout(() => {
            this.startCovProcessing();
        }, 4000);
    }
    async addToCovQueue(data) {
        if (!Array.isArray(data))
            data = [data];
        for (const obj of data) {
            this.itemToWatchQueue.addToQueue(obj);
        }
    }
    addToStopCovQueue(data) {
        if (!Array.isArray(data))
            data = [data];
        for (const obj of data) {
            this.itemsToStopQueue.addToQueue(obj);
        }
    }
    async processToDataTreatment(list, eventName) {
        const formatted = [];
        const devicesToRefresh = new Set();
        for (const { spinalDevice, children } of list) {
            const ip = spinalDevice?.device?.address;
            if (!ip)
                continue; // skip if no ip
            if (eventName === GlobalVariables_1.COV_EVENTS_NAMES.subscribe)
                this.itemMonitored.set(ip, { spinalDevice, children }); // Store the device
            else if (eventName === GlobalVariables_1.COV_EVENTS_NAMES.unsubscribe && this.itemMonitored.has(ip)) {
                console.log(`[processToDataTreatment] [COV] - Unsubscribing from device ${ip}`);
                this.itemMonitored.delete(ip); // Remove the device
            }
            for (const child of children) {
                const key = this._getSubscriptionKey(ip, child);
                if ((0, indicatorConfiguration_1.areIndicatorsEnabled)()) {
                    this._subscriptionOwnerByKey.set(key, spinalDevice);
                    spinalDevice.indicators.trackCovSubscription(key);
                }
            }
            if ((0, indicatorConfiguration_1.areIndicatorsEnabled)())
                devicesToRefresh.add(spinalDevice);
            formatted.push(...this.formatChildren(ip, children));
        }
        for (const spinalDevice of devicesToRefresh)
            spinalDevice.scheduleCommunicationControlEndpointUpdate();
        BacnetUtilities_1.default.sendCovRequest({ eventName, data: formatted });
        // sendEvent({ eventName, data: formatted });
    }
    _checkCovStatus() {
        setInterval(() => {
            if (this.itemMonitored.size === 0)
                return; // no subscription, skip check
            const sinceNow = this._lastCovNotification ? Date.now() - this._lastCovNotification : -1;
            const alertTime = 60 * 1000; // 1 minute without COV notification;
            const tooLong = sinceNow > alertTime; // more than 1 minute
            if (tooLong) {
                console.log(`[setIntervalCallback] [COV] - No COV notification received for more than ${alertTime / 1000}s , restarting all subscriptions`);
                this.restartAllCovSubscriptions();
            }
        }, 60 * 1000);
    }
    formatChildren(ip, children) {
        return children.map((child) => ({ ip, object: { instance: child.instance, type: child.type } }));
    }
    /*
    private createForkedProcess(): ChildProcess {

        const path = require.resolve("./cov");
        const forked = fork(path);

        forked.on("message", async (result: { key: string, eventName: string, error?: Error, data: any }) => {
            switch (result.eventName) {
                case COV_EVENTS_NAMES.subscribed:
                    console.log("[COV] - Subscribed to", result.key);
                    break;
                case COV_EVENTS_NAMES.error:
                    BacnetUtilities.incrementState("failed");
                    console.error(`[COV] - Failed  due to", "${result.error?.message}"`);
                    // forked.kill();
                    break;
                case COV_EVENTS_NAMES.changed:
                    this.updateLastCovNotificationTime();
                    await this._updateDeviceValue(result.data.address, result.data.request);
                    break;

            }

        });

        forked.on("error", (err: Error) => { });

        forked.on("exit", (code: number) => { });

        return forked;
    }
    */
    async _updateDeviceValue(address, request) {
        const monitoredData = this.itemMonitored.get(address);
        if (!monitoredData)
            return;
        const currentValue = request.values.find((v) => v.property?.id === GlobalVariables_1.PropertyIds.PROP_PRESENT_VALUE);
        if (!currentValue)
            return;
        const value = BacnetUtilities_1.default._getObjValue(currentValue.value); // extract value
        const object = request.monitoredObjectId;
        const { spinalDevice } = monitoredData;
        if ((0, indicatorConfiguration_1.areIndicatorsEnabled)())
            spinalDevice.indicators.recordSuccessfulExchange();
        spinalDevice.scheduleCommunicationControlEndpointUpdate();
        const children = [{ id: object.instance, currentValue: value, type: object.type }]; // format children to update
        console.log(`[_updateDeviceValue] [COV] - Updating item (${JSON.stringify(object)}) from device ${address} with value ${value}`);
        const node = spinalDevice.getBmsDeviceNode();
        if (node)
            return SpinalNetworkUtilities_1.SpinalNetworkUtilities.updateEndpointInGraph(spinalDevice, children);
    }
    _listenEvents() {
        this.on(GlobalVariables_1.COV_EVENTS_NAMES.subscribed, async (data) => {
            this._recordCovSubscriptionEvent(data, GlobalVariables_1.COV_EVENTS_NAMES.subscribed);
            console.log("[onCallback] [COV] - Subscribed to", data?.key);
        });
        this.on(GlobalVariables_1.COV_EVENTS_NAMES.error, async (data) => {
            this._recordCovSubscriptionEvent(data, GlobalVariables_1.COV_EVENTS_NAMES.error);
            console.error(`[onCallback] [COV] - Failed to subscribe to ${data?.key} due to", "${data?.error?.message}"`);
        });
        this.on(GlobalVariables_1.COV_EVENTS_NAMES.renewalStart, async (data) => {
            this._recordCovSubscriptionEvent(data, GlobalVariables_1.COV_EVENTS_NAMES.renewalStart);
        });
        this.on(GlobalVariables_1.COV_EVENTS_NAMES.unsubscribed, async (data) => {
            this._recordCovSubscriptionEvent(data, GlobalVariables_1.COV_EVENTS_NAMES.unsubscribed);
        });
        this.on(GlobalVariables_1.COV_EVENTS_NAMES.changed, async ({ data }) => {
            // console.log("[COV] - Change event received from", data?.address);
            // SpinalCov.getInstance().updateLastCovNotificationTime();
            await SpinalCov.getInstance()._updateDeviceValue(data.address, data.request);
        });
    }
    _getSubscriptionKey(ip, object) {
        return `${ip}_${object.type}_${object.instance}`;
    }
    _recordCovSubscriptionEvent(data, eventName) {
        const key = data?.key;
        if (!key)
            return;
        if (!(0, indicatorConfiguration_1.areIndicatorsEnabled)()) {
            if (eventName === GlobalVariables_1.COV_EVENTS_NAMES.unsubscribed)
                this._subscriptionOwnerByKey.delete(key);
            return;
        }
        const spinalDevice = this._subscriptionOwnerByKey.get(key);
        if (!spinalDevice)
            return;
        const operation = data.operation || (eventName === GlobalVariables_1.COV_EVENTS_NAMES.unsubscribed ? "unsubscribe" : eventName === GlobalVariables_1.COV_EVENTS_NAMES.renewalStart ? "renewal" : "subscribe");
        if (eventName === GlobalVariables_1.COV_EVENTS_NAMES.renewalStart) {
            spinalDevice.indicators.startCovRenewal(key);
        }
        else if (eventName === GlobalVariables_1.COV_EVENTS_NAMES.subscribed) {
            spinalDevice.indicators.recordCovSubscriptionSuccess(key, operation);
        }
        else if (eventName === GlobalVariables_1.COV_EVENTS_NAMES.error) {
            spinalDevice.indicators.recordCovSubscriptionFailure(key, operation);
        }
        else if (eventName === GlobalVariables_1.COV_EVENTS_NAMES.unsubscribed) {
            spinalDevice.indicators.recordCovUnsubscribed(key);
            this._subscriptionOwnerByKey.delete(key);
        }
        spinalDevice.scheduleCommunicationControlEndpointUpdate();
    }
}
exports.SpinalCov = SpinalCov;
//# sourceMappingURL=SpinalCov.js.map