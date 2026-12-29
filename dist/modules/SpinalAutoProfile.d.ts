import { SpinalContext, SpinalGraph, SpinalNode } from "spinal-model-graph";
export type ProfileCategory = "inputs" | "outputs" | "values" | "others";
interface ObjectTypeDef {
    group: string;
    groupType: string;
    groupRel: string;
    itemType: string;
    itemRel: string;
    category: ProfileCategory;
}
/** Types d'objets repris dans un profil (noms compatibles avec ProfileManager et le plugin device profile) */
export declare const PROFILE_OBJECT_TYPES: {
    [typeId: number]: ObjectTypeDef;
};
/** Intervalle de supervision : millisecondes (> 0), 0 = non supervisé, ou "COV" (abonnement COV) */
export type SupervisionInterval = number | "COV";
/**
 * Clé normalisée d'un intervalle : "COV", "0" (non supervisé) ou les millisecondes en texte.
 * « nan » vaut COV, comme dans SpinalMonitoring (un IntervalTime "COV" devient NaN dans ProfileManager).
 */
export declare function intervalKey(value: unknown): string;
/**
 * Intervalles par famille des profils créés automatiquement (ms, 0 = non supervisé, "COV").
 * Par défaut aucune famille n'est supervisée : le profil contient tous les objets, mais seuls ceux que
 * l'on choisit dans le Studio (réglage point par point) sont lus. BACNET_AUTO_PROFILE_INTERVALS (JSON)
 * rétablit des fréquences par famille, par exemple {"inputs":60000,"outputs":60000,"values":300000}.
 */
export declare const DEFAULT_PROFILE_INTERVALS: Record<ProfileCategory, SupervisionInterval>;
export declare const PROFILE_CONTEXT_TYPE = "deviceProfileContext";
export interface DeviceObject {
    typeId: number;
    instance: number;
    name: string;
}
export interface AutoProfileResult {
    /** shared : lié au profil modèle d'automates identiques (voir `template`) */
    action: "created" | "updated" | "unchanged" | "manual" | "empty" | "shared";
    profile?: SpinalNode;
    added: number;
    renamed: number;
    moved: number;
}
export declare function autoProfileEnabled(): boolean;
/** Contexte des profils d'automate (créé s'il n'existe pas ; une seule création même en lectures parallèles) */
export declare function getProfileContext(graph: SpinalGraph): Promise<SpinalContext>;
/** Objets de l'automate tels qu'ils sont dans le graphe (endpoints) */
export declare function readDeviceObjects(deviceNode: SpinalNode): Promise<DeviceObject[]>;
/**
 * Signature des objets d'un automate (types, numéros et noms) : deux automates de même signature sont identiques.
 * "" si l'automate n'a aucun objet.
 */
export declare function objectSignature(objects: DeviceObject[]): string;
/**
 * Profil marqué « modèle pour les automates identiques » dans le Studio (`info.template`), dont la signature
 * (`info.templateSignature`) est celle donnée.
 */
export declare function findTemplateProfile(context: SpinalContext, signature: string): Promise<SpinalNode | undefined>;
export declare function profileIntervalsOf(profile: SpinalNode): Record<ProfileCategory, SupervisionInterval>;
/**
 * Crée ou met à jour le profil automatique de l'automate. `objects` : objets de l'automate (lus dans le graphe si omis).
 * `link(profile)` lie le profil à l'automate (voir linkProfileToDevice) ; appelé à la création et quand des objets sont ajoutés.
 */
export declare function syncDeviceProfile(graph: SpinalGraph, deviceNode: SpinalNode, link: (profile: SpinalNode) => Promise<void>, objects?: DeviceObject[]): Promise<AutoProfileResult>;
/**
 * Lie le profil à l'automate comme « Link to profile » (LinkBmsDeviceService : relation automate → profil
 * et liens endpoint → item utilisés par la liaison BIM). À défaut, pose seulement la relation automate → profil.
 */
export declare function linkProfileToDevice(networkContext: SpinalContext, deviceNode: SpinalNode, profile: SpinalNode, profileContext?: SpinalContext): Promise<void>;
export {};
