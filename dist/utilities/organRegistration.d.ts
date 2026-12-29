import { FileSystem } from "spinal-core-connectorjs_type";
/** chemin du jumeau numérique quand DIGITAL_TWIN_PATH n'est pas défini (celui des autres organs) */
export declare const DEFAULT_DIGITAL_TWIN_PATH = "/__users__/admin/Digital twin";
/** contexte réseau où l'organ s'inscrit quand NETWORK_CONTEXT_NAME n'est pas défini */
export declare const DEFAULT_NETWORK_CONTEXT_NAME = "Bacnet Network context";
/** type des contextes réseau du Studio (bouton « Add Organ ») */
export declare const NETWORK_CONTEXT_TYPE = "Network";
/** Jumeau numérique introuvable : l'organ s'arrête. */
export declare class DigitalTwinNotFoundError extends Error {
    constructor(path: string, reason?: string);
}
export declare function registrationSettings(env?: NodeJS.ProcessEnv): {
    digitalTwinPath: string;
    contextName: string;
};
/** Charge le graphe du jumeau numérique ; rejette avec DigitalTwinNotFoundError s'il n'existe pas. */
export declare function loadDigitalTwin(connect: FileSystem, path: string): Promise<any>;
export type RegistrationResult = {
    context: any;
    contextCreated: boolean;
    linked: boolean;
};
/**
 * Inscrit l'organ dans le contexte réseau `contextName` du graphe, comme le bouton « Add Organ » du Studio.
 * - contexte absent : créé (type « Network ») ;
 * - organ déjà rattaché à ce contexte : rien n'est fait ; ses autres rattachements sont conservés ;
 * - contexte du même nom mais d'un autre type : erreur, aucun second contexte n'est créé.
 */
export declare function registerOrganInNetworkContext(graph: any, organModel: any, contextName: string, createContext?: (name: string) => any): Promise<RegistrationResult>;
