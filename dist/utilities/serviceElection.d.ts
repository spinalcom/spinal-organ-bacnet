export type ServiceMode = "auto" | "client";
export type ServiceRole = "hosted" | "external";
/** cet organ héberge-t-il le service BACnet en ce moment ? (arrêt propre, page de santé) */
export declare const serviceHosting: {
    here: boolean;
};
/**
 * `LAUNCH_OWN_BACNET_SERVICE` : `false` / `0` / `client` = toujours se connecter à un service existant ;
 * vide, `auto`, `true` ou `1` = mode « auto » (héberger le service si aucun n'écoute).
 */
export declare function serviceModeOf(value?: string): ServiceMode;
/** délai avant de reprendre le service d'un organ hôte disparu (ms) ; laisse un service installé à part redémarrer */
export declare function takeoverDelayOf(value?: string): number;
/** un programme écoute-t-il sur ce port TCP local ? */
export declare function portIsListening(port: number, host?: string, timeoutMs?: number): Promise<boolean>;
/**
 * Tente d'héberger le service. « taken » si un autre programme tient déjà le port, ou a gagné la course :
 * le lancement échoue, ou (ancien service qui ne signale pas l'échec) ne se termine pas dans le délai.
 */
export declare function tryHostService(port: number, launch: (port: number) => Promise<unknown>, launchTimeoutMs?: number): Promise<"hosted" | "taken">;
export interface EnsureServiceOptions {
    /** début de l'attente (coupure) : la reprise n'est tentée qu'après `takeoverDelayMs` */
    since?: number;
    takeoverDelayMs?: number;
    pollMs?: number;
    launchTimeoutMs?: number;
    log?: (message: string) => void;
}
/**
 * Attend qu'un service écoute sur le port, ou l'héberge : immédiatement au démarrage (délai 0),
 * après `takeoverDelayMs` lors d'une coupure. Renvoie le rôle de cet organ.
 */
export declare function ensureServiceAvailable(port: number, launch: (port: number) => Promise<unknown>, options?: EnsureServiceOptions): Promise<ServiceRole>;
