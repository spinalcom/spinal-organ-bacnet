export declare const UNANSWERED_ATTR = "unansweredTargets";
export interface ProbeSettings {
    port: number;
    interface: string;
    apduTimeout: number;
    broadcastAddress: string;
}
export interface UnansweredTarget {
    /** adresse saisie (avec « :port » éventuel) */
    address: string;
    /** deviceId attendu, s'il a été saisi */
    deviceId?: number | "";
    network: string;
    settings: ProbeSettings;
    firstMissedAt: number;
    lastProbeAt: number;
    /** découvertes et sondes restées sans réponse */
    attempts: number;
    answered: null | {
        at: number;
        deviceId: number;
        name: string;
        vendorId?: number;
        address: string;
    };
    /** surveillance demandée par l'intégrateur (Studio) : sans elle, l'IP n'est pas resondée */
    watched?: boolean;
    /** sonde immédiate demandée (mise à true par le Studio, remise à false par l'organ) */
    probeNow?: boolean;
}
export interface DiscoveryTarget {
    address?: string;
    deviceId?: number | string;
    process?: string;
    range?: boolean;
}
/** cibles unicast saisies une par une (ni BBMD, ni plage / sous-réseau) */
export declare function trackableTargets(targets?: DiscoveryTarget[]): DiscoveryTarget[];
/**
 * Résultat d'une découverte unicast : les cibles muettes sont ajoutées (ou leur compteur augmente),
 * celles qui ont répondu sont retirées.
 */
export declare function mergeDiscovery(list: UnansweredTarget[], { targets, devices, network, settings, now }: {
    targets: DiscoveryTarget[];
    devices: Array<{
        address?: string;
    }>;
    network: string;
    settings: ProbeSettings;
    now?: number;
}): UnansweredTarget[];
/** cibles encore muettes */
export declare function pendingTargets(list: UnansweredTarget[]): UnansweredTarget[];
/** cibles muettes que l'intégrateur surveille (les seules resondées) */
export declare function watchedTargets(list: UnansweredTarget[]): UnansweredTarget[];
/** Résultat d'une sonde : les cibles qui ont répondu sont marquées, les autres comptent une tentative de plus. */
export declare function applyProbe(list: UnansweredTarget[], probed: string[], devices: Array<{
    address?: string;
    deviceId?: number;
    name?: string;
    vendorId?: number;
}>, now?: number): {
    list: UnansweredTarget[];
    answered: UnansweredTarget[];
};
export declare function parseList(json: unknown): UnansweredTarget[];
declare class UnansweredWatch {
    private model;
    private timer;
    private probing;
    private soon;
    private binds;
    private attrBound;
    /** branché au démarrage de l'organ sur son modèle (SpinalOrganConfigModel) */
    start(organModel: any, probeMs?: number): void;
    stop(): void;
    /** surveillance activée depuis le Studio (`probeNow`) : sonde sans attendre la prochaine période */
    private bindRequests;
    private attachAttr;
    private probeSoon;
    read(): UnansweredTarget[];
    private write;
    /** appelé à la fin de chaque découverte (unicast) */
    recordDiscovery(networkInfo: any, devices: Array<{
        address?: string;
    }>, network: string): void;
    /** resonde les IP muettes (par réglages réseau) ; une sonde à la fois */
    probe(): Promise<UnansweredTarget[]>;
}
export declare const unansweredWatch: UnansweredWatch;
export {};
