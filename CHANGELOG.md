# Changelog

## 3.9.0

### Journal des événements
- Alarmes apparues ou disparues et automates perdus ou revenus : une ligne `[événement]` dans le log de l'organ (même sans `DEBUG_LOGS`), et les 300 derniers dans son modèle (attribut `eventLog`), affichés par l'assistant du Studio 2.4.0.
- Alarmes reconnues par leur nom, comme dans l'assistant. Seuls les points supervisés sont vus, à leur fréquence de lecture près, et quand l'organ tourne.
- Un automate est perdu après 3 lectures de suite sans réponse ; une panne du service BACnet ne compte pas. Un automate dont tous les points sont en COV n'est pas suivi.

### Points en erreur
- Un point tout ou rien en erreur garde sa dernière valeur connue, et une valeur en erreur n'est plus historisée comme un zéro.
- Demande le service 1.5.1, qui ne prend plus une confirmation d'écriture en retard pour celle d'une écriture plus récente.

## 3.8.0

### Accès au service BACnet : clé partagée
- L'organ prouve au service qu'il a la clé de la machine, et vérifie que le service l'a aussi, avant toute requête et après chaque reconnexion. Rien à régler si tous les organs tournent sous le même compte. Voir « Access to the BACnet service » dans le README.
- `BACNET_SERVICE_AUTH` : `warn` par défaut (rien n'est refusé, les écarts sont signalés dans le log), `required`, `off`.

### Variables non créées
- Après une lecture d'objets, les objets annoncés par l'automate mais absents du graphe sont notés sur l'automate (attribut `missingPoints`, JSON : date, total, objets et motif), au lieu d'une simple ligne de journal. Motifs : `unread` (aucune réponse), `noName` (nom illisible ou vide), `notCreated`.
- Lecture « si l'automate a changé » : un automate à qui il manque des variables est relu, même inchangé.
- Demande le service 1.5.0, qui ne prend plus une réponse tardive pour celle d'une autre variable (nom d'automate sur une variable) et relit les noms perdus.

## 3.7.0

### Relecture des alarmes
- La demande `pointStatus` accepte `values: true` : Present_Value est lue avec l'état, dans la même requête (capacité `pointValues` du service, annoncée au Studio).

### Versions
- `minBacnetServiceVersion` (package.json) : version du service attendue par cet organ. Un service plus ancien est signalé au démarrage et dans la santé (`service.expectedVersion`, `service.outdated`).
- La santé transmet aussi `service.reducedPackets` : automates lus en paquets de 1024 octets parce que le réseau perd leurs grandes réponses.

### État réel des points et libellés des états
- Demande `{ read: { kind: "pointStatus", address, SADR, deviceId, objects, texts } }` (100 objets au plus) : alarme, défaut, forçage local, hors service, fiabilité, et libellés des états sur demande. Demande un service qui annonce `pointStatus`.
- Après une lecture d'objets, les libellés des binaires et multi-états sont gardés sur le nœud du point (attribut `stateLabels`, JSON valeur → libellé).

### Journal des commandes
- Écritures, relâchements, commandes temporaires et tests d'écriture sont gardés dans le modèle de l'organ (attribut `commandLog`, 300 dernières entrées) : date, utilisateur, automate, objet, valeur, priorité, résultat.
- L'utilisateur est celui déclaré par le Studio (`meta.user`) : une trace d'exploitation, pas une preuve d'identité. Absent si la commande vient d'un autre programme.

### Commande temporaire
- Demande `{ timed: { kind: "write", …, durationS } }` (1 min à 7 jours) : l'organ écrit la valeur puis relâche la priorité à l'échéance.
- L'échéance est enregistrée avant l'écriture (attribut `timedReleases`) et reprise après un redémarrage. La priorité n'est relâchée que si elle porte encore la valeur écrite ; une commande ou un relâchement manuel annule l'échéance. Automate injoignable : nouvel essai, de 30 s à 5 min d'écart.
- Refusée sans rien écrire si l'objet n'a pas de tableau de priorités lisible ou si le service ne sait pas relâcher.

### Historique : seuil de variation
- Attribut `historyDeadband` du listener d'un automate : `"0.5"` (écart absolu) ou `"2%"` (relatif). En mode « Sur changement », une valeur analogique n'est historisée que si elle s'écarte assez de la dernière enregistrée. La valeur courante suit toujours. Après un redémarrage, la première valeur reçue sert de référence.

### Santé de l'organ
- Demande `{ read: { kind: "health" } }` : versions, durée de fonctionnement, mémoire, réponse et files du service, automates supervisés, lectures et commandes temporaires en attente.

### Démarrage et arrêt
- Correction : le bouton « Redémarrer l'organ » était indisponible quand pm2 avait donné l'identifiant 0 à l'organ.
- Une erreur au démarrage arrête l'organ après 10 s (code 1), pour que pm2 le relance ; il restait actif sans rien faire. pm2 injoignable n'empêche plus de démarrer.
- SIGINT / SIGTERM (pm2, Ctrl+C) : abonnements COV annulés et service hébergé arrêté avant de quitter.

### Dépendances et tests automatiques
- pm2 4 → 7 (client ; vérifié avec un démon pm2 5.3) ; `big-json`, `lodash.debounce`, `socket.io` et `ts-priority-queue`, inutilisés, retirés. `npm audit` hors développement : 26 vulnérabilités → 3 modérées (`uuid`, fonctions non utilisées par l'organ ; `semver`, dans pm2).
- `three` reste : `spinal-env-viewer-plugin-forge` l'utilise sans le déclarer.
- GitHub Actions : compilation et tests à chaque push et pull request.

### Pilotage : raison d'un refus renvoyée au Studio
- Une écriture refusée renvoie la raison donnée par l'automate (attribut `result` de la demande), comme les lectures de priorités.

### Règles de supervision : expressions régulières
- Une règle peut porter `regex: true` : `names` contient alors des expressions régulières, sans tenir compte de la casse ni des accents. Une expression invalide ne correspond à aucun point et est journalisée.

### Analyse complète de commissioning : lecture en direct et test d'écriture non intrusif
- Nouvelles demandes de pilotage (renvoyant un résultat, comme la lecture du tableau de priorités), annoncées au Studio par `bacnetFeatures` (`liveRead`, `writeCheck`) :
  - `{ read: { kind: "presentValue", … } }` : lecture de Present_Value et durée de réponse ; après un échec, les autres lectures du même automate sont sautées (la file de pilotage n'attend pas un automate muet) ;
  - `{ test: { kind: "writeCheck", … } }` : valeur actuelle réécrite en priorité 16, relue dans le tableau de priorités, puis priorité 16 relâchée (NULL). L'équipement ne change pas d'état. Pas de test si la priorité 16 est déjà occupée, si la valeur actuelle ou le tableau de priorités sont illisibles, ou si le service ne sait pas relâcher. La priorité 16 est toujours relâchée dès qu'une écriture a été tentée ; un échec du relâchement est signalé.
- Logique dans `src/utilities/commissioningTests.ts` ; tests de bout en bout contre l'automate simulé (`test/modules/commissioningTests.e2e.test.cjs`).

### Lecture des objets : demande refusée journalisée
- Une demande « lire les objets » refusée à la prise en charge (automate ou réseau introuvable, connexion perdue) est maintenant journalisée (`[object read] demande refusée : …`) ; elle passait en erreur sans aucune trace.

### IP sans réponse : surveillance choisie par l'intégrateur
- Les IP sans réponse sont toujours notées après une découverte unicast, mais l'organ ne resonde plus que celles que l'intégrateur met sous surveillance depuis le Studio (`watched`). Sans surveillance, aucun Who-Is n'est renvoyé.
- Mise sous surveillance (`probeNow`) : sonde immédiate, puis toutes les `BACNET_UNANSWERED_PROBE_MS`.

### IP de découverte sans réponse : suivies et signalées
- Après une découverte unicast, les IP saisies une par une restées muettes sont mémorisées dans le modèle de l'organ (attribut `unansweredTargets`, JSON : adresse, réseau, Device ID attendu, réglages, première absence, essais). Les plages et sous-réseaux ne sont pas suivis.
- L'organ leur renvoie un Who-Is toutes les `BACNET_UNANSWERED_PROBE_MS` (5 min par défaut ; une sonde à la fois, sans rien créer dans le graphe). Une IP qui répond est marquée avec son nom et son Device ID, et journalisée (`[unanswered] … répond maintenant`).
- Une nouvelle découverte retire les IP qui ont répondu et compte un essai de plus pour les autres.
- Tests unitaires et de bout en bout (automate simulé qui se met à répondre) : `test/modules/UnansweredTargets.test.cjs`.

### Lecture du tableau de priorités de pilotage
- Une demande de pilotage `{ read: { kind: "priorityArray", address, SADR, deviceId, objectId } }` déposée par le Studio lit Priority_Array (87) et Relinquish_Default (104) via `readProperty` du service, sans aucune écriture ; le résultat (16 priorités, priorité active, valeur de repli) est renvoyé en JSON dans l'attribut `result` de la demande, l'erreur aussi en cas d'échec.
- Relâchement d'une priorité : `{ release: { kind: "priority", address, SADR, deviceId, objectId, priority } }` écrit NULL à cette priorité (jamais 0), puis renvoie le tableau relu dans `result`. Refusé si le service n'annonce pas la capacité `releasePriority` (un service plus ancien écrirait 0 sur un objet binaire, soit un arrêt commandé) et pour P6 (Minimum On/Off).
- La demande n'a pas d'`objectId` au premier niveau : un ancien organ la refuse (erreur) sans écrire sur l'automate.
- Test de bout en bout contre un vrai processus de service et un automate simulé (`test/modules/priorityArray.e2e.test.cjs`).

### Un seul service BACnet par machine, sans installation à part (mode « auto »)
- `LAUNCH_OWN_BACNET_SERVICE` vide ou `auto` (par défaut ; `true` / `1` aussi) : le premier organ qui démarre héberge le service BACnet, les suivants s'y connectent. Le verrou est le port IPC du service (`BACNET_SERVICE_PORT`, TCP 47810) : deux organs qui démarrent ensemble sont départagés par le système. Un service installé à part reste prioritaire.
- Relève : si l'organ hôte s'arrête, les autres perdent la connexion ; après `BACNET_SERVICE_TAKEOVER_DELAY_MS` (5 s par défaut) l'un d'eux reprend le service, les autres s'y reconnectent (`utilities/serviceElection.ts`).
- `false` / `0` / `client` : toujours se connecter à un service installé à part (comportement précédent sans `LAUNCH_OWN_BACNET_SERVICE`).
- Avant, `true` lançait un service sous un nom unique et l'organ échouait au démarrage si un service écoutait déjà.
- Après chaque reconnexion au service (redémarré, ou repris par un autre organ), l'organ refait ses abonnements COV : ils étaient perdus jusqu'au redémarrage de la supervision.
- Méthode Docker (un conteneur par organ, chacun avec son adresse IP sur le réseau BACnet) : `docker/`.
- Tests : élection (démarrage simultané, ancien service bloqué, délai de reprise) et relève avec de vrais processus.

### Règles de supervision et profils partagés entre automates identiques
- **Règles de supervision du site** (`supervisionRules.ts`), enregistrées par le Studio sur le contexte des profils (`info.supervisionRules`).
  - Un nouveau point d'un profil automatique prend la fréquence de la première règle qui correspond (nom contenant un texte, sans tenir compte de la casse ni des accents ; famille de types). Aucune règle ne correspond : non supervisé.
  - La fréquence est mémorisée comme un réglage du point (`intervalOverride`). Les points déjà dans un profil ne changent pas.
  - Sans règle, rien ne change : fréquences par famille, `BACNET_AUTO_PROFILE_INTERVALS`.
- **Automates identiques** : à chaque récupération des variables (même ignorée car inchangée), l'organ pose sur l'automate la signature de ses objets (`info.objectSignature` : types, numéros et noms).
- **Profil modèle** : un automate sans profil dont la signature est celle d'un profil marqué modèle dans le Studio (`info.template`, `info.templateSignature`) est lié à ce profil partagé, au lieu de recevoir son propre profil.


### Inscription automatique dans le graphe
- Au démarrage, l'organ ouvre le jumeau numérique (`DIGITAL_TWIN_PATH`, défaut `/__users__/admin/Digital twin`) et s'inscrit dans le contexte réseau `NETWORK_CONTEXT_NAME` (défaut « Bacnet Network context »), comme le bouton « Add Organ » du Studio.
- Le contexte est créé (type `Network`) s'il n'existe pas. Un organ déjà inscrit n'est pas réinscrit, et ses autres rattachements sont conservés.
- Jumeau numérique introuvable : l'organ s'arrête avec un message.
- Contexte du même nom mais d'un autre type : message dans le journal, l'organ n'y est pas inscrit et démarre quand même.

### Commandes plus rapides
- Une commande part tout de suite. Avant, la file des commandes attendait 3 s (délai par défaut de `SpinalQueue`), et chaque nouvelle commande relançait cette attente.
- Un point d'un automate supervisé est relu juste après sa commande (jusqu'à 4 lectures en 3 s, arrêt dès que la valeur demandée est lue), sans attendre le prochain passage de son intervalle. Un point absent du graphe n'est ni lu ni créé.
- `HUB_CHANGE_DELAY_MS` (facultative) : délai de regroupement des changements avant leur envoi au Hub. Absente, rien ne change (250 ms). Une valeur plus basse confirme les commandes plus vite, avec plus de requêtes vers le Hub.
- Tests : `SpinalPilot.test.cjs`, `SpinalMonitoring.test.cjs`.

### Unités des points
- Correction : l'unité lue sur l'automate n'était pas enregistrée dans le graphe (le service la nomme `units`, l'organ lisait `unit`). Les points déjà créés la reçoivent à leur prochaine lecture.

### Pas de ping sur un automate non supervisé
- Au démarrage, l'organ lançait les pings de tous les automates ayant un modèle de supervision, même arrêtés. Le ping exige maintenant que la supervision de l'automate soit démarrée, quel que soit le déclencheur.
- Un ping en cours quand la supervision s'arrête ne publie plus son résultat.
- Tests : `devicePingMonitor.test.cjs`.

### Indicateurs activés automate par automate, depuis le Studio
- Chaque automate a son propre réglage : indicateurs de communication BACnet (`communicationIndicators`) et ping réseau (`pingIndicators`), deux attributs de son modèle de supervision (listener) dans le Hub. On les règle dans l'onglet Supervision de l'assistant BACnet. Attribut absent = désactivé.
- Les variables `ADD_BACNET_INDICATORS`, `ADD_INDICATORS` et `ADD_PING_INDICATORS` ne sont plus lues : elles peuvent être retirées du `.env`.
- Un changement est appliqué à chaud au seul automate concerné s'il est supervisé : mesures de communication ou pings démarrés ou arrêtés, points d'indicateurs créés à l'activation. Sinon le réglage est retenu pour le prochain démarrage de sa supervision. Désactiver laisse les points d'indicateurs dans le graphe ; ils ne sont plus mis à jour.
- Le ping d'un automate s'arrête quand sa supervision est arrêtée et reprend à son redémarrage. Avant, il continuait après l'arrêt et ne reprenait pas pour un automate démarré après l'organ.
- `INDICATORS_CONTEXT_NAME` devient facultative : par défaut `.Bacnet_devices_indicators`.
- L'organ annonce la capacité `deviceIndicators` dans `bacnetFeatures`.
- Tests : réglage lu sur le listener (variables d'environnement ignorées), application à chaud au seul automate concerné, réglage retenu pour un automate arrêté. 50 tests sur 50.

### Plus de délai dépassé sur une requête encore en cours
- Une requête annoncée « en file » par le service n'est plus abandonnée faute de nouvelles : l'attente est bornée par le service (`BACNET_SERVICE_QUEUE_TIMEOUT_MS`). Utile aussi avec un service plus ancien, qui n'envoie rien pendant l'attente.
- Le délai global de l'organ n'est plus qu'un filet de sécurité, en deux temps. Pendant l'attente en file : la plus longue limite d'attente du service (`BACNET_SERVICE_BULK_QUEUE_TIMEOUT_MS`, 1 h, ou `BACNET_SERVICE_QUEUE_TIMEOUT_MS`), plus une marge. Dès que le service annonce le démarrage : `BACNET_SERVICE_MAX_RUN_MS` (2 h), plus une marge ; l'attente en file n'est plus comptée. Ces trois variables sont à garder égales à celles du service. Le service répond lui-même à l'échéance, repoussée tant que la requête progresse. Une requête muette reste abandonnée après `BACNET_SERVICE_STALL_TIMEOUT_MS` (60 s).

### Démarrage plus rapide
- Au démarrage (et à chaque changement de profil), seuls les points absents du graphe sont lus sur l'automate. Avant, l'organ relisait le détail BACnet (nom, unité, valeur…) de tous les points du profil, un automate après l'autre, et la supervision attendait la fin pour démarrer. Avec des points déjà créés, le démarrage ne lit plus que le graphe.
- `REFRESH_ENDPOINTS_ON_START=true` rétablit l'ancien comportement (relecture des noms et unités des points existants). Dans l'assistant, « Récupérer les variables » fait cette mise à jour à la demande.
- Création des points manquants sur plusieurs automates à la fois : `ENDPOINT_CREATION_CONCURRENCY` (3 par défaut). Le service garde une seule lecture lourde par automate.
- La supervision démarre tout de suite et chaque automate est lu dès que ses propres points sont prêts. Avant, elle attendait la création des points de tous les automates : un seul automate lent ou hors ligne retardait tous les autres. Ses abonnements COV partent aussi après la création de ses points, pour que la première notification (valeur initiale) trouve son point dans le graphe. Un automate arrêté ou relancé pendant la création n'est pas abonné deux fois.
- Tests : automate lu dès que ses points sont prêts, automate arrêté pendant la création. 50 tests sur 50.

### Nettoyage
- `src/modules/cov.ts` supprimé (entièrement commenté, jamais importé), ainsi que le contrôle COV « aucune notification depuis 1 min → réabonnement de tout » de `SpinalCov` qui n'était jamais appelé.
- Environ 275 lignes de code commenté retirées (`SpinalDiscover`, `SpinalMonitoring`, `SpinalNetworkUtilities`, `Functions`, `profileManager`, `config`…).
- `BacnetUtilities` : client IPC, réponses du service et adresse MS/TP (`BacnetSadr`) typés (25 → 15 `any`, les restants décrivent les données brutes du service).
- `.env copy` n'est plus suivi par git (le fichier reste sur le disque) ; `.gitignore` exclut tous les `.env*` sauf `.envs/index.js`. Ce fichier est présent dans l'historique de `origin/master` : changer les identifiants qu'il contient.
- Rappel : les journaux `console.log` sont désactivés par défaut ; `DEBUG_LOGS=true` les réactive.

### Changement de profil sans redémarrage des automates
- Une modification de profil (fréquence d'un point, action groupée du Studio, mise à jour du profil automatique) ne redémarre plus les automates qui l'utilisent. L'organ ne passe plus `monitored` à faux puis à vrai dans le graphe : un arrêt de l'organ pendant ce délai ne laisse plus un automate non supervisé.
- Le profil est appliqué à chaud : les intervalles de l'automate sont remplacés (un intervalle retiré du profil n'est plus lu) et seuls les points COV ajoutés ou retirés sont abonnés ou désabonnés, au lieu de tout désabonner puis réabonner.
- Les modifications rapprochées d'un même profil sont regroupées : une seule relecture du profil après 3 s sans nouvelle modification. `BACNET_PROFILE_CHANGE_DELAY_MS` règle ce délai (ms, 3000 par défaut, 0 = immédiat). Une modification reçue pendant la relecture en relance une.
- Le journal n'affiche plus le contenu complet du profil à chaque changement, seulement le nombre de points et d'intervalles.

### Supervision : plus d'automate perdu pendant une lecture
- À la fin de chaque cycle de lecture, la liste des automates de l'intervalle était remplacée par celle du début du cycle : un automate ajouté à cet intervalle pendant la lecture n'était plus jamais lu jusqu'au redémarrage de l'organ, et un automate arrêté pendant la lecture y revenait. La liste est maintenant réordonnée (réussis d'abord, échecs ensuite) sans perdre les ajouts ni réintroduire les retraits.
- Un intervalle remis en file pendant sa propre lecture n'est plus lu deux fois en parallèle : il est replanifié à la fin de la lecture en cours.
- Tests : `test/modules/SpinalMonitoring.test.cjs` (planificateur, application d'un profil, COV différentiel, regroupement des modifications).

### Profils automatiques sans famille
- Un profil créé automatiquement par l'organ n'a plus de fréquence par famille : ses intervalles valent `{"inputs":0,"outputs":0,"values":0,"others":0}`. Tous les objets de l'automate sont dans le profil (liaison BIM), mais aucun n'est supervisé tant qu'on ne le choisit pas dans le Studio (réglage point par point, `intervalOverride`). Les objets découverts plus tard ne sont pas supervisés non plus.
- Les profils automatiques déjà créés gardent les intervalles enregistrés dans leur `info.autoIntervals`.
- Pour rétablir des fréquences par famille : `BACNET_AUTO_PROFILE_INTERVALS={"inputs":60000,"outputs":60000,"values":300000,"others":0}` (ancien défaut).

### Profil automatique partagé
- Un profil automatique créé pour un automate (`info.sourceDevice`) peut être lié à d'autres automates depuis le Studio. L'organ ne le met plus à jour d'après ces autres automates : il est traité comme un profil manuel, sinon les objets que seul l'automate d'origine possède seraient retirés de la supervision.

### Profil automatique : COV et réglage point par point
- Les intervalles « COV » sont pris en charge. Le nœud d'intervalle a `IntervalTime = "COV"`, et l'objet est supervisé par abonnement COV via `SpinalMonitoring`. Avant ce correctif, un intervalle COV était pris pour « non supervisé » lors des mises à jour du profil.
- Un objet réglé point par point dans le Studio (`info.intervalOverride` : `"COV"`, `"0"` ou des ms) garde ce réglage lors des mises à jour automatiques. Les autres objets suivent l'intervalle de leur famille.

### Profil automatique (`SpinalAutoProfile`)
- Après chaque lecture d'objets réussie ou ignorée (révision inchangée, etc.), l'organ crée le profil de l'automate s'il n'en a pas. Il le crée à partir des endpoints, sous le contexte `deviceProfileContext`, avec la structure du plugin « device profile ». Il le lie ensuite à l'automate avec `LinkBmsDeviceService.linkProfilToBmsDevice`, comme « Link to profile » : la liaison BIM est donc conservée. Si ce service échoue, l'organ pose seulement la relation `hasBacnetProfile`.
- Un profil automatique (`info.autoProfile`) déjà lié est mis à jour :
  - les nouveaux objets sont ajoutés, et l'automate est relié de nouveau au profil pour lier les nouveaux points ;
  - les noms sont mis à jour ;
  - chaque objet est placé dans l'intervalle de sa famille (`info.autoIntervals`) ;
  - les objets disparus passent en « Not Monitored » avec `info.absent = true`, mais restent dans le profil pour garder les liens BIM.
- La date de modification du profil est mise à jour, donc la supervision en cours prend la modification en compte.
- Un profil lié à la main n'est jamais modifié.
- Nouvelle étape `profile` publiée pendant cette mise à jour. Un échec est journalisé et ne fait pas échouer la lecture.
- `BACNET_AUTO_PROFILE=false` désactive la fonction.
- `BACNET_AUTO_PROFILE_INTERVALS` change les intervalles par défaut, en JSON, ms, 0 = non supervisé. Par défaut : aucune famille supervisée (voir « Profils automatiques sans famille »).
- Fonctionnalité annoncée à l'assistant : `bacnetFeatures` contient `autoProfile`.

### Lecture des objets en lot (`SpinalObjectReader`)
- La file série (un automate à la fois) est remplacée par une file parallèle : `BACNET_OBJECT_READ_CONCURRENCY` automates à la fois (4 par défaut). Les automates MS/TP derrière un même routeur (même IP, SADR renseigné) sont lus un par un.
- Un automate en échec est relancé une fois, en fin de file, en lecture élément par élément avec un délai de 30 min. L'erreur n'est publiée qu'après cette relance (étape `retry` entre-temps).
- **Modes** (attribut `mode` de la demande) :
  - `force` : toujours relire. C'est le défaut, et le comportement des anciennes interfaces.
  - `missing` : lire uniquement les automates sans point.
  - `changed` : lire si l'automate n'a pas de point, ou si sa `Database_Revision` (propriété 155) a changé.
- Un automate ignoré passe en `success`, avec l'étape `skipped` et `skipReason` (`hasPoints`, `unchanged` ou `noRevision`). Après une lecture, `info.databaseRevision` et `info.objectsReadAt` sont mémorisés sur le nœud de l'automate.
- Étape `queued` à la prise en charge, et battement de cœur (`heartbeat`, toutes les 30 s) sur les demandes en attente ou en cours.
- L'organ annonce `bacnetFeatures = "objectReadQueue,readModes,heartbeat"` dans son modèle : l'assistant sait ainsi qu'il peut déposer un lot entier.

- Retrait de l'assistant `spinal-bacnet-toolkit` : suppression de `SpinalToolkitBridge`, de la dépendance optionnelle et des variables `BACNET_TOOLKIT_*`. Le panneau Studio « Assistant d'intégration BACnet » passe désormais uniquement par les modèles du Hub.
- Au démarrage, l'organ retire l'attribut `bacnetAssistant` qu'avaient publié les versions précédentes.

### Correction : « Lire les objets » qui tournait à l'infini
- La lecture d'Object_List n'est plus forcée en mode fragmenté (`useFragment = true`, laissé en TODO). La liste est lue en une fois, et le service bascule de lui-même sur la lecture élément par élément si l'automate refuse. Voir aussi le correctif de `spinal-bacnet-service`.
- `bindAllBacnetValues` retraitait toutes les demandes à chaque ajout dans la liste. Une demande en attente était remise en file (automate relu plusieurs fois). Une demande en cours passait en erreur puis était supprimée pendant que sa lecture continuait. Chaque demande n'est désormais prise en charge qu'une fois, et elle est retirée du graphe 60 s après sa fin.
- L'étape (`stage` : `objectList`, `objectDetail`, `graph`) et l'avancement sont publiés dans le `SpinalBacnetValueModel`.

### Communication avec spinal-bacnet-service
- Délai par méthode, transmis au service : 15 min pour les lectures d'inventaire, 2 min pour les lectures de supervision, 30 s pour une écriture, 15 s pour un ping. Le délai de découverte est proportionnel au nombre de cibles.
- Surveillance d'activité : sans progression ni battement de cœur du service pendant 60 s (`BACNET_SERVICE_STALL_TIMEOUT_MS`), la requête est abandonnée et annulée côté service.
- Coupure du service : les requêtes en cours échouent aussitôt (au lieu d'attendre 5 min). Les lectures sans effet de bord sont renvoyées une fois après la reconnexion (30 s maximum).
- Poignée de main au démarrage et à chaque reconnexion. Un service ancien (protocole 1) est signalé dans les journaux et reste utilisable avec le délai fixe historique de 5 min.
- Les options `onProgress` et `timeoutMs` sont ajoutées à `_getDeviceObjectList`, `_getObjectDetail` et `discoverDevices`. `getServiceInfo()` et `getServiceHealth()` sont ajoutés.
- Nécessite `spinal-bacnet-service` avec le protocole 2 pour l'échéance, la progression et l'annulation. La copie de `node_modules` était en 1.2.0.
- Nouveau test `test/modules/bacnetServiceCommunication.test.cjs` contre un vrai processus de service et des automates simulés. 22 tests sur 22.

## 3.6.0 — 2026-12-15

### Corrections
- **COV** : `SpinalCov.itemMonitored` est indexé par IP + deviceId. Avant, plusieurs automates MS/TP derrière un même routeur s'écrasaient et leurs COV n'étaient plus appliquées.
- **Supervision** : la boucle de `SpinalMonitoring` ne bloque plus. Un intervalle lent (automates hors ligne, timeouts) ne gèle plus les autres intervalles.

### Nouveautés
- **Assistant d'intégration BACnet** (`spinal-bacnet-toolkit`), démarré par l'organ si `BACNET_TOOLKIT_PORT` est défini. Il offre découverte rapide, inventaire, supervision de test, pilotage et rapport de commissioning, avec son propre socket UDP (47809).
- L'adresse de l'assistant est publiée dans le modèle de l'organ (attribut `bacnetAssistant`), sans le jeton. Le panneau Studio s'y connecte tout seul.
- Nécessite `spinal-bacnet-service` ≥ 1.3.0 pour les correctifs COV, découverte et écriture.
