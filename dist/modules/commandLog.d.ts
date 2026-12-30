export declare const COMMAND_LOG_ATTR = "commandLog";
/** write : écriture ; release : relâchement ; timed : commande temporaire ; autoRelease : fin de commande temporaire ; test : analyse complète */
export type CommandAction = "write" | "release" | "timed" | "autoRelease" | "test";
export interface CommandMeta {
    user?: string;
    pointName?: string;
    deviceName?: string;
}
export interface CommandEntry extends CommandMeta {
    at: number;
    action: CommandAction;
    address: string;
    deviceId?: number;
    type: number;
    instance: number;
    value?: any;
    priority?: number;
    /** commande temporaire : heure de relâchement prévue */
    until?: number;
    ok: boolean;
    error?: string;
}
export declare function parseJsonList<T>(json: unknown): T[];
/** informations d'affichage jointes à une demande (jamais transmises à l'automate) */
export declare function metaOf(request: any): CommandMeta;
/** liste bornée gardée dans un attribut JSON du modèle de l'organ, écrite par paquets */
export declare class BoundedLog<T> {
    private readonly attribute;
    private readonly saveDelayMs;
    private readonly maxEntries;
    private model;
    protected entries: T[];
    private timer;
    constructor(attribute: string, saveDelayMs?: number, maxEntries?: number);
    /** branché au démarrage : reprend le journal déjà enregistré */
    start(organModel: any): void;
    list(): T[];
    protected push(entry: T): void;
    /** écrit tout de suite (arrêt de l'organ) */
    flush(): void;
}
export declare class CommandLog extends BoundedLog<CommandEntry> {
    constructor(saveDelayMs?: number, maxEntries?: number);
    record(target: {
        address: string;
        deviceId?: number;
        objectId: {
            type: any;
            instance: any;
        };
    }, details: Omit<CommandEntry, "at" | "address" | "deviceId" | "type" | "instance"> & {
        at?: number;
    }): void;
}
export declare function setJsonAttr(model: any, name: string, value: unknown): void;
export declare const commandLog: CommandLog;
