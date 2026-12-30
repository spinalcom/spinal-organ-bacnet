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
import { BacnetUtilities, BacnetProgress, BacnetSadr } from "../utilities/BacnetUtilities";
import { SpinalBacnetValueModel, SpinalListenerModel, BACNET_VALUES_STATE } from "spinal-model-bacnet";

import { ICovData, IDevice, IObjectId } from "../Interfaces";
import { loadPtrValue } from "../utilities/Functions";
import ProfileManager, { IProfileData } from "../utilities/profileManager";
import { SpinalNetworkUtilities } from "../utilities/SpinalNetworkUtilities";
import { findMissingPoints, MISSING_POINTS_ATTR, serializeMissingPoints } from "../utilities/missingPoints";
import { DEVICE_UPDATE_FAILED, DEVICE_UPDATE_SUCCESS } from "../utilities/eventNames";
import { DeviceCommunicationIndicators } from "../indicators/DeviceCommunicationIndicators";
import type { DeviceCommunicationIndicatorsSnapshot } from "../Interfaces/IDeviceCommunicationIndicators";
import { INDICATOR_KINDS, IndicatorKind, readListenerIndicator } from "../indicators/indicatorConfiguration";
import { DevicePingMonitor } from "../indicators/DevicePingMonitor";
import { getEnabledCommunicationControlProfiles } from "../indicators/communicationControlEndpoints";

import { Deadband, readListenerDeadband } from "../utilities/historyDeadband";
import { eventLog } from "./eventLog";

export type TimeSeriesSaveMode = boolean | "onChange";

export interface ObjectReadOptions {
	/** lecture d'Object_List élément par élément (relance après échec) */
	useFragment?: boolean;
	/** durée maximale des requêtes au service (ms) */
	timeoutMs?: number;
	/** false : l'échec n'est pas publié (une nouvelle tentative suit) */
	markErrorOnFailure?: boolean;
	/** appelé une fois les points créés, avant de passer la demande en succès (profil automatique) */
	beforeSuccess?: () => Promise<void>;
}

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

			// les points supervisés sont mis à jour par SpinalMonitoring (reloadDeviceProfile), sans redémarrer
			// l'automate ni toucher à l'indicateur « monitored » du graphe
			this._profileData = this._classifyChildrenByInterval(data);
		});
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
			this._bindIndicatorSettings(listenerModel);
			const { graph, context, network, organ, bmsDevice, profile } = await this._getDeviceStructureFromGraph(listenerModel);

			this._graph = graph;
			this._context = context;
			this._network = network;
			this._organ = organ;
			this._bmsDevice = bmsDevice;
			this._profile = profile;

			if (this._bmsDevice) this.device = this._bmsDevice.info.get(); // set the device info from the graph

			await this.initializeControlPoints();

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

	/** id du profil lié à l'automate */
	get ProfileId(): string | undefined {
		return this._profile?.getId().get();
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

	/**
	 * Suit le réglage des indicateurs de l'automate (attributs de son listener, modifiés depuis le Studio) :
	 * un changement est appliqué tout de suite si l'automate est supervisé, sans le redémarrer.
	 */
	private _indicatorState: Record<IndicatorKind, boolean> = { bacnet: false, ping: false };
	private _indicatorBinding: { model: any; process: any } | null = null;

	private _bindIndicatorSettings(listenerModel: SpinalListenerModel): void {
		if (this._indicatorBinding?.model === listenerModel) return;
		if (this._indicatorBinding) this._indicatorBinding.model.unbind?.(this._indicatorBinding.process);
		for (const kind of INDICATOR_KINDS) this._indicatorState[kind] = readListenerIndicator(listenerModel, kind);
		const process = (listenerModel as any).bind?.(() => this._onIndicatorSettingsChanged(), false);
		this._indicatorBinding = { model: listenerModel, process };
	}

	private _onIndicatorSettingsChanged(): void {
		const monitored = this.isMonitored();
		for (const kind of INDICATOR_KINDS) {
			const enabled = this.isIndicatorEnabled(kind);
			if (enabled === this._indicatorState[kind]) continue;
			this._indicatorState[kind] = enabled;
			console.log(`[indicators] [${this.Name}] ${kind} indicators ${enabled ? "enabled" : "disabled"}`);
			if (monitored) this.applyIndicatorState(kind, enabled);
		}
	}

	/** Démarre ou arrête le suivi d'une famille d'indicateurs et crée ses points à l'activation. */
	public applyIndicatorState(kind: IndicatorKind, enabled: boolean): void {
		if (kind === "bacnet") {
			if (enabled) {
				this.startCommunicationMetricsLogging();
				void this.updateCommunicationControlEndpoints(false);
			} else this.stopCommunicationMetricsLogging();
			return;
		}
		if (enabled) {
			this.startDevicePingMonitoring();
			void this.updateCommunicationControlEndpoints(false, "icmpPing");
		} else this.stopDevicePingMonitoring();
	}

	public async initializeControlPoints(): Promise<void> {
		await this.updateCommunicationControlEndpoints(false);
		await this.updateCommunicationControlEndpoints(false, "icmpPing");
	}

	/** Indicateurs de cette famille activés pour cet automate (réglage de son listener, absent = non). */
	public isIndicatorEnabled(kind: IndicatorKind): boolean {
		return readListenerIndicator(this._listenerModel, kind);
	}

	/** Supervision démarrée pour cet automate (réglage de son listener). */
	public isMonitored(): boolean {
		return Boolean((this._listenerModel as any)?.monitored?.get?.());
	}

	/** Démarre les pings si l'automate est supervisé et ses indicateurs ping activés ; sinon aucun ping n'est envoyé. */
	public startDevicePingMonitoring(): void {
		if (!this.isMonitored()) return;
		if (getEnabledCommunicationControlProfiles("icmpPing", (kind) => this.isIndicatorEnabled(kind)).length === 0) return;
		this._startDevicePing();
	}

	public stopDevicePingMonitoring(): void {
		this._pingMonitor.stop();
	}

	public startCommunicationMetricsLogging(): void {
		if (!this.isIndicatorEnabled("bacnet")) return;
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
		const isEnabled = (kind: IndicatorKind) => this.isIndicatorEnabled(kind);
		if (getEnabledCommunicationControlProfiles(trigger, isEnabled).length === 0) return;

		const update = this._communicationControlEndpointSync.then(async () => {
			if (!this._graph || !this._bmsDevice) throw new Error("BMS device node or graph is not initialized");
			const indicatorContext = await SpinalNetworkUtilities.getOrCreateIndicatorsContext(this._graph);

			await SpinalNetworkUtilities.updateCommunicationControlEndpoints(this._bmsDevice, indicatorContext, this.getCommunicationIndicators(), recordTimeSeries, trigger, isEnabled);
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

	/**
	 * Lit les objets de l'automate et crée les points dans le graphe.
	 * Renvoie true en cas de succès. Avec `markErrorOnFailure: false` (une nouvelle tentative est prévue),
	 * l'échec n'est pas publié dans le modèle.
	 */
	public async createDeviceItemList(context: SpinalContext, deviceNode: SpinalNode, spinalBacnetValueModel: SpinalBacnetValueModel, options: ObjectReadOptions = {}): Promise<boolean> {
		const deviceName = this.device?.name;
		const { markErrorOnFailure = true } = options;

		try {
			console.log(`[createDeviceItemList] - [${deviceName}] - getting object list${options.useFragment ? " (item by item)" : ""}`);
			const { requested, sensors, details: objectListDetails } = await this.fetchAllBacnetObjectList(spinalBacnetValueModel, deviceName, options);

			console.log(`[createDeviceItemList] - [${deviceName}] - ${objectListDetails.length} object(s) retrieved`);
			const listes = this._groupAndFormatItems(objectListDetails);

			reportValueModelProgress(spinalBacnetValueModel, "graph", 0);
			spinalBacnetValueModel.changeState(BACNET_VALUES_STATE.progress);

			// create items in graph
			console.log(`[createDeviceItemList] - [${deviceName}] - creating items in graph`);
			await this._createEndpointGroupWithChildren(context, deviceNode, listes, spinalBacnetValueModel);
			await this._reportMissingPoints(deviceNode, requested, objectListDetails, sensors);

			if (options.beforeSuccess) {
				reportValueModelProgress(spinalBacnetValueModel, "profile", null);
				await options.beforeSuccess();
			}
			await spinalBacnetValueModel.changeState(BACNET_VALUES_STATE.success);
			return true;
		} catch (error) {
			console.error(`[createDeviceItemList] [${deviceName}] - items creation failed due to "${(error as Error).message}"`);
			if (markErrorOnFailure) await spinalBacnetValueModel.changeState(BACNET_VALUES_STATE.error);
			return false;
		}
	}

	private async fetchAllBacnetObjectList(spinalBacnetValueModel: SpinalBacnetValueModel, deviceName: string | undefined, options: ObjectReadOptions = {}) {
		let sensors = this._getSensors(spinalBacnetValueModel);

		// Lecture d'Object_List en une fois (ReadPropertyMultiple / ReadProperty) ; le service bascule de lui-même
		// sur la lecture élément par élément si l'automate refuse (pas de segmentation, liste trop longue, timeout).
		// Auparavant la lecture fragmentée était forcée pour tous les automates : beaucoup plus lente, et sans fin
		// sur les automates qui ne signalent pas la fin de liste par une erreur. Elle reste utilisée pour la relance.
		const useFragment = !!options.useFragment;

		const result = await this._getObjectListDetails(sensors, useFragment, (stage, percent) => reportValueModelProgress(spinalBacnetValueModel, stage, percent), options.timeoutMs);
		return { ...result, sensors };
	}

	/**
	 * Note sur le nœud de l'automate les objets qu'il annonce mais qui n'ont pas pu être créés dans le graphe
	 * (avant : une simple ligne de journal). Ne fait jamais échouer la lecture.
	 */
	private async _reportMissingPoints(deviceNode: SpinalNode, requested: IObjectId[], details: any[], sensors: number[]): Promise<void> {
		try {
			const existing = await SpinalNetworkUtilities._getAllEndpointsInGraph(deviceNode);
			const missing = findMissingPoints(requested, details, existing);
			const info = deviceNode.info as any;
			const value = serializeMissingPoints(missing, sensors, info[MISSING_POINTS_ATTR]?.get?.(), existing);
			if (value || info[MISSING_POINTS_ATTR]) setModelAttr(info, MISSING_POINTS_ATTR, value);
			if (missing.length > 0) {
				const sample = missing.slice(0, 10).map((el) => `${el.type}:${el.instance} (${el.reason})`);
				console.error(`[createDeviceItemList] - [${this.device?.name}] - ${missing.length} object(s) not created: ${sample.join(", ")}${missing.length > 10 ? ", ..." : ""}`);
			}
		} catch (error) {
			console.error(`[createDeviceItemList] - [${this.device?.name}] - missing objects not checked: ${(error as Error)?.message || error}`);
		}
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

			// déjà dans le graphe : pas de relecture BACnet (avant, chaque démarrage relisait le détail de
			// tous les points du profil, automate par automate, avant de lancer la supervision)
			if (!this._refreshExistingEndpoints()) {
				const existing = await SpinalNetworkUtilities._getAllEndpointsInGraph(this._bmsDevice);
				const total = endpointsToCreate.length;
				endpointsToCreate = endpointsToCreate.filter((el) => !existing[`${el.type}_${el.instance}`]);
				if (endpointsToCreate.length === 0) {
					console.log(`[checkAndCreateEndpointsIfNotExist] [${deviceName}] - all ${total} endpoints already exist`);
					return [];
				}
				console.log(`[checkAndCreateEndpointsIfNotExist] [${deviceName}] - ${endpointsToCreate.length} / ${total} endpoints to create`);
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

	/** REFRESH_ENDPOINTS_ON_START=true : ancien comportement, relit aussi les points existants (noms, unités…) */
	private _refreshExistingEndpoints() {
		const refresh = process.env.REFRESH_ENDPOINTS_ON_START || "";
		return refresh === "true" || refresh === "1";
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
			let objectListDetails: Awaited<ReturnType<SpinalDevice["_readMonitoredValues"]>>;
			try {
				objectListDetails = await this._readMonitoredValues(children);
				if (!objectListDetails || objectListDetails.length === 0) throw new Error("Failed to retreive endpoints on device");
			} catch (error) {
				eventLog.deviceFailed(this.device, error);
				throw error;
			}
			eventLog.deviceAnswered(this.device);

			if (!this._bmsDevice || !this._network) throw new Error("BMS Device or network is not defined, cannot update endpoints");

			const spinalDevice = this;
			await SpinalNetworkUtilities.updateEndpointInGraph(spinalDevice, objectListDetails);

			return true;
		} catch (error) {
			console.error(`[updateEndpoints] [${deviceName}] - Error updating endpoints for device due to "${(error as Error).message}"`);
			return false;
		}
	}

	/** Relit un seul point et met à jour le graphe. Renvoie la valeur lue, ou undefined si le point n'est pas dans le graphe (il n'est pas créé). */
	public async refreshObject(type: string | number, instance: string | number): Promise<any> {
		if (!this.device || !this._bmsDevice) return undefined;
		const endpoints = await SpinalNetworkUtilities._getAllEndpointsInGraph(this._bmsDevice);
		if (!endpoints[`${type}_${instance}`]) return undefined;

		const values = await BacnetUtilities._getChildrenNewValue(this.device, [{ type, instance }]);
		if (!values?.length) return undefined;
		await SpinalNetworkUtilities.updateEndpointInGraph(this, values);
		return values[0].currentValue;
	}

	private async _readMonitoredValues(children: IObjectId[]) {
		if (!this.isIndicatorEnabled("bacnet")) return BacnetUtilities._getChildrenNewValue(this.device!, children);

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

	/** seuil de variation de l'historique réglé pour cet automate (null : tout changement est enregistré) */
	public historyDeadband(): Deadband | null {
		return readListenerDeadband(this._listenerModel);
	}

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

	private async _getObjectListDetails(sensors: number[], useFragment: boolean = false, onProgress?: (stage: ValueModelStage, percent: number | null) => void, timeoutMs?: number) {
		if (!this.device) throw new Error("Device is not defined");

		const toPercent = (progress: BacnetProgress) => (progress.total ? Math.floor((100 * (progress.done || 0)) / progress.total) : null);

		onProgress?.("objectList", null);
		const objectLists = await BacnetUtilities._getDeviceObjectList(this.device, sensors, useFragment, {
			timeoutMs,
			onProgress: (progress) => progress.stage === "objectList" && onProgress?.("objectList", toPercent(progress)),
		});

		onProgress?.("objectDetail", 0);
		const requested: IObjectId[] = objectLists.map((el: any) => el.value);
		const details = await BacnetUtilities._getObjectDetail(
			this.device,
			requested,
			{ timeoutMs, onProgress: (progress) => progress.stage === "objectDetail" && onProgress?.("objectDetail", toPercent(progress)) },
		);
		return { requested, details };
	}

	private async _getDeviceId(deviceAdress: string, sadr: BacnetSadr, deviceId?: number): Promise<number> {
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

/** étape d'une demande « lire les objets », publiée dans le modèle pour l'interface */
export type ValueModelStage = "queued" | "revision" | "objectList" | "objectDetail" | "graph" | "profile" | "retry" | "skipped";

/**
 * Publie l'étape et l'avancement (0-100, ou -1 si inconnu) dans le SpinalBacnetValueModel.
 * L'attribut `stage` n'existe pas dans spinal-model-bacnet : il est ajouté à la volée (ignoré par les
 * anciennes interfaces). Écritures limitées aux changements pour ne pas saturer le Hub.
 */
export function reportValueModelProgress(model: SpinalBacnetValueModel, stage: ValueModelStage, percent: number | null): void {
	try {
		const value = percent === null ? -1 : Math.max(0, Math.min(100, percent));
		setModelAttr(model, "stage", stage);
		if (model.progress && model.progress.get() !== value) model.progress.set(value);
	} catch (error) {
		/* information d'interface uniquement */
	}
}

/** Crée ou met à jour un attribut simple d'un modèle (attributs ajoutés par l'organ, absents du type d'origine). */
export function setModelAttr(model: any, key: string, value: string | number | boolean): void {
	if (!model) return;
	if (!model[key]) model.add_attr({ [key]: value });
	else if (model[key].get() !== value) model[key].set(value);
}
