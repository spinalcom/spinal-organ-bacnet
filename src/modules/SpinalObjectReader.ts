/*
 * Copyright 2026 SpinalCom - www.spinalcom.com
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

/*
 * Lecture des objets BACnet en lot (« Lire les objets » sur un ou plusieurs automates).
 *
 * Avant : une file série (un automate à la fois), alimentée une demande après l'autre par le navigateur,
 * qui devait rester ouvert. Maintenant l'interface dépose toutes les demandes d'un coup et l'organ :
 *  - en traite plusieurs en parallèle (BACNET_OBJECT_READ_CONCURRENCY, 4 par défaut), mais un seul à la
 *    fois par routeur MS/TP (même IP, SADR différent) : un bus MS/TP est lent et sature vite ;
 *  - saute les automates inutiles à relire selon le mode de la demande (attribut `mode`) :
 *      force   : toujours relire (défaut, et comportement des anciennes interfaces) ;
 *      missing : seulement les automates sans point dans le graphe ;
 *      changed : automates sans point, ou dont Database_Revision a changé depuis la dernière lecture ;
 *  - relance une fois un automate en échec, en fin de file, en lecture élément par élément et avec un délai long ;
 *  - publie un battement de cœur (`heartbeat`) sur les demandes en attente ou en cours, pour que l'interface
 *    distingue une longue file d'attente d'un organ arrêté.
 */
import { SpinalContext, SpinalNode } from "spinal-model-graph";
import { SpinalBacnetValueModel, BACNET_VALUES_STATE } from "spinal-model-bacnet";
import { SpinalBmsEndpoint, SpinalBmsEndpointGroup } from "spinal-model-bmsnetwork";
import { IDevice } from "../Interfaces";
import { BacnetUtilities } from "../utilities/BacnetUtilities";
import { MISSING_POINTS_ATTR, parseMissingPoints } from "../utilities/missingPoints";
import { SpinalDevice, reportValueModelProgress, setModelAttr } from "./SpinalDevice";
import { autoProfileEnabled, getProfileContext, linkProfileToDevice, syncDeviceProfile } from "./SpinalAutoProfile";
import { loadPtrValue } from "../utilities/Functions";
import { SpinalNetworkUtilities } from "../utilities/SpinalNetworkUtilities";
import { POINT_STATUS_CAPABILITY, saveStateLabels } from "../utilities/pointStatus";

export type ObjectReadMode = "force" | "missing" | "changed";
export type ObjectReadOutcome = "success" | "skipped" | "failed";

export interface ObjectReadJob {
	device: IDevice;
	node: SpinalNode;
	context: SpinalContext;
	model: SpinalBacnetValueModel;
	attempt: number;
}

export interface ObjectReadQueueOptions {
	concurrency?: number;
	maxAttempts?: number;
	heartbeatMs?: number;
}

/** Fonction de traitement d'une demande : `retry` vaut true pour la dernière tentative. */
export type ObjectReadRunner = (job: ObjectReadJob, attempt: { retry: boolean; final: boolean }) => Promise<ObjectReadOutcome>;

const DATABASE_REVISION = 155;
const DEVICE_OBJECT_TYPE = 8;
const RETRY_TIMEOUT_MS = 30 * 60 * 1000;

/** Clé de sérialisation : un automate IP, ou le routeur pour les automates MS/TP (SADR renseigné). */
export function readLockKey(device: IDevice): string {
	const sadr: any = (device as any)?.SADR;
	const hasSadr = sadr && typeof sadr === "object" && Object.keys(sadr).length > 0;
	return hasSadr ? `router:${device.address}` : `device:${device.address}|${device.deviceId}`;
}

export class ObjectReadQueue {
	private readonly waiting: ObjectReadJob[] = [];
	private readonly running = new Set<ObjectReadJob>();
	private readonly locks = new Set<string>();
	private readonly concurrency: number;
	private readonly maxAttempts: number;
	private heartbeatTimer: ReturnType<typeof setInterval> | null = null;

	constructor(
		private readonly runner: ObjectReadRunner,
		private readonly options: ObjectReadQueueOptions = {},
	) {
		this.concurrency = Math.max(1, options.concurrency ?? 4);
		this.maxAttempts = Math.max(1, options.maxAttempts ?? 2);
	}

	add(job: Omit<ObjectReadJob, "attempt">): void {
		const entry: ObjectReadJob = { ...job, attempt: 1 };
		reportValueModelProgress(entry.model, "queued", null);
		this.touch(entry);
		this.waiting.push(entry);
		this.ensureHeartbeat();
		this.pump();
	}

	stats() {
		return { waiting: this.waiting.length, running: this.running.size, locks: Array.from(this.locks) };
	}

	/** Promesse résolue quand la file est vide (tests). */
	idle(): Promise<void> {
		return new Promise((resolve) => {
			const check = () => (this.waiting.length === 0 && this.running.size === 0 ? resolve() : setTimeout(check, 20));
			check();
		});
	}

	private pump(): void {
		for (let i = 0; i < this.waiting.length && this.running.size < this.concurrency; ) {
			const job = this.waiting[i];
			const key = readLockKey(job.device);
			if (this.locks.has(key)) {
				i++;
				continue;
			}
			this.waiting.splice(i, 1);
			void this.run(job, key);
		}
	}

	private async run(job: ObjectReadJob, key: string): Promise<void> {
		this.running.add(job);
		this.locks.add(key);
		const final = job.attempt >= this.maxAttempts;

		let outcome: ObjectReadOutcome = "failed";
		try {
			outcome = await this.runner(job, { retry: job.attempt > 1, final });
		} catch (error) {
			console.error(`[ObjectReadQueue] [${job.device?.name}] unexpected error`, error);
		}

		this.running.delete(job);
		this.locks.delete(key);

		if (outcome === "failed") {
			if (!final) {
				// nouvelle tentative en fin de file : les autres automates passent d'abord
				job.attempt++;
				console.log(`[ObjectReadQueue] [${job.device?.name}] read failed, retry ${job.attempt}/${this.maxAttempts} queued`);
				job.model.changeState(BACNET_VALUES_STATE.wait);
				reportValueModelProgress(job.model, "retry", null);
				this.touch(job);
				this.waiting.push(job);
			} else if (job.model.state.get() !== BACNET_VALUES_STATE.error) {
				job.model.changeState(BACNET_VALUES_STATE.error);
			}
		}

		this.pump();
		if (this.waiting.length === 0 && this.running.size === 0) this.stopHeartbeat();
	}

	private touch(job: ObjectReadJob): void {
		try {
			setModelAttr(job.model, "heartbeat", Date.now());
		} catch (error) {
			/* modèle retiré du graphe entre-temps */
		}
	}

	private ensureHeartbeat(): void {
		if (this.heartbeatTimer) return;
		this.heartbeatTimer = setInterval(() => {
			for (const job of [...this.waiting, ...this.running]) this.touch(job);
		}, this.options.heartbeatMs ?? 30 * 1000);
		this.heartbeatTimer.unref?.();
	}

	private stopHeartbeat(): void {
		if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
		this.heartbeatTimer = null;
	}
}

/////////////////////////////////////////////////////////////////
//                  traitement d'une demande                   //
/////////////////////////////////////////////////////////////////

export function readModeOf(model: SpinalBacnetValueModel): ObjectReadMode {
	const mode = (model as any).mode?.get?.();
	return mode === "missing" || mode === "changed" ? mode : "force";
}

/** L'automate a-t-il au moins un point (endpoint) dans le graphe ? */
export async function deviceHasEndpoints(node: SpinalNode): Promise<boolean> {
	const groups = await node.getChildren([SpinalBmsEndpointGroup.relationName]);
	for (const group of groups) {
		const endpoints = await group.getChildren([SpinalBmsEndpoint.relationName]);
		if (endpoints.length > 0) return true;
	}
	const direct = await node.getChildren([SpinalBmsEndpoint.relationName]);
	return direct.length > 0;
}

/** Database_Revision de l'automate, ou null si la propriété est illisible / non supportée. */
export async function readDatabaseRevision(device: IDevice): Promise<number | null> {
	try {
		const objectId = { type: DEVICE_OBJECT_TYPE, instance: device.deviceId as number };
		const formatted: any = await BacnetUtilities._getPropertyValue(device.address as string, device.SADR, objectId, DATABASE_REVISION);
		const name = BacnetUtilities._getPropertyNameByCode(DATABASE_REVISION) || "database_revision";
		const value = Number(formatted?.[name]);
		return Number.isFinite(value) ? value : null;
	} catch (error) {
		return null;
	}
}

function storedRevision(node: SpinalNode): number | null {
	const value = (node.info as any).databaseRevision?.get?.();
	return typeof value === "number" ? value : null;
}

function hasMissingPoints(node: SpinalNode): boolean {
	return !!parseMissingPoints((node.info as any)[MISSING_POINTS_ATTR]?.get?.());
}

/**
 * Profil automatique : créé et lié s'il n'y en a pas, mis à jour sinon (voir SpinalAutoProfile).
 * Ne fait jamais échouer la lecture.
 */
export async function updateAutoProfile(job: ObjectReadJob): Promise<void> {
	if (!autoProfileEnabled()) return;
	const { node, context, model } = job;
	try {
		const graph = await loadPtrValue((model as any).graph);
		if (!graph) return;
		const result = await syncDeviceProfile(graph, node, async (profile) => linkProfileToDevice(context, node, profile, await getProfileContext(graph)));
		if (result.action === "created" || result.action === "updated") {
			console.log(`[auto profile] [${job.device?.name}] profil ${result.action === "created" ? "créé" : "mis à jour"} : +${result.added} objet(s), ${result.renamed} renommé(s), ${result.moved} intervalle(s) modifié(s)`);
		}
		if (result.profile) setModelAttr(model, "profileAction", result.action);
	} catch (error) {
		console.error(`[auto profile] [${job.device?.name}] mise à jour du profil impossible`, error);
	}
}

/** Libellés des états (Marche / Arrêt, Auto / Manuel…) lus après les objets. Ne fait jamais échouer la lecture. */
export async function updateStateLabels({ device, node }: ObjectReadJob): Promise<void> {
	if (!BacnetUtilities.getServiceInfo().capabilities.includes(POINT_STATUS_CAPABILITY)) return;
	try {
		const endpoints = await SpinalNetworkUtilities._getAllEndpointsInGraph(node);
		await saveStateLabels(device, endpoints, (d, objects, texts) => BacnetUtilities.getPointStatus(d, objects, texts), setModelAttr);
	} catch (error) {
		console.error(`[state labels] [${device?.name}] libellés non lus : ${(error as Error)?.message || error}`);
	}
}

async function skip(job: ObjectReadJob, reason: "hasPoints" | "unchanged" | "noRevision"): Promise<ObjectReadOutcome> {
	const { model } = job;
	await updateAutoProfile(job); // automate déjà lu mais peut-être encore sans profil
	setModelAttr(model, "skipReason", reason);
	reportValueModelProgress(model, "skipped", 100);
	model.changeState(BACNET_VALUES_STATE.success);
	return "skipped";
}

/**
 * Traite une demande : décide s'il faut lire (mode), lit, puis mémorise Database_Revision et la date
 * de lecture sur le nœud de l'automate (`info.databaseRevision`, `info.objectsReadAt`).
 */
export async function processObjectReadJob(job: ObjectReadJob, { retry, final }: { retry: boolean; final: boolean }): Promise<ObjectReadOutcome> {
	const { device, node, context, model } = job;
	const mode = readModeOf(model);
	let revision: number | null | undefined;

	if (!retry && mode !== "force" && (await deviceHasEndpoints(node))) {
		if (mode === "missing") return skip(job, "hasPoints");

		reportValueModelProgress(model, "revision", null);
		revision = await readDatabaseRevision(device);
		const previous = storedRevision(node);
		if (revision === null) return skip(job, "noRevision"); // révision non supportée : « forcer » pour relire
		// des variables manquent encore : l'automate est relu même s'il n'a pas changé
		if (previous !== null && previous === revision && !hasMissingPoints(node)) return skip(job, "unchanged");
	}

	const spinalDevice = new SpinalDevice(device);
	const ok = await spinalDevice.createDeviceItemList(context, node, model, {
		useFragment: retry,
		timeoutMs: retry ? RETRY_TIMEOUT_MS : undefined,
		markErrorOnFailure: final,
		beforeSuccess: async () => {
			await updateStateLabels(job);
			await updateAutoProfile(job);
		},
	});
	if (!ok) return "failed";

	try {
		if (revision === undefined) revision = await readDatabaseRevision(device);
		if (revision !== null) setModelAttr(node.info, "databaseRevision", revision);
		setModelAttr(node.info, "objectsReadAt", Date.now());
	} catch (error) {
		/* la mémorisation n'est qu'une optimisation pour les lectures suivantes */
	}
	return "success";
}

const envConcurrency = Number.parseInt(process.env.BACNET_OBJECT_READ_CONCURRENCY || "", 10);

export const objectReadQueue = new ObjectReadQueue(processObjectReadJob, {
	concurrency: Number.isInteger(envConcurrency) && envConcurrency > 0 ? envConcurrency : 4,
	maxAttempts: 2,
});

/** Fonctionnalités annoncées dans le modèle de l'organ, lues par l'assistant du Studio. */
export const OBJECT_READ_FEATURES = ["objectReadQueue", "readModes", "heartbeat", "autoProfile", "deviceIndicators"];
