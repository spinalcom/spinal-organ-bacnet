export type RuleCategory = "inputs" | "outputs" | "values" | "others";
export interface SupervisionRule {
    /** le nom du point contient l'un de ces textes (sans tenir compte de la casse ni des accents) ; vide : tous */
    names?: string[];
    /** `names` contient des expressions régulières (sans casse ni accents) au lieu de textes */
    regex?: boolean;
    /** familles concernées ; vide : toutes */
    categories?: RuleCategory[];
    /** "COV", "0" (non supervisé) ou millisecondes */
    interval: string | number;
}
export declare const RULES_INFO_KEY = "supervisionRules";
/** Règles lues depuis le texte JSON ; null si aucune règle n'est définie (ou texte illisible). */
export declare function parseRules(text: unknown): SupervisionRule[] | null;
/** Clé d'intervalle donnée par la première règle qui correspond au point, sinon "0" (non supervisé). */
export declare function ruleIntervalFor(rules: SupervisionRule[], point: {
    category: RuleCategory;
    name: string;
}): string;
/** Règles enregistrées sur le contexte des profils, ou null. */
export declare function readRules(context: {
    info: any;
} | undefined): SupervisionRule[] | null;
