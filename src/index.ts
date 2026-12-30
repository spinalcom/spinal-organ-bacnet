/*
 * Copyright 2022 SpinalCom - www.spinalcom.com
 *
 * This file is part of SpinalCore.
 *
 * Please read all of the following terms and conditions
 * of the Free Software license Agreement ("Agreement")
 * carefully.
 *
 * This Agreement is a legally binding contract between
 * the Licensee (as defined below) and SpinalCom that
 * sets forth the terms and conditions that govern your
 * use of the Program. By installing and/or using the
 * Program, you agree to abide by all the terms and
 * conditions stated or referenced herein.
 *
 * If you do not agree to abide by these terms and
 * conditions, do not demonstrate your acceptance and do
 * not install or use the Program.
 * You should have received a copy of the license along
 * with this file. If not, see
 * <http://resources.spinalcom.com/licenses.pdf>.
 */

require("json5/lib/register");

import { configureLogging } from "./utilities/debugLog";
import { FileSystem, spinalCore } from "spinal-core-connectorjs_type";
import { unansweredWatch } from "./modules/UnansweredTargets";
import { BACNET_ORGAN_TYPE, SpinalOrganConfigModel } from "spinal-model-bacnet";
import { SpinalConnectorService } from "spinal-connector-service";
import { GetPm2Instance, bindAllModels, restartProcessById } from "./utilities/Functions";

import ConfigFile from "spinal-lib-organ-monitoring";
import * as nodePath from "path";
import BacnetUtilities from "./utilities/BacnetUtilities";
import * as bacnetService from "spinal-bacnet-service";
import { clearOrgan } from "./utilities/clearOrgan";

import { getConfig } from "./config";
import { DigitalTwinNotFoundError, loadDigitalTwin, registerOrganInNetworkContext, registrationSettings } from "./utilities/organRegistration";
import { ensureServiceAvailable, serviceHosting, serviceModeOf, takeoverDelayOf } from "./utilities/serviceElection";
import { commandLog } from "./modules/commandLog";
import { eventLog } from "./modules/eventLog";
import { timedReleases } from "./modules/SpinalPilot";
import { createShutdown } from "./utilities/shutdown";

const { launchBacnetService, SERVICE_NAME } = bacnetService;
/** avant de quitter sur une erreur au démarrage : pm2 relance l'organ, sans boucle serrée */
const STARTUP_ERROR_EXIT_DELAY_MS = 10_000;

configureLogging();

const shutdown = createShutdown({
	before: [() => BacnetUtilities.prepareShutdown(), () => timedReleases.stop(), () => commandLog.flush(), () => eventLog.flush()],
	stopService: async (timeoutMs) => {
		// absent d'une copie plus ancienne du service : il s'arrête alors avec le processus, comme avant
		const stop = (bacnetService as any).stopBacnetService;
		return serviceHosting.here && typeof stop === "function" ? stop(timeoutMs) : undefined;
	},
});
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));

// const { protocol, host, port, userId, password, path, name } = config.spinalConnector;

//// Load environment variables for the organ configuration
const { protocol, host, port, userId, password, path, name } = getConfig()?.spinalConnector;

// Délai de regroupement des changements avant leur envoi au Hub (250 ms par défaut dans la bibliothèque) :
// plus court, une commande est confirmée plus vite, au prix de plus de requêtes vers le Hub.
const hubChangeDelay = Number(process.env.HUB_CHANGE_DELAY_MS);
if (hubChangeDelay > 0) Object.assign(FileSystem, { change_delay: hubChangeDelay, change_max_delay: Math.min(1000, hubChangeDelay * 4) });

const url = `${protocol}://${userId}:${password}@${host}:${port}/`;
const connect = spinalCore.connect(url);

const organInfo = {
	name: name,
	type: BACNET_ORGAN_TYPE,
	path: nodePath.normalize(`${path as string}/${name}`),
	model: new SpinalOrganConfigModel(name, BACNET_ORGAN_TYPE),
};

const spinalConnectorService = SpinalConnectorService.getInstance();

spinalConnectorService
	.initialize(connect, organInfo)
	.then(async ({ alreadyExists, node: organModel }) => {
		await organModel.initializeModelsList(); // initialize the list of models in the organ

		const message = alreadyExists ? "organ found !" : "organ not found, creating new organ !";
		console.log("[thenCallback] ", message);

		if (alreadyExists) {
			const { valid, message } = await organModel.checkOrganDataValidity();
			if (!valid) {
				const clear = process.env.CLEAR_ORGAN_IF_NOT_COMPATIBLE == "1" || process.env.CLEAR_ORGAN_IF_NOT_COMPATIBLE == "true";

				// if the organ is not compatible and the clear flag is not set, throw an error
				if (!clear) throw new Error(message);

				await clearOrgan(organModel as SpinalOrganConfigModel);
			}
		}

		// inscription automatique de l'organ dans son contexte réseau (comme « Add Organ » dans le Studio)
		const { digitalTwinPath, contextName } = registrationSettings();
		const graph = await loadDigitalTwin(connect, digitalTwinPath); // jumeau introuvable : l'organ s'arrête
		try {
			const { contextCreated, linked } = await registerOrganInNetworkContext(graph, organModel, contextName);
			const what = linked ? "organ inscrit" : "organ déjà inscrit";
			console.log(`[registration] ${what} dans le contexte « ${contextName} »${contextCreated ? " (contexte créé)" : ""}`);
		} catch (error) {
			console.error(`[registration] ${error.message || error}`);
		}

		const bacnetServicePort = process.env.BACNET_SERVICE_PORT?.trim() || "47810";
		const serverServiceName = SERVICE_NAME;

		// mode « auto » (par défaut) : un seul service BACnet par machine, hébergé par le premier organ qui démarre
		if (serviceModeOf(process.env.LAUNCH_OWN_BACNET_SERVICE) === "auto") {
			const servicePort = Number(bacnetServicePort);
			const launch = (p: number) => launchBacnetService(p, serverServiceName);
			const role = await ensureServiceAvailable(servicePort, launch, { log: console.warn });
			serviceHosting.here = role === "hosted";
			console.log(
				role === "hosted"
					? `[bacnet service] service BACnet hébergé par cet organ (port ${servicePort}) : les autres organs de la machine s'y connectent`
					: `[bacnet service] connecté au service BACnet déjà présent sur la machine (port ${servicePort})`,
			);
			// relève : si l'organ hôte s'arrête, l'un des organs restants reprend le service
			const takeoverDelayMs = takeoverDelayOf(process.env.BACNET_SERVICE_TAKEOVER_DELAY_MS);
			BacnetUtilities.setBeforeReconnect(async (since) => {
				const newRole = await ensureServiceAvailable(servicePort, launch, { since, takeoverDelayMs, log: console.warn });
				serviceHosting.here = newRole === "hosted";
				if (newRole === "hosted") console.log(`[bacnet service] relève : service BACnet repris par cet organ (port ${servicePort})`);
			});
		}

		const clientServiceName = process.env.ORGAN_NAME || `spinal-organ-bacnet_${Date.now()}`;
		await BacnetUtilities.initAndConnect(clientServiceName, serverServiceName, Number(bacnetServicePort)); // initialize and connect to the bacnet server
		// API health : utile, mais son échec n'empêche pas l'organ de fonctionner
		try {
			await ConfigFile.init(connect, name, host, protocol, Number(port));
		} catch (error) {
			console.error(`[startup] suivi de l'état de l'organ indisponible : ${error?.message || error}`);
		}

		const pm2_instance = await GetPm2Instance(name).catch((error) => {
			console.error(`[startup] pm2 injoignable, redémarrage depuis le Studio indisponible : ${error?.message || error}`);
			return undefined;
		});
		const pm2_id = (pm2_instance as any)?.pm_id;

		// if it is running by pm2, bind the restart function to restart the process
		// (0 est un identifiant valide : celui du premier programme lancé par pm2)
		if (pm2_id !== undefined && pm2_id !== null) {
			organModel.restart?.set(false);

			organModel.restart.bind(() => {
				if (!organModel.restart?.get()) return;
				restartProcessById(pm2_id);
			});
		}

		commandLog.start(organModel); // avant les commandes : reprend le journal enregistré
		eventLog.start(organModel); // avant la supervision : alarmes et automates perdus
		bindAllModels(organModel as SpinalOrganConfigModel);
		timedReleases.start(organModel); // commandes temporaires à relâcher, même échues pendant l'arrêt
		unansweredWatch.start(organModel); // IP de découverte sans réponse : resondées périodiquement

		// l'ancien assistant HTTP (spinal-bacnet-toolkit) publiait son adresse dans le modèle : on la retire
		if ((organModel as any).bacnetAssistant) (organModel as any).rem_attr("bacnetAssistant");
	})
	.catch((err) => {
		if (err instanceof DigitalTwinNotFoundError) {
			console.error(`[startup] ${err.message} Arrêt de l'organ.`);
			process.exit(1);
		}
		// avant : l'organ restait en marche sans rien faire ; il s'arrête pour que pm2 le relance
		console.error(`[startup] erreur au démarrage, arrêt de l'organ dans ${STARTUP_ERROR_EXIT_DELAY_MS / 1000} s`, err);
		setTimeout(() => process.exit(1), STARTUP_ERROR_EXIT_DELAY_MS);
	});
