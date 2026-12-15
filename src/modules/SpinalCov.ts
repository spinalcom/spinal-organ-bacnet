import { ICovData, ICovSubscribeReq, IObjectId } from "../Interfaces";
import { SpinalQueue } from "spinal-connector-service";
import BacnetUtilities from "../utilities/BacnetUtilities";
import { COV_EVENTS_NAMES, PropertyIds } from "../utilities/GlobalVariables";
import { SpinalNetworkUtilities } from "../utilities/SpinalNetworkUtilities";
import EventEmitter from "events";
import type { CovSubscriptionOperation } from "../Interfaces/IDeviceCommunicationIndicators";
import { areIndicatorsEnabled } from "../indicators/indicatorConfiguration";

export type EventPayload = {
	error?: { message: string };
	key?: string;
	data?: any;
	eventName: string;
	operation?: "subscribe" | "renewal" | "unsubscribe";
	_clientId?: string;
	timestamp?: number;
};

class SpinalCov extends EventEmitter {
	private static _instance: SpinalCov;

	private itemToWatchQueue: SpinalQueue<ICovData> = new SpinalQueue(10000); // 5s delay before start item treatment, no auto start
	private itemsToStopQueue: SpinalQueue<ICovData> = new SpinalQueue();

	// private forkedProcess: ChildProcess | null = null; // process handling COV subscriptions
	private _lastCovNotification: number | null = null;
	private itemMonitored: Map<string, ICovData> = new Map();
	private _subscriptionOwnerByKey: Map<string, ICovData["spinalDevice"]> = new Map();

	private constructor() {
		super();

		this._listenEvents(); // start listening to messages from cov process

		this.itemToWatchQueue.on("start", () => {
			const list = this.itemToWatchQueue.toArray();
			this.itemToWatchQueue.clear(); // clear queue to avoid duplicate processing
			this.processToDataTreatment(list, COV_EVENTS_NAMES.subscribe);
		});

		this.itemsToStopQueue.on("start", () => {
			const list = this.itemsToStopQueue.toArray();
			this.itemsToStopQueue.clear(); // clear queue to avoid duplicate processing
			this.processToDataTreatment(list, COV_EVENTS_NAMES.unsubscribe);
		});
	}

	static getInstance(): SpinalCov {
		if (!this._instance) this._instance = new SpinalCov();
		return this._instance;
	}

	public updateLastCovNotificationTime() {
		this._lastCovNotification = Date.now();
	}

	public startCovProcessing() {
		const itemsToWatch = this.itemToWatchQueue.toArray();
		if (itemsToWatch.length > 0) {
			console.log("[startCovProcessing] start cov proccessing with", this.itemToWatchQueue.toArray().length, "items to monitor");
			this.itemToWatchQueue.start();
		}
	}

	public stopAllCovSubscriptions() {
		const allItems = Array.from(this.itemMonitored.values());
		this.addToStopCovQueue(allItems as ICovData[]);
		return allItems;
	}

	public restartAllCovSubscriptions() {
		console.log("[restartAllCovSubscriptions] [COV] - Restarting all COV subscriptions after client reset");
		const allItems = Array.from(this.itemMonitored.values());
		this.addToCovQueue(allItems as ICovData[]);

		setTimeout(() => {
			this.startCovProcessing();
		}, 4000);
	}

	public async addToCovQueue(data: ICovData | ICovData[]): Promise<void> {
		if (!Array.isArray(data)) data = [data];

		for (const obj of data) {
			this.itemToWatchQueue.addToQueue(obj);
		}
	}

	public addToStopCovQueue(data: ICovData | ICovData[]) {
		if (!Array.isArray(data)) data = [data];
		for (const obj of data) {
			this.itemsToStopQueue.addToQueue(obj);
		}
	}

	public async processToDataTreatment(list: ICovData[], eventName: (typeof COV_EVENTS_NAMES)[keyof typeof COV_EVENTS_NAMES]) {
		const formatted: ICovSubscribeReq[] = [];
		const devicesToRefresh = new Set<ICovData["spinalDevice"]>();

		for (const { spinalDevice, children } of list) {
			const ip = spinalDevice?.device?.address;
			if (!ip) continue; // skip if no ip

			// Clé IP + deviceId : plusieurs automates MS/TP derrière un même routeur partagent la même IP ;
			// une clé IP seule faisait écraser l'automate précédent (ses COV n'étaient plus appliquées).
			const monitoredKey = this._getMonitoredKey(ip, spinalDevice?.device?.deviceId);
			if (eventName === COV_EVENTS_NAMES.subscribe) this.itemMonitored.set(monitoredKey, { spinalDevice, children }); // Store the device
			else if (eventName === COV_EVENTS_NAMES.unsubscribe && this.itemMonitored.has(monitoredKey)) {
				console.log(`[processToDataTreatment] [COV] - Unsubscribing from device ${monitoredKey}`);
				this.itemMonitored.delete(monitoredKey); // Remove the device
			}

			for (const child of children) {
				const key = this._getSubscriptionKey(ip, child);
				if (areIndicatorsEnabled()) {
					this._subscriptionOwnerByKey.set(key, spinalDevice);
					spinalDevice.indicators.trackCovSubscription(key);
				}
			}
			if (areIndicatorsEnabled()) devicesToRefresh.add(spinalDevice);

			formatted.push(...this.formatChildren(ip, children));
		}

		for (const spinalDevice of devicesToRefresh) spinalDevice.scheduleCommunicationControlEndpointUpdate();
		BacnetUtilities.sendCovRequest({ eventName, data: formatted });
		// sendEvent({ eventName, data: formatted });
	}

	private _checkCovStatus() {
		setInterval(() => {
			if (this.itemMonitored.size === 0) return; // no subscription, skip check

			const sinceNow = this._lastCovNotification ? Date.now() - this._lastCovNotification : -1;
			const alertTime = 60 * 1000; // 1 minute without COV notification;

			const tooLong = sinceNow > alertTime; // more than 1 minute

			if (tooLong) {
				console.log(`[setIntervalCallback] [COV] - No COV notification received for more than ${alertTime / 1000}s , restarting all subscriptions`);
				this.restartAllCovSubscriptions();
			}
		}, 60 * 1000);
	}

	private formatChildren(ip: string, children: ICovData["children"]): ICovSubscribeReq[] {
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
	private _getMonitoredKey(ip: string, deviceId: unknown): string {
		return `${ip}|${deviceId ?? ""}`;
	}

	public async _updateDeviceValue(address: string, request: any) {
		const deviceId = request?.initiatingDeviceId?.instance;
		let monitoredData = this.itemMonitored.get(this._getMonitoredKey(address, deviceId));
		if (!monitoredData) {
			// automate sans deviceId connu : repli sur l'IP si elle est unique
			const candidates = Array.from(this.itemMonitored.entries()).filter(([key]) => key.startsWith(`${address}|`));
			if (candidates.length === 1) monitoredData = candidates[0][1];
		}
		if (!monitoredData) return;

		const currentValue = request.values.find((v: any) => v.property?.id === PropertyIds.PROP_PRESENT_VALUE);
		if (!currentValue) return;

		const value = BacnetUtilities._getObjValue(currentValue.value); // extract value

		const object = request.monitoredObjectId;
		const { spinalDevice } = monitoredData;
		if (areIndicatorsEnabled()) spinalDevice.indicators.recordSuccessfulExchange();
		spinalDevice.scheduleCommunicationControlEndpointUpdate();

		const children = [{ id: object.instance, currentValue: value, type: object.type }]; // format children to update

		console.log(`[_updateDeviceValue] [COV] - Updating item (${JSON.stringify(object)}) from device ${address} with value ${value}`);

		const node = spinalDevice.getBmsDeviceNode();

		if (node) return SpinalNetworkUtilities.updateEndpointInGraph(spinalDevice, children);
	}

	private _listenEvents() {
		this.on(COV_EVENTS_NAMES.subscribed, async (data: any) => {
			this._recordCovSubscriptionEvent(data, COV_EVENTS_NAMES.subscribed);
			console.log("[onCallback] [COV] - Subscribed to", data?.key);
		});

		this.on(COV_EVENTS_NAMES.error, async (data: any) => {
			this._recordCovSubscriptionEvent(data, COV_EVENTS_NAMES.error);
			console.error(`[onCallback] [COV] - Failed to subscribe to ${data?.key} due to", "${data?.error?.message}"`);
		});

		this.on(COV_EVENTS_NAMES.renewalStart, async (data: any) => {
			this._recordCovSubscriptionEvent(data, COV_EVENTS_NAMES.renewalStart);
		});

		this.on(COV_EVENTS_NAMES.unsubscribed, async (data: any) => {
			this._recordCovSubscriptionEvent(data, COV_EVENTS_NAMES.unsubscribed);
		});

		this.on(COV_EVENTS_NAMES.changed, async ({ data }: any) => {
			// console.log("[COV] - Change event received from", data?.address);
			// SpinalCov.getInstance().updateLastCovNotificationTime();
			await SpinalCov.getInstance()._updateDeviceValue(data.address, data.request);
		});
	}

	private _getSubscriptionKey(ip: string, object: IObjectId): string {
		return `${ip}_${object.type}_${object.instance}`;
	}

	private _recordCovSubscriptionEvent(data: EventPayload, eventName: string): void {
		const key = data?.key;
		if (!key) return;
		if (!areIndicatorsEnabled()) {
			if (eventName === COV_EVENTS_NAMES.unsubscribed) this._subscriptionOwnerByKey.delete(key);
			return;
		}

		const spinalDevice = this._subscriptionOwnerByKey.get(key);
		if (!spinalDevice) return;

		const operation: CovSubscriptionOperation =
			data.operation || (eventName === COV_EVENTS_NAMES.unsubscribed ? "unsubscribe" : eventName === COV_EVENTS_NAMES.renewalStart ? "renewal" : "subscribe");

		if (eventName === COV_EVENTS_NAMES.renewalStart) {
			spinalDevice.indicators.startCovRenewal(key);
		} else if (eventName === COV_EVENTS_NAMES.subscribed) {
			spinalDevice.indicators.recordCovSubscriptionSuccess(key, operation);
		} else if (eventName === COV_EVENTS_NAMES.error) {
			spinalDevice.indicators.recordCovSubscriptionFailure(key, operation);
		} else if (eventName === COV_EVENTS_NAMES.unsubscribed) {
			spinalDevice.indicators.recordCovUnsubscribed(key);
			this._subscriptionOwnerByKey.delete(key);
		}
		spinalDevice.scheduleCommunicationControlEndpointUpdate();
	}
}

export { SpinalCov };
