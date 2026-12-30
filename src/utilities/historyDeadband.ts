/*
 * Seuil de variation de l'historique (« bande morte »), réglé automate par automate depuis le Studio
 * (attribut `historyDeadband` de son modèle de supervision). Appliqué aux seules valeurs analogiques, en mode
 * « Sur changement » : une valeur n'est enregistrée que si elle s'écarte assez de la dernière valeur enregistrée.
 *   "0.5" : écart absolu, dans l'unité du point ;  "2%" : écart relatif à la dernière valeur enregistrée.
 * Absent, vide ou 0 : tout changement est enregistré (comportement par défaut).
 */
export const DEADBAND_ATTR = "historyDeadband";

export interface Deadband {
	value: number;
	relative: boolean;
}

/** AI, AO, AV, Integer Value, Large Analog Value, Positive Integer Value */
const ANALOG_TYPES = [0, 1, 2, 45, 46, 48];

export function isAnalogType(type: unknown): boolean {
	return type !== null && type !== undefined && type !== "" && ANALOG_TYPES.includes(Number(type));
}

export function parseDeadband(raw: unknown): Deadband | null {
	const match = /^\s*(\d+(?:[.,]\d+)?)\s*(%?)\s*$/.exec(String(raw ?? ""));
	if (!match) return null;
	const value = Number(match[1].replace(",", "."));
	return value > 0 ? { value, relative: match[2] === "%" } : null;
}

export function readListenerDeadband(listener: any): Deadband | null {
	const attr = listener?.[DEADBAND_ATTR];
	return parseDeadband(attr && typeof attr.get === "function" ? attr.get() : null);
}

export function exceedsDeadband(last: number, next: number, deadband: Deadband): boolean {
	const delta = Math.abs(next - last);
	if (delta === 0) return false;
	const threshold = deadband.relative ? (deadband.value / 100) * Math.abs(last) : deadband.value;
	return delta >= threshold - 1e-9 * Math.max(1, threshold);
}

/** dernière valeur enregistrée dans l'historique, par point (en mémoire : inconnue après un redémarrage) */
const lastSaved = new WeakMap<object, number>();

/** Faut-il enregistrer ce changement ? `previous` : valeur du graphe avant la mise à jour. */
export function shouldSaveChange(endpoint: object, previous: unknown, next: unknown, deadband: Deadband | null): boolean {
	const changed = previous != next;
	const value = Number(next);
	if (!deadband || !Number.isFinite(value)) return changed;
	const last = lastSaved.get(endpoint);
	if (last === undefined) {
		lastSaved.set(endpoint, value); // première valeur vue : référence
		return changed;
	}
	if (!exceedsDeadband(last, value, deadband)) return false;
	lastSaved.set(endpoint, value);
	return true;
}
