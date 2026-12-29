import { ICovData, IObjectId } from "../Interfaces";
import { COV_EVENTS_NAMES } from "../utilities/GlobalVariables";
import EventEmitter from "events";
export type EventPayload = {
    error?: {
        message: string;
    };
    key?: string;
    data?: any;
    eventName: string;
    operation?: "subscribe" | "renewal" | "unsubscribe";
    _clientId?: string;
    timestamp?: number;
};
declare class SpinalCov extends EventEmitter {
    private static _instance;
    private itemToWatchQueue;
    private itemsToStopQueue;
    private itemMonitored;
    private _subscriptionOwnerByKey;
    private constructor();
    static getInstance(): SpinalCov;
    startCovProcessing(): void;
    stopAllCovSubscriptions(): ICovData[];
    restartAllCovSubscriptions(reason?: string): void;
    /**
     * Abonnements COV d'un automate après un changement de profil : désabonne seulement les points retirés,
     * abonne seulement les points ajoutés, et garde la liste complète pour le routage des notifications.
     */
    updateDeviceSubscriptions(spinalDevice: ICovData["spinalDevice"], previous: IObjectId[], next: IObjectId[]): {
        added: IObjectId[];
        removed: IObjectId[];
    };
    addToCovQueue(data: ICovData | ICovData[]): Promise<void>;
    addToStopCovQueue(data: ICovData | ICovData[]): void;
    processToDataTreatment(list: ICovData[], eventName: (typeof COV_EVENTS_NAMES)[keyof typeof COV_EVENTS_NAMES]): Promise<void>;
    private formatChildren;
    private _getMonitoredKey;
    _updateDeviceValue(address: string, request: any): Promise<boolean[]>;
    private _listenEvents;
    private _getSubscriptionKey;
    private _recordCovSubscriptionEvent;
}
export { SpinalCov };
