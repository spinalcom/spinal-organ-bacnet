export declare const PROP_PRIORITY_ARRAY = 87;
export declare const PROP_RELINQUISH_DEFAULT = 104;
export type PriorityValue = number | string | boolean | null;
export interface PrioritySlot {
    priority: number;
    value: PriorityValue;
}
export interface PriorityArrayResult {
    slots: PrioritySlot[];
    /** priorité la plus forte (plus petit numéro) occupée, null si toutes sont libres */
    activePriority: number | null;
    /** valeur appliquée quand toutes les priorités sont libres ; null si illisible */
    relinquishDefault: PriorityValue;
    readAt: number;
}
/** Demande de lecture déposée par le Studio dans un SpinalPilotModel (pas d'objectId au premier niveau : un ancien organ la refuse sans écrire) */
export interface IPriorityReadRequest {
    read: {
        kind: "priorityArray";
        address: string;
        SADR?: any;
        deviceId?: number;
        objectId: {
            type: number;
            instance: number;
        };
    };
}
/**
 * Demande de relâchement d'une priorité (écriture de NULL à cette priorité) déposée par le Studio ;
 * même forme sans objectId au premier niveau, pour qu'un ancien organ la refuse sans écrire.
 */
export interface IPriorityReleaseRequest {
    release: {
        kind: "priority";
        address: string;
        SADR?: any;
        deviceId?: number;
        objectId: {
            type: number;
            instance: number;
        };
        priority: number;
    };
}
/** capacité annoncée par un service BACnet qui écrit bien NULL (et non 0) pour relâcher une priorité */
export declare const RELEASE_CAPABILITY = "releasePriority";
export declare function isPriorityReleaseRequest(request: any): request is IPriorityReleaseRequest;
/** priorité relâchable : 1…16 sauf 6 (Minimum On/Off, gérée par l'automate) */
export declare function isReleasablePriority(priority: unknown): priority is number;
export declare function isPriorityReadRequest(request: any): request is IPriorityReadRequest;
/** Données brutes de readProperty (bacstack : { values: [{ type, value }] }) → 16 priorités */
export declare function formatPriorityArray(raw: any, relinquishRaw?: any, readAt?: number): PriorityArrayResult;
