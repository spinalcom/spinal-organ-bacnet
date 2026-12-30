import { IObjectId } from "../Interfaces";

/** attribut posé sur le nœud de l'automate (`info.missingPoints`, JSON), lu par l'assistant du Studio */
export const MISSING_POINTS_ATTR = "missingPoints";
/** au-delà, seul le total est exact */
const MAX_LISTED = 200;

/** unread : l'automate n'a rien répondu ; noName : objet lu mais sans nom ; notCreated : refusé par le graphe */
export type MissingReason = "unread" | "noName" | "notCreated";
export interface IMissingPoint {
	type: number;
	instance: number;
	reason: MissingReason;
}
export interface IMissingPoints {
	at: number;
	total: number;
	items: IMissingPoint[];
}

const keyOf = (type: any, instance: any) => `${type}_${instance}`;

export function parseMissingPoints(raw: any): IMissingPoints | null {
	try {
		const parsed = typeof raw === "string" && raw ? JSON.parse(raw) : null;
		return parsed && Array.isArray(parsed.items) ? parsed : null;
	} catch (error) {
		return null;
	}
}

/** objets annoncés par l'automate (`requested`) mais absents du graphe (`existing` : clés « type_instance ») */
export function findMissingPoints(requested: IObjectId[], details: any[], existing: { [key: string]: any }): IMissingPoint[] {
	const read = new Map<string, any>(details.map((detail) => [keyOf(detail.typeId, detail.instance), detail]));
	const missing = new Map<string, IMissingPoint>();
	for (const { type, instance } of requested) {
		const key = keyOf(type, instance);
		if (existing[key]) continue;
		const detail = read.get(key);
		const named = String(detail?.name || detail?.object_name || "").trim() !== "";
		missing.set(key, { type: Number(type), instance: Number(instance), reason: !detail ? "unread" : named ? "notCreated" : "noName" });
	}
	return Array.from(missing.values());
}

/** Valeur de l'attribut ("" si rien ne manque). Les types non relus cette fois gardent leur dernier constat. */
export function serializeMissingPoints(missing: IMissingPoint[], typesRead: number[], previous: any, existing: { [key: string]: any }, now = Date.now()): string {
	const read = new Set(typesRead.map(Number));
	const kept = (parseMissingPoints(previous)?.items || []).filter((item) => !read.has(Number(item.type)) && !existing[keyOf(item.type, item.instance)]);
	const items = [...missing, ...kept];
	return items.length === 0 ? "" : JSON.stringify({ at: now, total: items.length, items: items.slice(0, MAX_LISTED) });
}
