/*
 * Tests de l'analyse complète de commissioning, déposés par le Studio dans un SpinalPilotModel :
 *
 *  - lecture en direct de Present_Value (`{ read: { kind: "presentValue", … } }`) : rien n'est écrit ;
 *  - test d'écriture non intrusif (`{ test: { kind: "writeCheck", … } }`) : la valeur actuelle de l'objet est
 *    réécrite en priorité 16, vérifiée dans le tableau de priorités, puis la priorité 16 est relâchée.
 *    L'équipement ne change pas d'état. Le test n'est pas fait si la priorité 16 est déjà occupée
 *    (on écraserait puis effacerait la valeur de quelqu'un d'autre) ou si la valeur actuelle est illisible.
 *    La priorité 16 est toujours relâchée dès qu'une écriture a été tentée, même si la vérification échoue.
 *
 * Pas d'objectId au premier niveau des demandes : un ancien organ les refuse sans rien écrire.
 * Logique pure (dépendances injectées) : testée sans automate.
 */
import type { PriorityArrayResult, PriorityValue } from "./priorityArray";

export const PROP_PRESENT_VALUE = 85;
export const TEST_PRIORITY = 16;
/** fonctionnalités annoncées au Studio (attribut bacnetFeatures de l'organ) */
export const COMMISSIONING_FEATURES = ["liveRead", "writeCheck"];

interface ObjectRef {
	address: string;
	SADR?: any;
	deviceId?: number;
	objectId: { type: number; instance: number };
}
export interface IPresentValueReadRequest {
	read: ObjectRef & { kind: "presentValue" };
}
export interface IWriteCheckRequest {
	test: ObjectRef & { kind: "writeCheck" };
}

export function isPresentValueReadRequest(request: any): request is IPresentValueReadRequest {
	return !!request && typeof request === "object" && !!request.read && request.read.kind === "presentValue";
}
export function isWriteCheckRequest(request: any): request is IWriteCheckRequest {
	return !!request && typeof request === "object" && !!request.test && request.test.kind === "writeCheck";
}

const TAG_NULL = 0;
function scalar(raw: any): PriorityValue {
	const entry = Array.isArray(raw?.values) ? raw.values[0] : raw;
	if (entry === undefined || entry === null) return null;
	if (typeof entry !== "object") return entry;
	if (entry.type === TAG_NULL) return null;
	let value = entry.value;
	while (value && typeof value === "object" && "value" in value) value = value.value;
	if (value === undefined) return null;
	if (value !== null && typeof value === "object") return JSON.stringify(value);
	return value;
}

const message = (error: any) => String(error?.message || error || "erreur inconnue");

/* -------------------------------------------------------- lecture en direct */

export interface LiveReadResult {
	value?: PriorityValue;
	ms?: number;
	error?: string;
	/** non lu : une lecture précédente sur le même automate a échoué (on ne bloque pas la file de pilotage) */
	skipped?: boolean;
}

export async function readPresentValues(
	requests: IPresentValueReadRequest[],
	deps: { readProperty: (address: string, sadr: any, objectId: any, property: number) => Promise<any>; now?: () => number },
): Promise<LiveReadResult[]> {
	const now = deps.now || Date.now;
	const unreachable = new Set<string>();
	const results: LiveReadResult[] = [];
	for (const { read } of requests) {
		const key = `${read.address}|${JSON.stringify(read.SADR || null)}`;
		if (unreachable.has(key)) {
			results.push({ skipped: true, error: "non lu : automate sans réponse à une lecture précédente" });
			continue;
		}
		const t0 = now();
		try {
			const raw = await deps.readProperty(read.address, read.SADR, read.objectId, PROP_PRESENT_VALUE);
			results.push({ value: scalar(raw), ms: now() - t0 });
		} catch (error) {
			unreachable.add(key);
			results.push({ error: message(error), ms: now() - t0 });
		}
	}
	return results;
}

/* ----------------------------------------------- test d'écriture non intrusif */

export interface WriteCheckResult {
	status: "ok" | "failed" | "skipped";
	reason: string;
	value?: PriorityValue;
	/** priorité active avant le test (null : valeur de repli) */
	activePriority?: number | null;
	/** priorité 16 bien relâchée à la fin (false : à vérifier sur l'automate) */
	released?: boolean;
	ms?: number;
}

export function sameValue(a: PriorityValue, b: PriorityValue): boolean {
	if (a === b) return true;
	const x = Number(a);
	const y = Number(b);
	if (typeof a === "boolean" || typeof b === "boolean") return Number(a) === Number(b);
	return Number.isFinite(x) && Number.isFinite(y) && Math.abs(x - y) <= 1e-3 * Math.max(1, Math.abs(x));
}

/** valeur appliquée par l'objet : priorité active, sinon valeur de repli */
export function effectiveValue(array: PriorityArrayResult): PriorityValue {
	if (array.activePriority !== null) {
		const slot = array.slots.find((s) => s.priority === array.activePriority);
		return slot ? slot.value : null;
	}
	return array.relinquishDefault;
}

export async function writeCheck(
	test: IWriteCheckRequest["test"],
	deps: {
		readPriorityArray: (address: string, sadr: any, objectId: any) => Promise<PriorityArrayResult>;
		write: (request: any) => Promise<any>;
		canRelease: boolean;
		now?: () => number;
	},
): Promise<WriteCheckResult> {
	const now = deps.now || Date.now;
	const t0 = now();
	const done = (r: WriteCheckResult): WriteCheckResult => ({ ...r, ms: now() - t0 });
	if (!deps.canRelease) return done({ status: "skipped", reason: "service BACnet trop ancien pour relâcher une priorité : test non réalisé" });

	let before: PriorityArrayResult;
	try {
		before = await deps.readPriorityArray(test.address, test.SADR, test.objectId);
	} catch (error) {
		return done({ status: "skipped", reason: `tableau de priorités illisible (objet non commandable ?) : ${message(error)}` });
	}
	const p16 = before.slots.find((s) => s.priority === TEST_PRIORITY);
	if (p16 && p16.value !== null) return done({ status: "skipped", reason: `priorité 16 déjà occupée (valeur ${p16.value}) : test non réalisé pour ne pas l'écraser`, activePriority: before.activePriority });
	const value = effectiveValue(before);
	if (value === null || value === undefined || value === "") return done({ status: "skipped", reason: "valeur actuelle illisible : test non réalisé", activePriority: before.activePriority });

	const target = { address: test.address, SADR: test.SADR, deviceId: test.deviceId, objectId: test.objectId, priority: TEST_PRIORITY };
	let status: WriteCheckResult["status"] = "failed";
	let reason = "";
	let released = false;
	try {
		await deps.write({ ...target, value });
		const after = await deps.readPriorityArray(test.address, test.SADR, test.objectId);
		const written = after.slots.find((s) => s.priority === TEST_PRIORITY);
		if (written && written.value !== null && sameValue(written.value, value)) {
			status = "ok";
			reason = before.activePriority !== null && before.activePriority < TEST_PRIORITY ? `écriture acceptée (masquée par la priorité ${before.activePriority}, sans effet)` : "écriture acceptée et relue";
		} else reason = written && written.value !== null ? `valeur relue différente (${written.value} au lieu de ${value})` : "écriture acceptée mais absente du tableau de priorités";
	} catch (error) {
		reason = `écriture refusée : ${message(error)}`;
	} finally {
		// toujours relâcher : la priorité 16 était libre avant le test
		try {
			await deps.write({ ...target, value: 0, release: true });
			const final = await deps.readPriorityArray(test.address, test.SADR, test.objectId);
			const slot = final.slots.find((s) => s.priority === TEST_PRIORITY);
			released = !slot || slot.value === null;
		} catch (error) {
			released = false;
		}
	}
	if (!released) {
		status = "failed";
		reason = `${reason ? reason + " ; " : ""}priorité 16 non relâchée : à relâcher depuis la fiche du point`;
	}
	return done({ status, reason, value, activePriority: before.activePriority, released });
}
