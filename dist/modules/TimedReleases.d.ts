import { PriorityArrayResult, PriorityValue } from "../utilities/priorityArray";
import { CommandLog, CommandMeta } from "./commandLog";
export declare const TIMED_RELEASES_ATTR = "timedReleases";
export declare const MIN_DURATION_S = 60;
export declare const MAX_DURATION_S: number;
export interface CommandTarget {
    address: string;
    SADR?: any;
    deviceId?: number;
    objectId: {
        type: number;
        instance: number;
    };
    priority: number;
}
export interface TimedRelease extends CommandTarget, CommandMeta {
    value: PriorityValue;
    releaseAt: number;
}
/** Demande déposée par le Studio ; pas d'objectId au premier niveau : un ancien organ la refuse sans écrire */
export interface ITimedWriteRequest {
    timed: CommandTarget & {
        kind: "write";
        value: PriorityValue;
        durationS: number;
    };
    meta?: CommandMeta;
}
export declare function isTimedWriteRequest(request: any): request is ITimedWriteRequest;
export interface TimedReleaseDeps {
    readPriorityArray: (address: string, sadr: any, objectId: any) => Promise<PriorityArrayResult>;
    write: (request: any) => Promise<any>;
    canRelease: () => boolean;
    /** relecture de la valeur supervisée après un relâchement */
    refresh?: (request: any) => void;
}
export declare function targetKey(target: {
    address: string;
    SADR?: any;
    deviceId?: number;
    objectId?: {
        type: any;
        instance: any;
    };
    priority?: any;
}): string;
/** exécute les actions d'une même clé l'une après l'autre (commande et relâchement automatique ne se croisent pas) */
export declare class KeyedLock {
    private readonly tails;
    run<T>(key: string, action: () => Promise<T>): Promise<T>;
}
export declare class TimedReleases {
    private readonly deps;
    private readonly log;
    private readonly retryMs;
    private readonly minDurationS;
    readonly lock: KeyedLock;
    private model;
    private readonly items;
    constructor(deps: TimedReleaseDeps, log?: CommandLog, retryMs?: number[], minDurationS?: number);
    /** branché au démarrage (service BACnet connecté) : reprend les échéances enregistrées, même dépassées */
    start(organModel: any): void;
    stop(): void;
    list(): TimedRelease[];
    /** écrit la valeur et programme le relâchement ; lève une erreur sans rien écrire si le relâchement n'est pas possible */
    write(request: ITimedWriteRequest, meta?: CommandMeta): Promise<{
        array: PriorityArrayResult;
        releaseAt: number;
    }>;
    /** commande ou relâchement manuel sur cette priorité : l'échéance automatique n'a plus lieu d'être */
    cancel(target: {
        address: string;
        deviceId?: number;
        objectId: {
            type: any;
            instance: any;
        };
        priority?: any;
    }): boolean;
    private remove;
    private save;
    private schedule;
    private release;
}
