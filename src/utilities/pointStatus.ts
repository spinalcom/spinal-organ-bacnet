/*
 * État réel des points (Status_Flags, Reliability) et libellés des états (State_Text, Active_Text, Inactive_Text).
 *
 * L'état est lu à la demande du Studio et n'est pas enregistré : il change sans que l'organ le sache.
 * Les libellés, eux, ne changent pas : ils sont enregistrés sur le point (`info.stateLabels`, JSON valeur → libellé,
 * par exemple {"0":"Arrêt","1":"Marche"}).
 */
import { SpinalNode } from "spinal-model-graph";
import { IDevice } from "../Interfaces";

export const POINT_STATUS_CAPABILITY = "pointStatus";
/** le service sait lire Present_Value avec l'état */
export const POINT_VALUES_CAPABILITY = "pointValues";
export const STATE_LABELS_ATTR = "stateLabels";
const MAX_OBJECTS = 100;

export interface PointStatus {
	type: number;
	instance: number;
	flags?: { inAlarm: boolean; fault: boolean; overridden: boolean; outOfService: boolean };
	reliability?: number;
	/** Present_Value, lue avec l'état sur demande */
	value?: boolean | string | number;
	stateText?: string[];
	activeText?: string;
	inactiveText?: string;
	error?: string;
}

export interface IPointStatusRequest {
	read: { kind: "pointStatus"; address: string; SADR?: any; deviceId?: number; objects: { type: number; instance: number }[]; texts?: boolean; values?: boolean };
}

export function isPointStatusRequest(request: any): request is IPointStatusRequest {
	return !!request && typeof request === "object" && !!request.read && request.read.kind === "pointStatus" && Array.isArray(request.read.objects);
}

/** libellés d'un point, ou null s'il n'en a pas (textes vides ignorés) */
export function labelsOf(status: Pick<PointStatus, "stateText" | "activeText" | "inactiveText">): Record<string, string> | null {
	const labels: Record<string, string> = {};
	const add = (key: number, label?: string) => {
		const clean = String(label ?? "").trim();
		if (clean) labels[key] = clean;
	};
	(status.stateText || []).forEach((label, i) => add(i + 1, label)); // l'état 1 est le premier libellé
	add(0, status.inactiveText);
	add(1, status.stateText ? status.stateText[0] : status.activeText);
	return Object.keys(labels).length ? labels : null;
}

type StatusReader = (device: any, objects: { type: number; instance: number }[], texts: boolean, values?: boolean) => Promise<PointStatus[]>;

export async function readPointStatus({ read }: IPointStatusRequest, reader: StatusReader): Promise<{ points: (PointStatus & { labels?: Record<string, string> })[]; readAt: number }> {
	if (read.objects.length > MAX_OBJECTS) throw new Error(`trop d'objets dans une demande (${MAX_OBJECTS} au plus)`);
	const objects = read.objects.map(({ type, instance }) => ({ type: Number(type), instance: Number(instance) }));
	const list = await reader({ address: read.address, SADR: read.SADR, deviceId: read.deviceId }, objects, !!read.texts, !!read.values);
	const points = list.map(({ stateText, activeText, inactiveText, ...status }) => {
		const labels = labelsOf({ stateText, activeText, inactiveText });
		return labels ? { ...status, labels } : status;
	});
	return { points, readAt: Date.now() };
}

/** types d'objets ayant des libellés d'états : BI, BO, BV, MSI, MSO, MSV */
const LABELLED_TYPES = [3, 4, 5, 13, 14, 19];
const LABEL_CHUNK = 50;

/**
 * Lit et enregistre les libellés des points tout ou rien et multi-états d'un automate (à la suite d'une lecture
 * de ses objets). `endpoints` : clé `${type}_${instance}` → nœud. Rend le nombre de points étiquetés.
 */
export async function saveStateLabels(device: IDevice, endpoints: { [key: string]: SpinalNode }, reader: StatusReader, setAttr: (model: any, name: string, value: any) => void): Promise<number> {
	const objects = Object.keys(endpoints)
		.map((key) => key.split("_").map(Number))
		.filter(([type, instance]) => LABELLED_TYPES.includes(type) && Number.isInteger(instance))
		.map(([type, instance]) => ({ type, instance }));
	let saved = 0;
	for (let i = 0; i < objects.length; i += LABEL_CHUNK) {
		for (const status of await reader(device, objects.slice(i, i + LABEL_CHUNK), true)) {
			const labels = labelsOf(status);
			const node = endpoints[`${status.type}_${status.instance}`];
			if (!labels || !node) continue;
			setAttr(node.info, STATE_LABELS_ATTR, JSON.stringify(labels));
			saved++;
		}
	}
	return saved;
}
