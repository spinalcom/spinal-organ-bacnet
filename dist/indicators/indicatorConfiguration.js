"use strict";
/*
 * Activation des indicateurs, automate par automate.
 *
 * Avant : deux variables d'environnement (ADD_BACNET_INDICATORS / ADD_INDICATORS, ADD_PING_INDICATORS)
 * valaient pour tous les automates de l'organ. Maintenant chaque automate a son propre réglage, porté
 * par son modèle de supervision (listener) dans le Hub et modifié depuis l'assistant BACnet du Studio
 * (onglet Supervision). Absent = désactivé. Les variables d'environnement ne sont plus lues.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.INDICATOR_LISTENER_ATTRS = exports.INDICATOR_KINDS = void 0;
exports.readListenerIndicator = readListenerIndicator;
exports.INDICATOR_KINDS = ["bacnet", "ping"];
/** attribut du listener (modèle de supervision de l'automate) qui porte chaque réglage */
exports.INDICATOR_LISTENER_ATTRS = {
    bacnet: "communicationIndicators",
    ping: "pingIndicators",
};
/** Réglage d'un automate, lu sur son listener (attribut absent ou listener inconnu : désactivé). */
function readListenerIndicator(listener, kind) {
    const attr = listener === null || listener === void 0 ? void 0 : listener[exports.INDICATOR_LISTENER_ATTRS[kind]];
    return Boolean(attr && typeof attr.get === "function" ? attr.get() : false);
}
//# sourceMappingURL=indicatorConfiguration.js.map