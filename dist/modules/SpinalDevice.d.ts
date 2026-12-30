import { EventEmitter } from "events";
import { SpinalContext, SpinalGraph, SpinalNode } from "spinal-model-graph";
import { SpinalBacnetValueModel, SpinalListenerModel } from "spinal-model-bacnet";
import { IDevice, IObjectId } from "../Interfaces";
import { IProfileData } from "../utilities/profileManager";
import { DeviceCommunicationIndicators } from "../indicators/DeviceCommunicationIndicators";
import type { DeviceCommunicationIndicatorsSnapshot } from "../Interfaces/IDeviceCommunicationIndicators";
import { IndicatorKind } from "../indicators/indicatorConfiguration";
import { Deadband } from "../utilities/historyDeadband";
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
    /** use this function only if device is not created yet */
    init(): Promise<boolean>;
    initExistingDevice(listenerModel: SpinalListenerModel): Promise<boolean>;
    get Id(): string | number;
    get Name(): string;
    /** id du profil lié à l'automate */
    get ProfileId(): string | undefined;
    getBmsDeviceNode(): SpinalNode<any>;
    getCommunicationIndicators(): DeviceCommunicationIndicatorsSnapshot;
    private _startDevicePing;
    /**
     * Suit le réglage des indicateurs de l'automate (attributs de son listener, modifiés depuis le Studio) :
     * un changement est appliqué tout de suite si l'automate est supervisé, sans le redémarrer.
     */
    private _indicatorState;
    private _indicatorBinding;
    private _bindIndicatorSettings;
    private _onIndicatorSettingsChanged;
    /** Démarre ou arrête le suivi d'une famille d'indicateurs et crée ses points à l'activation. */
    applyIndicatorState(kind: IndicatorKind, enabled: boolean): void;
    initializeControlPoints(): Promise<void>;
    /** Indicateurs de cette famille activés pour cet automate (réglage de son listener, absent = non). */
    isIndicatorEnabled(kind: IndicatorKind): boolean;
    /** Supervision démarrée pour cet automate (réglage de son listener). */
    isMonitored(): boolean;
    /** Démarre les pings si l'automate est supervisé et ses indicateurs ping activés ; sinon aucun ping n'est envoyé. */
    startDevicePingMonitoring(): void;
    stopDevicePingMonitoring(): void;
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
    /**
     * Lit les objets de l'automate et crée les points dans le graphe.
     * Renvoie true en cas de succès. Avec `markErrorOnFailure: false` (une nouvelle tentative est prévue),
     * l'échec n'est pas publié dans le modèle.
     */
    createDeviceItemList(context: SpinalContext, deviceNode: SpinalNode, spinalBacnetValueModel: SpinalBacnetValueModel, options?: ObjectReadOptions): Promise<boolean>;
    private fetchAllBacnetObjectList;
    /**
     * Note sur le nœud de l'automate les objets qu'il annonce mais qui n'ont pas pu être créés dans le graphe
     * (avant : une simple ligne de journal). Ne fait jamais échouer la lecture.
     */
    private _reportMissingPoints;
    /** Check and create endpoints if they do not exist */
    checkAndCreateEndpointsIfNotExist(endpointsToCreate: IObjectId[]): Promise<SpinalNode[]>;
    /** REFRESH_ENDPOINTS_ON_START=true : ancien comportement, relit aussi les points existants (noms, unités…) */
    private _refreshExistingEndpoints;
    private _skipInitialization;
    private generateNetworkEndpoints;
    private formatAndGroupEndpoints;
    updateEndpoints(interval: number): Promise<boolean>;
    /** Relit un seul point et met à jour le graphe. Renvoie la valeur lue, ou undefined si le point n'est pas dans le graphe (il n'est pas créé). */
    refreshObject(type: string | number, instance: string | number): Promise<any>;
    private _readMonitoredValues;
    shouldSaveTimeSeries(objectId?: IObjectId): TimeSeriesSaveMode;
    /** seuil de variation de l'historique réglé pour cet automate (null : tout changement est enregistré) */
    historyDeadband(): Deadband | null;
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
/** étape d'une demande « lire les objets », publiée dans le modèle pour l'interface */
export type ValueModelStage = "queued" | "revision" | "objectList" | "objectDetail" | "graph" | "profile" | "retry" | "skipped";
/**
 * Publie l'étape et l'avancement (0-100, ou -1 si inconnu) dans le SpinalBacnetValueModel.
 * L'attribut `stage` n'existe pas dans spinal-model-bacnet : il est ajouté à la volée (ignoré par les
 * anciennes interfaces). Écritures limitées aux changements pour ne pas saturer le Hub.
 */
export declare function reportValueModelProgress(model: SpinalBacnetValueModel, stage: ValueModelStage, percent: number | null): void;
/** Crée ou met à jour un attribut simple d'un modèle (attributs ajoutés par l'organ, absents du type d'origine). */
export declare function setModelAttr(model: any, key: string, value: string | number | boolean): void;
