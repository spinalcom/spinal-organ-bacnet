import { EventEmitter } from "events";
import { SpinalContext, SpinalGraph, SpinalNode } from "spinal-model-graph";
import { SpinalBacnetValueModel, SpinalListenerModel } from "spinal-model-bacnet";
import { IDevice, IObjectId } from "../Interfaces";
import { IProfileData } from "../utilities/profileManager";
import { DeviceCommunicationIndicators } from "../indicators/DeviceCommunicationIndicators";
import type { DeviceCommunicationIndicatorsSnapshot } from "../Interfaces/IDeviceCommunicationIndicators";
export type TimeSeriesSaveMode = boolean | "onChange";
export declare function normalizeTimeSeriesSaveMode(value: unknown): TimeSeriesSaveMode;
export declare class SpinalDevice extends EventEmitter {
    readonly indicators: DeviceCommunicationIndicators;
    private readonly _pingMonitor;
    device: IDevice | undefined;
    private info;
    covData: IObjectId[];
    private _listenerModel;
    private _graph;
    private _context;
    private _network;
    private _organ;
    private _bmsDevice;
    private _profile;
    private _profileData;
    private _communicationMetricsLogTimer;
    private _communicationControlEndpointSync;
    private _communicationControlEndpointSyncTimer;
    constructor(device?: IDevice);
    private _listenProfileEvent;
    private _restartDevice;
    /** use this function only if device is not created yet */
    init(): Promise<boolean>;
    initExistingDevice(listenerModel: SpinalListenerModel): Promise<boolean>;
    get Id(): string | number;
    get Name(): string;
    getBmsDeviceNode(): SpinalNode<any>;
    getCommunicationIndicators(): DeviceCommunicationIndicatorsSnapshot;
    private _startDevicePing;
    initializeControlPoints(): Promise<void>;
    startDevicePingMonitoring(): void;
    startCommunicationMetricsLogging(): void;
    stopCommunicationMetricsLogging(): void;
    updateCommunicationControlEndpoints(recordTimeSeries?: boolean, trigger?: string): Promise<void>;
    scheduleCommunicationControlEndpointUpdate(delay?: number, trigger?: string, recordTimeSeries?: boolean): void;
    private _logCommunicationMetrics;
    getListenerModel(): SpinalListenerModel;
    getProfileData(): Promise<IProfileData[]>;
    getAllIntervals(): string[];
    getProfileDataByInterval(interval: number | string): IObjectId[];
    getAllItemsMonitored(): IObjectId[];
    /**  add item to covList */
    pushToCovList(children?: IObjectId[] | IObjectId): IObjectId[];
    /** clear covList */
    clearCovList(): void;
    createDeviceNodeInGraph(graph: SpinalGraph, context: SpinalContext, network: SpinalNode, deviceNode?: SpinalNode): Promise<SpinalNode>;
    /** create device item list in graph */
    createDeviceItemList(context: SpinalContext, deviceNode: SpinalNode, spinalBacnetValueModel: SpinalBacnetValueModel): Promise<void>;
    private fetchAllBacnetObjectList;
    /** Check and create endpoints if they do not exist */
    checkAndCreateEndpointsIfNotExist(endpointsToCreate: IObjectId[]): Promise<SpinalNode[]>;
    private _skipInitialization;
    private generateNetworkEndpoints;
    private formatAndGroupEndpoints;
    updateEndpoints(interval: number): Promise<boolean>;
    private _readMonitoredValues;
    shouldSaveTimeSeries(objectId?: IObjectId): TimeSeriesSaveMode;
    private _getDeviceTimeSeriesMode;
    private _getChildrenTimeSeries;
    private _getDeviceInfo;
    private _groupAndFormatItems;
    private _getDataValue;
    private _getSensors;
    private _getObjectListDetails;
    private _getDeviceId;
    private _createEndpointGroupWithChildren;
    private _getDeviceStructureFromGraph;
    private _classifyChildrenByInterval;
}
export declare function addToGetAllBacnetValuesQueue(device: IDevice, node: SpinalNode, context: SpinalContext, spinalBacnetValueModel: SpinalBacnetValueModel): void;
