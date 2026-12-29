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

import { FileSystem, spinalCore } from "spinal-core-connectorjs_type";
import { SpinalContext } from "spinal-model-graph";

/** chemin du jumeau numérique quand DIGITAL_TWIN_PATH n'est pas défini (celui des autres organs) */
export const DEFAULT_DIGITAL_TWIN_PATH = "/__users__/admin/Digital twin";
/** contexte réseau où l'organ s'inscrit quand NETWORK_CONTEXT_NAME n'est pas défini */
export const DEFAULT_NETWORK_CONTEXT_NAME = "Bacnet Network context";
/** type des contextes réseau du Studio (bouton « Add Organ ») */
export const NETWORK_CONTEXT_TYPE = "Network";

/** Jumeau numérique introuvable : l'organ s'arrête. */
export class DigitalTwinNotFoundError extends Error {
	constructor(path: string, reason?: string) {
		super(`Jumeau numérique introuvable à « ${path} »${reason ? ` (${reason})` : ""}. Vérifiez DIGITAL_TWIN_PATH dans le .env.`);
		this.name = "DigitalTwinNotFoundError";
	}
}

export function registrationSettings(env: NodeJS.ProcessEnv = process.env): { digitalTwinPath: string; contextName: string } {
	return {
		digitalTwinPath: env.DIGITAL_TWIN_PATH?.trim() || DEFAULT_DIGITAL_TWIN_PATH,
		contextName: env.NETWORK_CONTEXT_NAME?.trim() || DEFAULT_NETWORK_CONTEXT_NAME,
	};
}

/** Charge le graphe du jumeau numérique ; rejette avec DigitalTwinNotFoundError s'il n'existe pas. */
export function loadDigitalTwin(connect: FileSystem, path: string): Promise<any> {
	return new Promise((resolve, reject) => {
		spinalCore.load(
			connect,
			path,
			(graph: any) => {
				if (!graph || typeof graph.getContext !== "function") return reject(new DigitalTwinNotFoundError(path, "ce fichier n'est pas un graphe"));
				resolve(graph);
			},
			() => reject(new DigitalTwinNotFoundError(path)),
		);
	});
}

export type RegistrationResult = { context: any; contextCreated: boolean; linked: boolean };

/**
 * Inscrit l'organ dans le contexte réseau `contextName` du graphe, comme le bouton « Add Organ » du Studio.
 * - contexte absent : créé (type « Network ») ;
 * - organ déjà rattaché à ce contexte : rien n'est fait ; ses autres rattachements sont conservés ;
 * - contexte du même nom mais d'un autre type : erreur, aucun second contexte n'est créé.
 */
export async function registerOrganInNetworkContext(
	graph: any,
	organModel: any,
	contextName: string,
	createContext: (name: string) => any = (name) => new SpinalContext(name, NETWORK_CONTEXT_TYPE),
): Promise<RegistrationResult> {
	let context = await graph.getContext(contextName);
	let contextCreated = false;

	if (context) {
		const type = context.getType().get();
		if (type !== NETWORK_CONTEXT_TYPE) {
			throw new Error(`Le contexte « ${contextName} » existe déjà avec le type « ${type} » (attendu : « ${NETWORK_CONTEXT_TYPE} ») : l'organ n'y est pas inscrit. Changez NETWORK_CONTEXT_NAME.`);
		}
	} else {
		context = await graph.addContext(createContext(contextName));
		contextCreated = true;
	}

	const contextId = context.getId().get();
	if (organModel.isReferencedInContext(contextId)) return { context, contextCreated, linked: false };

	await organModel.linkOrganToContext(context);
	return { context, contextCreated, linked: true };
}
