# Changelog

## 3.6.0 — 2026-12-15

### Corrections
- **COV** : `SpinalCov.itemMonitored` est indexé par IP + deviceId. Avant, plusieurs automates MS/TP derrière un même routeur s'écrasaient et leurs COV n'étaient plus appliquées.
- **Supervision** : la boucle de `SpinalMonitoring` ne bloque plus. Un intervalle lent (automates hors ligne, timeouts) ne gèle plus les autres intervalles.

### Nouveautés
- **Assistant d'intégration BACnet** (`spinal-bacnet-toolkit`), démarré par l'organ si `BACNET_TOOLKIT_PORT` est défini. Il offre découverte rapide, inventaire, supervision de test, pilotage et rapport de commissioning, avec son propre socket UDP (47809).
- L'adresse de l'assistant est publiée dans le modèle de l'organ (attribut `bacnetAssistant`), sans le jeton. Le panneau Studio s'y connecte tout seul.
- Nécessite `spinal-bacnet-service` ≥ 1.3.0 pour les correctifs COV, découverte et écriture.
