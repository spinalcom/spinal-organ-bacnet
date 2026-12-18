/*
 * Activation des indicateurs, automate par automate.
 *
 * Avant : deux variables d'environnement (ADD_BACNET_INDICATORS / ADD_INDICATORS, ADD_PING_INDICATORS)
 * valaient pour tous les automates de l'organ. Maintenant chaque automate a son propre réglage, porté
 * par son modèle de supervision (listener) dans le Hub et modifié depuis l'assistant BACnet du Studio
 * (onglet Supervision). Absent = désactivé. Les variables d'environnement ne sont plus lues.
 */

/** familles d'indicateurs réglables */
export type IndicatorKind = "bacnet" | "ping";
export const INDICATOR_KINDS: IndicatorKind[] = ["bacnet", "ping"];

/** attribut du listener (modèle de supervision de l'automate) qui porte chaque réglage */
export const INDICATOR_LISTENER_ATTRS: Record<IndicatorKind, string> = {
	bacnet: "communicationIndicators",
	ping: "pingIndicators",
};

/** Réglage d'un automate, lu sur son listener (attribut absent ou listener inconnu : désactivé). */
export function readListenerIndicator(listener: any, kind: IndicatorKind): boolean {
	const attr = listener?.[INDICATOR_LISTENER_ATTRS[kind]];
	return Boolean(attr && typeof attr.get === "function" ? attr.get() : false);
}

/** prédicat « cette famille est-elle activée pour cet automate ? » */
export type IndicatorPredicate = (kind: IndicatorKind) => boolean;
