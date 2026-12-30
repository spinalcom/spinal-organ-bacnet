import { BoundedLog } from "./commandLog";
export declare const EVENT_LOG_ATTR = "eventLog";
/** lectures de suite sans réponse avant de déclarer un automate perdu : un paquet perdu ne suffit pas */
export declare const LOST_AFTER_FAILURES = 3;
export type EventKind = "alarmOn" | "alarmOff" | "deviceLost" | "deviceBack";
export interface EventEntry {
    at: number;
    kind: EventKind;
    deviceId?: number;
    deviceName?: string;
    address?: string;
    type?: number;
    instance?: number;
    pointName?: string;
    /** alarme de synthèse : répète une alarme détaillée */
    summary?: boolean;
    /** fin d'alarme, retour d'un automate : heure du début, si elle est dans le journal */
    since?: number;
    error?: string;
}
type Device = {
    address?: string;
    deviceId?: string | number;
    name?: string;
} | undefined;
export declare class EventLog extends BoundedLog<EventEntry> {
    /** dernier état connu de chaque alarme : le graphe peut être mis à jour par d'autres (relecture, Studio) */
    private readonly alarms;
    private readonly failures;
    private readonly lost;
    constructor(saveDelayMs?: number, maxEntries?: number);
    /** reprend le journal : un automate perdu avant l'arrêt n'est pas annoncé une seconde fois */
    start(organModel: any): void;
    /** valeur lue d'un point tout ou rien ; `previous` : valeur du graphe avant cette lecture */
    pointRead(device: Device, child: {
        id: string | number;
        type: string | number;
        currentValue: any;
    }, node: any, previous: any): void;
    deviceAnswered(device: Device): void;
    deviceFailed(device: Device, error?: any): void;
    private add;
    private startOf;
}
export declare const eventLog: EventLog;
export {};
