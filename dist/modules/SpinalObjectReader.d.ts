import { SpinalContext, SpinalNode } from "spinal-model-graph";
import { SpinalBacnetValueModel } from "spinal-model-bacnet";
import { IDevice } from "../Interfaces";
export type ObjectReadMode = "force" | "missing" | "changed";
export type ObjectReadOutcome = "success" | "skipped" | "failed";
export interface ObjectReadJob {
    device: IDevice;
    node: SpinalNode;
    context: SpinalContext;
    model: SpinalBacnetValueModel;
    attempt: number;
}
export interface ObjectReadQueueOptions {
    concurrency?: number;
    maxAttempts?: number;
    heartbeatMs?: number;
}
/** Fonction de traitement d'une demande : `retry` vaut true pour la dernière tentative. */
export type ObjectReadRunner = (job: ObjectReadJob, attempt: {
    retry: boolean;
    final: boolean;
}) => Promise<ObjectReadOutcome>;
/** Clé de sérialisation : un automate IP, ou le routeur pour les automates MS/TP (SADR renseigné). */
export declare function readLockKey(device: IDevice): string;
export declare class ObjectReadQueue {
    private readonly runner;
    private readonly options;
    private readonly waiting;
    private readonly running;
    private readonly locks;
    private readonly concurrency;
    private readonly maxAttempts;
    private heartbeatTimer;
    constructor(runner: ObjectReadRunner, options?: ObjectReadQueueOptions);
    add(job: Omit<ObjectReadJob, "attempt">): void;
    stats(): {
        waiting: number;
        running: number;
        locks: string[];
    };
    /** Promesse résolue quand la file est vide (tests). */
    idle(): Promise<void>;
    private pump;
    private run;
    private touch;
    private ensureHeartbeat;
    private stopHeartbeat;
}
export declare function readModeOf(model: SpinalBacnetValueModel): ObjectReadMode;
/** L'automate a-t-il au moins un point (endpoint) dans le graphe ? */
export declare function deviceHasEndpoints(node: SpinalNode): Promise<boolean>;
/** Database_Revision de l'automate, ou null si la propriété est illisible / non supportée. */
export declare function readDatabaseRevision(device: IDevice): Promise<number | null>;
/**
 * Profil automatique : créé et lié s'il n'y en a pas, mis à jour sinon (voir SpinalAutoProfile).
 * Ne fait jamais échouer la lecture.
 */
export declare function updateAutoProfile(job: ObjectReadJob): Promise<void>;
/** Libellés des états (Marche / Arrêt, Auto / Manuel…) lus après les objets. Ne fait jamais échouer la lecture. */
export declare function updateStateLabels({ device, node }: ObjectReadJob): Promise<void>;
/**
 * Traite une demande : décide s'il faut lire (mode), lit, puis mémorise Database_Revision et la date
 * de lecture sur le nœud de l'automate (`info.databaseRevision`, `info.objectsReadAt`).
 */
export declare function processObjectReadJob(job: ObjectReadJob, { retry, final }: {
    retry: boolean;
    final: boolean;
}): Promise<ObjectReadOutcome>;
export declare const objectReadQueue: ObjectReadQueue;
/** Fonctionnalités annoncées dans le modèle de l'organ, lues par l'assistant du Studio. */
export declare const OBJECT_READ_FEATURES: string[];
