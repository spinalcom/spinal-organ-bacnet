/** familles d'indicateurs réglables */
export type IndicatorKind = "bacnet" | "ping";
export declare const INDICATOR_KINDS: IndicatorKind[];
/** attribut du listener (modèle de supervision de l'automate) qui porte chaque réglage */
export declare const INDICATOR_LISTENER_ATTRS: Record<IndicatorKind, string>;
/** Réglage d'un automate, lu sur son listener (attribut absent ou listener inconnu : désactivé). */
export declare function readListenerIndicator(listener: any, kind: IndicatorKind): boolean;
/** prédicat « cette famille est-elle activée pour cet automate ? » */
export type IndicatorPredicate = (kind: IndicatorKind) => boolean;
