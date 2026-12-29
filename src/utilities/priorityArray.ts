/*
 * Lecture du tableau de priorités de pilotage d'un objet commandable (Priority_Array, propriété 87)
 * et de sa valeur de repli (Relinquish_Default, propriété 104).
 * Le résultat est renvoyé au Studio dans la demande de pilotage, sans rien écrire sur l'automate.
 */

export const PROP_PRIORITY_ARRAY = 87;
export const PROP_RELINQUISH_DEFAULT = 104;
/** BACnet application tag NULL : priorité libre */
const TAG_NULL = 0;

export type PriorityValue = number | string | boolean | null;

export interface PrioritySlot {
	priority: number;
	value: PriorityValue;
}

export interface PriorityArrayResult {
	slots: PrioritySlot[];
	/** priorité la plus forte (plus petit numéro) occupée, null si toutes sont libres */
	activePriority: number | null;
	/** valeur appliquée quand toutes les priorités sont libres ; null si illisible */
	relinquishDefault: PriorityValue;
	readAt: number;
}

/** Demande de lecture déposée par le Studio dans un SpinalPilotModel (pas d'objectId au premier niveau : un ancien organ la refuse sans écrire) */
export interface IPriorityReadRequest {
	read: {
		kind: "priorityArray";
		address: string;
		SADR?: any;
		deviceId?: number;
		objectId: { type: number; instance: number };
	};
}

/**
 * Demande de relâchement d'une priorité (écriture de NULL à cette priorité) déposée par le Studio ;
 * même forme sans objectId au premier niveau, pour qu'un ancien organ la refuse sans écrire.
 */
export interface IPriorityReleaseRequest {
	release: {
		kind: "priority";
		address: string;
		SADR?: any;
		deviceId?: number;
		objectId: { type: number; instance: number };
		priority: number;
	};
}

/** capacité annoncée par un service BACnet qui écrit bien NULL (et non 0) pour relâcher une priorité */
export const RELEASE_CAPABILITY = "releasePriority";

export function isPriorityReleaseRequest(request: any): request is IPriorityReleaseRequest {
	return !!request && typeof request === "object" && !!request.release && request.release.kind === "priority";
}

/** priorité relâchable : 1…16 sauf 6 (Minimum On/Off, gérée par l'automate) */
export function isReleasablePriority(priority: unknown): priority is number {
	return Number.isInteger(priority) && (priority as number) >= 1 && (priority as number) <= 16 && priority !== 6;
}

export function isPriorityReadRequest(request: any): request is IPriorityReadRequest {
	return !!request && typeof request === "object" && !!request.read && request.read.kind === "priorityArray";
}

function scalar(entry: any): PriorityValue {
	if (entry === undefined || entry === null) return null;
	if (typeof entry !== "object") return entry;
	if (entry.type === TAG_NULL) return null;
	let value = entry.value;
	while (value && typeof value === "object" && "value" in value) value = value.value;
	if (value === undefined) return null;
	if (value !== null && typeof value === "object") return JSON.stringify(value);
	return value;
}

/** Données brutes de readProperty (bacstack : { values: [{ type, value }] }) → 16 priorités */
export function formatPriorityArray(raw: any, relinquishRaw?: any, readAt: number = Date.now()): PriorityArrayResult {
	const values: any[] = Array.isArray(raw?.values) ? raw.values : [];
	const slots: PrioritySlot[] = Array.from({ length: 16 }, (_, i) => ({ priority: i + 1, value: scalar(values[i]) }));
	const active = slots.find((s) => s.value !== null);
	const relinquishValues: any[] = Array.isArray(relinquishRaw?.values) ? relinquishRaw.values : [];
	return {
		slots,
		activePriority: active ? active.priority : null,
		relinquishDefault: relinquishValues.length ? scalar(relinquishValues[0]) : null,
		readAt,
	};
}
