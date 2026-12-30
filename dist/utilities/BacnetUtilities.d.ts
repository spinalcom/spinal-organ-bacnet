import { PointStatus } from "./pointStatus";
import { PriorityArrayResult } from "./priorityArray";
import bacnet from "bacstack";
import { IDevice, IObjectId } from "../Interfaces";
import { EventPayload } from "../modules/SpinalCov";
import type { BacnetReadOutcome } from "../Interfaces/IDeviceCommunicationIndicators";
/** adresse MS/TP (SADR) telle que stockée sur l'automate ; transmise telle quelle au service */
export type BacnetSadr = IDevice["SADR"] | {
    net?: number;
    adr?: number[];
} | null | undefined;
export interface BacnetProgress {
    state?: "queued" | "running";
    stage: string;
    done?: number;
    total?: number;
    position?: number;
    message?: string;
}
export interface BacnetRequestOptions {
    /** durée maximale d'exécution côté service (ms) ; par défaut selon la méthode */
    timeoutMs?: number;
    onProgress?: (progress: BacnetProgress) => void;
}
export interface BacnetServiceInfo {
    protocol: number;
    version: string;
    capabilities: string[];
}
declare class BacnetUtilitiesClass {
    /** service de protocole 1 (sans échéance ni battement de cœur) : délai fixe comme auparavant */
    private static readonly LEGACY_REQUEST_TIMEOUT_MS;
    /** sans aucun signe de vie du service (progression ou battement de cœur, ~10 s) pendant ce délai, la requête est abandonnée */
    private static readonly STALL_TIMEOUT_MS;
    /** attente maximale en file côté service (doit rester >= BACNET_SERVICE_QUEUE_TIMEOUT_MS du service) */
    private static readonly QUEUE_TIMEOUT_MS;
    /** attente maximale en file des lectures lourdes côté service (doit rester >= BACNET_SERVICE_BULK_QUEUE_TIMEOUT_MS du service) */
    private static readonly BULK_QUEUE_TIMEOUT_MS;
    /**
     * durée maximale d'une requête qui progresse encore (doit rester >= BACNET_SERVICE_MAX_RUN_MS du service) :
     * le service repousse l'échéance d'une lecture qui avance, l'organ ne doit pas la couper avant lui
     */
    private static readonly MAX_RUN_MS;
    /** délai pour renvoyer une lecture après une coupure avec le service */
    private static readonly RECONNECT_GRACE_MS;
    private static instance;
    private _client;
    private _ipcClient;
    private _clientId;
    private _serverServiceName;
    private _reconnectPromise;
    private _reconnectTimer;
    /** début de la coupure en cours (0 = connecté) */
    private _disconnectedAt;
    /** avant chaque tentative de reconnexion (mode « auto » : reprendre le service si plus personne ne l'héberge) */
    private _beforeReconnect;
    private _reconnectedListeners;
    private readonly _pending;
    private _connected;
    /** arrêt de l'organ en cours : ne plus se reconnecter (ni reprendre le service) */
    private _closing;
    private _serviceInfo;
    private constructor();
    /** Protocole et version du service BACnet connecté (connu après la poignée de main). */
    getServiceInfo(): BacnetServiceInfo;
    /** État des files du service (protocole 2). */
    getServiceHealth(): Promise<any>;
    private clientState;
    static getInstance(): BacnetUtilitiesClass;
    initAndConnect(clientServiceName: string, serverServiceName: string, port: number): Promise<void>;
    /**
     * Preuve mutuelle de la clé partagée (voir serviceAuth du service). Refus : connexion fermée et erreur levée
     * (l'organ s'arrête au démarrage, ou réessaie toutes les 5 s après une coupure).
     */
    private _authenticate;
    /**
     * Poignée de main : détecte la version du protocole du service. Un service ancien (protocole 1)
     * reste utilisable, mais sans échéance côté service, progression ni annulation.
     */
    private _handshake;
    private get _isProtocol2();
    /** à l'arrêt de l'organ : la coupure avec le service est voulue */
    prepareShutdown(): void;
    setBeforeReconnect(hook: ((disconnectedAt: number) => Promise<void>) | null): void;
    /** après chaque reconnexion au service (qui a pu redémarrer, ou changer d'organ hôte) */
    onReconnected(listener: () => void): void;
    private _attachIpcClientHandlers;
    private _reconnectToServer;
    private _connectToServer;
    createNewBacnetClient(): bacnet;
    getClient(): Promise<bacnet>;
    sendCovRequest(data: EventPayload): void;
    _getDeviceObjectList(device: IDevice, SENSOR_TYPES: Array<number>, getListUsingFragment?: boolean, options?: BacnetRequestOptions): Promise<IObjectId[]>;
    discoverDevices(networkInfo: any, options?: BacnetRequestOptions): Promise<IDevice[]>;
    getItemListByFragment(device: IDevice, objectId: IObjectId): Promise<IObjectId[]>;
    resetClient(): Promise<any>;
    pingDevice(host: string): Promise<{
        reachable: boolean;
        responseTimeMs: number | null;
    }>;
    _getObjectDetail(device: IDevice, objects: Array<IObjectId>, options?: BacnetRequestOptions): Promise<{
        [key: string]: string | boolean | number;
    }[]>;
    _getObjectDetailWithReadPropertyMultiple(device: IDevice, objects: IObjectId[]): Promise<any[]>;
    _getObjectDetailWithReadProperty(device: IDevice, objectId: IObjectId): Promise<any>;
    _getChildrenNewValue(device: IDevice, children: Array<IObjectId>): Promise<Array<{
        id: string | number;
        type: string | number;
        currentValue: any;
    }> | undefined>;
    _getChildrenNewValueWithMetrics(device: IDevice, children: Array<IObjectId>): Promise<BacnetReadOutcome>;
    _getPropertyValue(address: string, sadr: BacnetSadr, objectId: IObjectId, propertyId: number | string): Promise<any>;
    getDeviceId(address: string, sadr: BacnetSadr): Promise<number>;
    /** Tableau de priorités (87) et valeur de repli (104) d'un objet commandable ; lecture seule. */
    readPriorityArray(address: string, sadr: BacnetSadr, objectId: IObjectId): Promise<PriorityArrayResult>;
    /** ReadProperty brut (bacstack : { values: [{ type, value }] }) */
    readPropertyRaw(address: string, sadr: BacnetSadr, objectId: IObjectId, property: number): Promise<any>;
    /** État réel (Status_Flags, Reliability), libellés et valeur (`values`) des objets ; lecture seule. */
    getPointStatus(device: IDevice, objects: {
        type: number;
        instance: number;
    }[], texts?: boolean, values?: boolean): Promise<PointStatus[]>;
    sendPilotRequest(request: any): Promise<any>;
    _getObjValue(value: any): boolean | string | number;
    _getPropertyNameByCode(type: number): string | undefined;
    _getObjectTypeByCode(typeCode: number | string): string | undefined;
    /**
     * Envoie une requête au service BACnet et attend sa réponse.
     *
     * Protocole 2 : l'échéance d'exécution est transmise au service (qui abandonne la requête au-delà),
     * le service renvoie progression et battements de cœur ; sans signe de vie pendant STALL_TIMEOUT_MS
     * la requête est annulée des deux côtés. Une coupure avec le service fait échouer immédiatement
     * les requêtes en cours, sauf les lectures, renvoyées une fois après la reconnexion.
     * Protocole 1 (ancien service) : délai fixe de 5 min, comme auparavant.
     */
    private _sendDataToBacnetServer;
    private _dispatch;
    private _armTotalTimer;
    /** Surveillance d'activité : réarmée à chaque progression / battement de cœur (protocole 2 uniquement). */
    private _armStallTimer;
    private _cancelOnService;
    private _clearTimers;
    private _settle;
    /** Coupure : échec immédiat (au lieu d'attendre 5 min), sauf les lectures gardées pour être renvoyées. */
    private _onServiceDisconnected;
    private _parkUntilReconnect;
    private _resendAfterReconnect;
}
declare const BacnetUtilities: BacnetUtilitiesClass;
export default BacnetUtilities;
export { BacnetUtilities };
