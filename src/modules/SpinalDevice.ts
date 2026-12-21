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

import * as lodash from "lodash";
import { InputDataDevice, NetworkService, SpinalBmsDevice } from "spinal-model-bmsnetwork";
import { EventEmitter } from "events";
import { SPINAL_RELATION_PTR_LST_TYPE, SpinalContext, SpinalGraph, SpinalNode } from "spinal-model-graph";

// import { store } from "../store";
import { ObjectTypes, PropertyIds, SENSOR_TYPES } from "../utilities/GlobalVariables";
import { BacnetUtilities } from "../utilities/BacnetUtilities";
import { SpinalBacnetValueModel, SpinalListenerModel, BACNET_VALUES_STATE } from "spinal-model-bacnet";

import { ICovData, IDevice, IObjectId } from "../Interfaces";
import { SpinalQueue } from "spinal-connector-service";
import { loadPtrValue } from "../utilities/Functions";
import ProfileManager, { IProfileData } from "../utilities/profileManager";
import { SpinalNetworkUtilities } from "../utilities/SpinalNetworkUtilities";
import { DEVICE_UPDATE_FAILED, DEVICE_UPDATE_SUCCESS } from "../utilities/eventNames";
import { DeviceCommunicationIndicators } from "../indicators/DeviceCommunicationIndicators";
import type { DeviceCommunicationIndicatorsSnapshot } from "../Interfaces/IDeviceCommunicationIndicators";
import { areIndicatorsEnabled } from "../indicators/indicatorConfiguration";
import { DevicePingMonitor } from "../indicators/DevicePingMonitor";
import { getEnabledCommunicationControlProfiles } from "../indicators/communicationControlEndpoints";

export type TimeSeriesSaveMode = boolean | "onChange";

export function normalizeTimeSeriesSaveMode(value: unknown): TimeSeriesSaveMode {
	if (typeof value === "boolean") return value;

	const normalizedValue = String(value).trim().toLowerCase();
	if (normalizedValue === "onchange") return "onChange";

	return normalizedValue === "true";
}

export class SpinalDevice extends EventEmitter {
	public readonly indicators = new DeviceCommunicationIndicators();
	private readonly _pingMonitor = new DevicePingMonitor();
	public device: IDevice | undefined;
	private info: any;
	public covData: IObjectId[] = [];

	// for existing device in graph
	private _listenerModel: SpinalListenerModel | undefined;
	private _graph: SpinalGraph | undefined;
	private _context: SpinalContext | undefined;
	private _network: SpinalNode | undefined;
	private _organ: SpinalNode | undefined;
	private _bmsDevice: SpinalNode | undefined;
	private _profile: SpinalNode | undefined;

	// private _networkService: NetworkService;
	private _profileData: { [key: number]: IProfileData[] } = {};
	private _communicationMetricsLogTimer: ReturnType<typeof setInterval> | null = null;
	private _communicationControlEndpointSync: Promise<void> = Promise.resolve();
	private _communicationControlEndpointSyncTimer: ReturnType<typeof setTimeout> | null = null;

	// private client: bacnet;
	constructor(device?: IDevice) {
		super();
		this.device = device;
		this._listenProfileEvent();
	}

	private _listenProfileEvent() {
		const instance = ProfileManager.getInstance();
		instance.on("changed", ({ profileId, data }) => {
			if (this._profile?.getId().get() !== profileId) return;

			console.log(`[onCallback] [PROFILE CHANGED] - ${this.Name} will restart for refreshing data...`);
			this._profileData = this._classifyChildrenByInterval(data);

			// if the device is currently monitored, restart it to update the monitored items with the new profile data
			if (this._listenerModel?.monitored?.get()) this._restartDevice();
		});
	}

	private _restartDevice() {
		if (!this._listenerModel) return;
		this._listenerModel.monitored.set(false);

		// restart the device after 1 second to let time to the system to remove old data
		setTimeout(() => {
			if (this._listenerModel) this._listenerModel.monitored.set(true);
		}, 1000);
	}

	/** use this function only if device is not created yet */
	public init(): Promise<boolean> {
		if (!this.device) throw new Error("Device info is not defined");

		return this._getDeviceInfo(this.device)
			.then(async (deviceInfo) => {
				// this.info = deviceInfo;
				this.device = deviceInfo;

				this.emit("initialized", this);
				return true;
			})
			.catch((err) => {
				this.emit("error", err);
				return false;
			});
	}

	public async initExistingDevice(listenerModel: SpinalListenerModel) {
		try {
			this._listenerModel = listenerModel;
			const { graph, context, network, organ, bmsDevice, profile } = await this._getDeviceStructureFromGraph(listenerModel);

			this._graph = graph;
			this._context = context;
			this._network = network;
			this._organ = organ;
			this._bmsDevice = bmsDevice;
			this._profile = profile;

			if (this._bmsDevice) this.device = this._bmsDevice.info.get(); // set the device info from the graph

			await this.initializeControlPoints();

			// const saveTimeSeries = listenerModel.saveTimeSeries?.get() || false;
			// this._networkService = new NetworkService(saveTimeSeries);
			// await this._initNetworkService(graph, context, organ);
			return true;
		} catch (error) {
			console.error("[initExistingDevice] Error initializing existing device", error);
			return false;
		}
	}

	get Id() {
		return this.device?.id;
	}

	get Name() {
		return this.device?.name;
	}

	getBmsDeviceNode() {
		return this._bmsDevice;
	}

	public getCommunicationIndicators(): DeviceCommunicationIndicatorsSnapshot {
		return {
			...this.indicators.fetchCurrentIndicators(),
			...this._pingMonitor.fetchCurrentIndicators(),
		};
	}

	private _startDevicePing(): void {
		this._pingMonitor.start(this.device?.address, () => this.scheduleCommunicationControlEndpointUpdate(0, "icmpPing", true));
	}

	public async initializeControlPoints(): Promise<void> {
		await this.updateCommunicationControlEndpoints(false);
		await this.updateCommunicationControlEndpoints(false, "icmpPing");
	}

	public startDevicePingMonitoring(): void {
		if (getEnabledCommunicationControlProfiles("icmpPing").length === 0) return;
		this._startDevicePing();
	}

	public startCommunicationMetricsLogging(): void {
		if (!areIndicatorsEnabled()) return;
		if (this._communicationMetricsLogTimer) return;

		this.indicators.setMonitoringActive(true);
		this._logCommunicationMetrics();
		this._communicationMetricsLogTimer = setInterval(() => this._logCommunicationMetrics(), 60_000);
		this._communicationMetricsLogTimer.unref();
	}

	public stopCommunicationMetricsLogging(): void {
		this.indicators.setMonitoringActive(false);
		if (!this._communicationMetricsLogTimer) return;

		clearInterval(this._communicationMetricsLogTimer);
		this._communicationMetricsLogTimer = null;
		this._logCommunicationMetrics();
	}

	public async updateCommunicationControlEndpoints(recordTimeSeries = true, trigger?: string): Promise<void> {
		// A disabled profile is deliberately left untouched in the graph. This also
		// avoids creating the indicators context when no profile is enabled.
		if (getEnabledCommunicationControlProfiles(trigger).length === 0) return;

		const update = this._communicationControlEndpointSync.then(async () => {
			if (!this._graph || !this._bmsDevice) throw new Error("BMS device node or graph is not initialized");
			const indicatorContext = await SpinalNetworkUtilities.getOrCreateIndicatorsContext(this._graph);

			await SpinalNetworkUtilities.updateCommunicationControlEndpoints(this._bmsDevice, indicatorContext, this.getCommunicationIndicators(), recordTimeSeries, trigger);
		});

		this._communicationControlEndpointSync = update.catch((error) => {
			console.error(`[updateCommunicationControlEndpoints] [${this.Name}] - Failed to synchronize communication indicators:`, error);
		});
		await this._communicationControlEndpointSync;
	}

	public scheduleCommunicationControlEndpointUpdate(delay = 250, trigger?: string, recordTimeSeries = false): void {
		if (this._communicationControlEndpointSyncTimer) clearTimeout(this._communicationControlEndpointSyncTimer);
		this._communicationControlEndpointSyncTimer = setTimeout(() => {
			this._communicationControlEndpointSyncTimer = null;
			void this.updateCommunicationControlEndpoints(recordTimeSeries, trigger);
		}, delay);
		this._communicationControlEndpointSyncTimer.unref();
	}

	private _logCommunicationMetrics(): void {
		// console.log("[_logCommunicationMetrics] ", { device: this.Name, indicators: this.getCommunicationIndicators() });
	}

	// public getNetworkService() {
	//    const saveTimeSeries = this._listenerModel.saveTimeSeries?.get() || false;
	//    this._networkService.useTimeseries = saveTimeSeries;
	//    return this._networkService;
	// }

	public getListenerModel() {
		return this._listenerModel;
	}

	public async getProfileData(): Promise<IProfileData[]> {
		if (!this._profile) return [];

		const intervals = await ProfileManager.getInstance().getProfileData(this._profile);
		this._profileData = this._classifyChildrenByInterval(intervals);
		return intervals;
	}

	public getAllIntervals(): string[] {
		return Object.keys(this._profileData);
	}

	public getProfileDataByInterval(interval: number | string): IObjectId[] {
		const data = this._profileData[interval as number] || [];

		const allChildren = data.reduce((acc: IObjectId[], el) => {
			acc.push(...(el.children || []));
			return acc;
		}, [] as IObjectId[]);

		return allChildren.reduce((acc: IObjectId[], curr: IObjectId) => {
			if (typeof curr === "undefined") return acc;
			acc.push({ instance: curr.instance, type: curr.type });

			return acc;
		}, [] as IObjectId[]);
	}

	getAllItemsMonitored(): IObjectId[] {
		const intervals = this.getAllIntervals();
		const res = [];

		for (const interval of intervals) {
			const items = this.getProfileDataByInterval(parseInt(interval));
			res.push(...items);
		}

		return res;
	}

	/**  add item to covList */
	public pushToCovList(children: IObjectId[] | IObjectId = []): IObjectId[] {
		if (!Array.isArray(children)) children = [children];
		// const networkService = this.getNetworkService();

		// const covData: ICovData = { spinalModel: this._listenerModel, spinalDevice: this, children, network: this._network };
		// const covData: ICovData = { spinalDevice: this };
		if (children.length === 0) return this.covData;

		console.log("[pushToCovList] Childrens' number ", children.length, " has been added to COV ", this.Name);
		this.covData.push(...children);

		return this.covData;
	}

	/** clear covList */
	public clearCovList(): void {
		this.covData = [];
	}

	public async createDeviceNodeInGraph(graph: SpinalGraph, context: SpinalContext, network: SpinalNode, deviceNode?: SpinalNode): Promise<SpinalNode> {
		if (!deviceNode) {
			deviceNode = await SpinalNetworkUtilities.createNetworkElementNode(this.device as any, SpinalBmsDevice.nodeTypeName);
			deviceNode = await network.addChildInContext(deviceNode, SpinalBmsDevice.relationName, SPINAL_RELATION_PTR_LST_TYPE, context);
		} else {
			await SpinalNetworkUtilities.updateNetworkElementNode(deviceNode, this.device as any);
		}

		this._graph = graph;
		this._context = context;
		this._network = network;
		this._bmsDevice = deviceNode;
		await this.initializeControlPoints();
		return deviceNode;
	}

	/** create device item list in graph */
	public async createDeviceItemList(context: SpinalContext, deviceNode: SpinalNode, spinalBacnetValueModel: SpinalBacnetValueModel): Promise<void> {
		const deviceName = this.device?.name;

		try {
			console.log(`[createDeviceItemList] - [${deviceName}] - getting object list`);
			const objectListDetails = await this.fetchAllBacnetObjectList(spinalBacnetValueModel, deviceName);

			console.log(`[createDeviceItemList] - [${deviceName}] - ${objectListDetails.length} object(s) retrieved`);
			const listes = this._groupAndFormatItems(objectListDetails);

			spinalBacnetValueModel.changeState(BACNET_VALUES_STATE.progress);

			// create items in graph
			console.log(`[createDeviceItemList] - [${deviceName}] - creating items in graph`);
			await this._createEndpointGroupWithChildren(context, deviceNode, listes, spinalBacnetValueModel);

			await spinalBacnetValueModel.changeState(BACNET_VALUES_STATE.success);
		} catch (error) {
			console.error(`[createDeviceItemList] [${deviceName}] - items creation failed due to "${(error as Error).message}"`);
			await spinalBacnetValueModel.changeState(BACNET_VALUES_STATE.error);
			return;
		}
	}

	private async fetchAllBacnetObjectList(spinalBacnetValueModel: SpinalBacnetValueModel, deviceName: string | undefined) {
		let sensors = this._getSensors(spinalBacnetValueModel);

		// FRAGMENTATION is used when bacnet device has a loop object
		let useFragment = true; // TODO: remove this line when useFragment is implemented in the UI

		return this._getObjectListDetails(sensors, useFragment);
	}

	/** Check and create endpoints if they do not exist */
	public async checkAndCreateEndpointsIfNotExist(endpointsToCreate: IObjectId[]): Promise<SpinalNode[]> {
		try {
			const deviceName = this.device?.name;

			if (this._skipInitialization()) {
				console.log(`[checkAndCreateEndpointsIfNotExist] [${deviceName}] - skipping endpoints initialization as per environment settings`);
				return [];
			}

			// const networkService = this.getNetworkService();
			console.log(`[checkAndCreateEndpointsIfNotExist] [${deviceName}] - check and create endpoints, if not exist`);

			if (!this._context || !this._bmsDevice) {
				console.log(`[checkAndCreateEndpointsIfNotExist] [${deviceName}] - context or bmsDevice is not initialized, cannot create endpoints`);
				return [];
			}

			const childrenGroups = await this.formatAndGroupEndpoints(deviceName!, endpointsToCreate);
			if (Object.keys(childrenGroups).length === 0) {
				console.error(`[checkAndCreateEndpointsIfNotExist] [${deviceName}] - no endpoints found, device might not respond`);
				return [];
			}

			const result = await this.generateNetworkEndpoints(childrenGroups);

			console.log(`[checkAndCreateEndpointsIfNotExist] [${deviceName}] - ${result.flat().length} endpoints created`);
			return result.flat();
		} catch (error) {
			console.error(`[checkAndCreateEndpointsIfNotExist] [${this.device?.name}] - check and create endpoints failed due to "${(error as Error).message}"`);
			return [];
		}
	}

	private _skipInitialization() {
		const skip = process.env.SKIP_ENDPOINTS_INITIALIZATION || "";
		return skip === "true" || skip === "1";
	}

	private async generateNetworkEndpoints(childrenGroups: any) {
		const promises = Array.from(Object.keys(childrenGroups)).map((childKey: string) => {
			return SpinalNetworkUtilities.createEndpointsInGroup(this._context as SpinalContext, this._bmsDevice as SpinalNode, childKey, childrenGroups[childKey]);
		});

		const result = await Promise.all(promises);
		return result;
	}

	private async formatAndGroupEndpoints(deviceName: string, endpointsToCreate: IObjectId[]) {
		if (!this.device) {
			console.log(`[formatAndGroupEndpoints] [${deviceName}] - device is not found, cannot create endpoints`);
			return [];
		}

		const endpointToCreateFormatted = endpointsToCreate.map((el) => ({ type: el.type, instance: el.instance }));
		const objectListDetails = await BacnetUtilities._getObjectDetail(this.device, endpointToCreateFormatted);

		const childrenGroups = lodash.groupBy(lodash.flattenDeep(objectListDetails as any[]), function (item: any) {
			return item.type;
		});
		return childrenGroups;
	}

	public async updateEndpoints(interval: number): Promise<boolean> {
		if (!this.device) {
			console.log("[updateEndpoints] device is not defined, cannot update endpoints");
			return false;
		}

		const children = this.getProfileDataByInterval(interval);
		if (children.length === 0) return true;

		const deviceName = this.device.name;

		try {
			console.log(`[updateEndpoints] [${deviceName}] ===> updating endpoints for interval [${interval}]`);
			const objectListDetails = await this._readMonitoredValues(children);
			if (!objectListDetails || objectListDetails.length === 0) throw new Error("Failed to retreive endpoints on device");

			if (!this._bmsDevice || !this._network) throw new Error("BMS Device or network is not defined, cannot update endpoints");

			const spinalDevice = this;
			await SpinalNetworkUtilities.updateEndpointInGraph(spinalDevice, objectListDetails);

			return true;
		} catch (error) {
			console.error(`[updateEndpoints] [${deviceName}] - Error updating endpoints for device due to "${(error as Error).message}"`);
			return false;
		}
	}

	private async _readMonitoredValues(children: IObjectId[]) {
		if (!areIndicatorsEnabled()) return BacnetUtilities._getChildrenNewValue(this.device!, children);

		let outcome: Awaited<ReturnType<typeof BacnetUtilities._getChildrenNewValueWithMetrics>>;
		try {
			outcome = await BacnetUtilities._getChildrenNewValueWithMetrics(this.device!, children);
			if (!outcome?.telemetry) throw new Error("BACnet service returned no communication telemetry; deploy the telemetry-enabled service");
		} catch (error) {
			this.indicators.recordRequestFailure(children.length, error);
			await this.updateCommunicationControlEndpoints();
			throw error;
		}

		this.indicators.recordReadCycle(outcome.telemetry);
		await this.updateCommunicationControlEndpoints();
		if (outcome.error) throw new Error(outcome.error);

		const values = outcome.values;
		const successfulPoints = outcome.telemetry.finalSuccesses;
		const complete = successfulPoints === children.length;

		if (!complete) {
			console.error(`[_readMonitoredValues] [${this.Name}] - Incomplete BACnet read: ${successfulPoints} values received for ${children.length} requested points`);
		}
		return values;
	}

	public shouldSaveTimeSeries(objectId?: IObjectId): TimeSeriesSaveMode {
		if (!objectId || typeof objectId.savetimeseries === "undefined") return this._getDeviceTimeSeriesMode();

		const itemsMonitored = this.getAllItemsMonitored();
		const found = itemsMonitored.find((el) => el.instance == objectId.instance && el.type == objectId.type);
		if (!found) return this._getDeviceTimeSeriesMode();

		return this._getChildrenTimeSeries(found);
	}

	//////////////////////////////////////////////////////////////////////////////
	////                      PRIVATES                                        ////
	//////////////////////////////////////////////////////////////////////////////

	private _getDeviceTimeSeriesMode(): TimeSeriesSaveMode {
		return normalizeTimeSeriesSaveMode(this._listenerModel?.saveTimeSeries?.get());
	}

	private _getChildrenTimeSeries(objectId: IObjectId): TimeSeriesSaveMode {
		if (!objectId?.savetimeseries) return this._getDeviceTimeSeriesMode();

		const timeSeries = objectId?.savetimeseries.get();
		return normalizeTimeSeriesSaveMode(timeSeries);
	}

	private async _getDeviceInfo(device: IDevice): Promise<IDevice> {
		const deviceAddress = device.address;
		if (!deviceAddress) throw new Error("Device address is not defined");

		try {
			const objectId = { type: ObjectTypes.OBJECT_DEVICE, instance: device.deviceId };
			const deviceId = await this._getDeviceId(deviceAddress, device.SADR, device.deviceId);

			return {
				id: deviceId,
				SADR: device.SADR,
				deviceId,
				name: device.name ?? (await this._getDataValue(deviceAddress, device.SADR, objectId, PropertyIds.PROP_OBJECT_NAME)),
				address: deviceAddress,
				typeId: objectId.type,
				type: BacnetUtilities._getObjectTypeByCode(objectId.type),
				description: device.description ?? (await this._getDataValue(deviceAddress, device.SADR, objectId, PropertyIds.PROP_DESCRIPTION)),
				segmentation: device.segmentation ?? (await this._getDataValue(deviceAddress, device.SADR, objectId, PropertyIds.PROP_SEGMENTATION_SUPPORTED)),
				vendorId: device.vendorId ?? (await this._getDataValue(deviceAddress, device.SADR, objectId, PropertyIds.PROP_VENDOR_IDENTIFIER)),
				maxApdu: device.maxApdu ?? (await this._getDataValue(deviceAddress, device.SADR, objectId, PropertyIds.PROP_MAX_APDU_LENGTH_ACCEPTED)),
			};
		} catch (error: any) {
			if (error.message.includes("ERR_TIMEOUT")) {
				throw error;
			}

			console.error(`[_getDeviceInfo] Error getting device info for device at address ${deviceAddress} with ID ${device.deviceId} due to "${error.message}"`);
			throw error;
		}
	}

	private _groupAndFormatItems(objectListDetails: { [key: string]: string | number | boolean }[]) {
		const itemsGrouped = lodash.groupBy(objectListDetails, function (item: any) {
			return item.type;
		});
		const listes = Array.from(Object.keys(itemsGrouped)).map((key: string) => [key, itemsGrouped[key]]);
		return listes;
	}

	private async _getDataValue(address: string, sadr: any, objectId: { type: any; instance: any }, PropertyId: number) {
		const formated: any = await BacnetUtilities._getPropertyValue(address, sadr, objectId, PropertyId);
		const propertyName = BacnetUtilities._getPropertyNameByCode(PropertyId);
		if (formated && propertyName) return formated[propertyName];
	}

	private _getSensors(spinalBacnetValueModel: SpinalBacnetValueModel): number[] {
		if (spinalBacnetValueModel) {
			spinalBacnetValueModel.changeState(BACNET_VALUES_STATE.recover);
			return spinalBacnetValueModel.sensor.get();
		}

		return SENSOR_TYPES;
	}

	private async _getObjectListDetails(sensors: number[], useFragment: boolean = false) {
		if (!this.device) throw new Error("Device is not defined");

		const objectLists = await BacnetUtilities._getDeviceObjectList(this.device, sensors, useFragment);
		const objectListDetails = await BacnetUtilities._getObjectDetail(
			this.device,
			objectLists.map((el: any) => el.value),
		);
		return objectListDetails;
	}

	private async _getDeviceId(deviceAdress: string, sadr: any, deviceId?: number): Promise<number> {
		if (typeof deviceId === "number" && deviceId !== PropertyIds.MAX_BACNET_PROPERTY_ID) return deviceId;

		return BacnetUtilities.getDeviceId(deviceAdress, sadr);
	}

	private async _createEndpointGroupWithChildren(context: SpinalContext, deviceNode: SpinalNode, listes: any[][], spinalBacnetValueModel: SpinalBacnetValueModel) {
		const maxLength = listes.length;

		while (listes.length > 0) {
			const item = listes.pop();
			if (!item) continue;

			const [key, value] = item;

			await SpinalNetworkUtilities.createEndpointsInGroup(context, deviceNode, key, value);
			const percent = Math.floor((100 * (maxLength - listes.length)) / maxLength);
			spinalBacnetValueModel.progress.set(percent);
		}
	}

	private async _getDeviceStructureFromGraph(listenerModel: SpinalListenerModel) {
		const treeList = [listenerModel.graph, listenerModel.context, listenerModel.network, listenerModel.organ, listenerModel.bmsDevice, listenerModel.profile];
		const promises = treeList.map((ptr) => loadPtrValue(ptr));

		return Promise.all(promises).then(([graph, context, network, organ, bmsDevice, profile]) => {
			return { graph, context, network, organ, bmsDevice, profile };
		});
	}

	private _classifyChildrenByInterval(intervals: IProfileData[]): { [key: number]: IProfileData[] } {
		const res: { [key: number]: IProfileData[] } = {};

		for (const intervalData of intervals) {
			const interval = intervalData.interval;
			if (typeof interval === "undefined") continue;

			if (!res[interval]) res[interval] = [];
			res[interval].push(intervalData);
		}
		return res;
	}
}

/////////////////////////////////////////////////////////////////
//  create a queue to get all bacnet values of a device and create items in graph,
// this is to avoid multiple calls at the same time which can cause performance issues and bacnet timeouts
/////////////////////////////////////////////////////////////////

const allBacnetValueQueue: SpinalQueue<{ device: IDevice; node: SpinalNode; context: SpinalContext; spinalBacnetValueModel: SpinalBacnetValueModel }> = new SpinalQueue();

allBacnetValueQueue.on("start", async () => {
	while (!allBacnetValueQueue.isEmpty()) {
		const queueItem = allBacnetValueQueue.dequeue();
		if (!queueItem) continue;

		const { device, node, context, spinalBacnetValueModel } = queueItem;
		let spinalDevice = new SpinalDevice(device);
		await spinalDevice.createDeviceItemList(context, node, spinalBacnetValueModel);
	}
});

export function addToGetAllBacnetValuesQueue(device: IDevice, node: SpinalNode, context: SpinalContext, spinalBacnetValueModel: SpinalBacnetValueModel) {
	allBacnetValueQueue.addToQueue({ device, node, context, spinalBacnetValueModel });
}
