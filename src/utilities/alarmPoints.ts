/*
 * Reconnaissance des points d'alarme, d'après leur nom, et de leur état.
 * Mêmes règles que l'assistant du Studio (alarms.js) : à modifier aux deux endroits.
 */
const BINARY_INPUT = 3;
const BINARY_VALUE = 5;
const ALARM_WORDS = new Set(["alarm", "alarms", "alarme", "alarmes", "defaut", "defauts", "def", "fault", "faults", "failure", "panne", "trip", "tripped"]);
/** acquittements, et réglages d'une alarme (valeurs binaires) : pas des alarmes */
const ACK_WORDS = new Set(["reset", "ack", "acquit", "acquittement", "rearmement"]);
const SETTING_WORDS = new Set(["function", "fonction", "inhibition", "inhib", "enable", "mode", "test", "cde", "commande", "set"]);
const SUMMARY = /\balarm group\b|^[a-z] alarm active$|\bsynthese\b/;
const NORMAL_LABEL = /^(normal|ok|sans defaut|pas de defaut|pas d'alarme|no alarm|no fault|inactive?|inactif)\b/;

const clean = (text: unknown) =>
	String(text ?? "")
		.normalize("NFD")
		.replace(/[\u0300-\u036f]/g, "")
		.toLowerCase();
const words = (text: unknown) =>
	clean(text)
		.split(/[^a-z0-9']+/)
		.filter(Boolean);

/** entrée, sortie ou valeur tout ou rien */
export const isBinaryType = (type: string | number) => [3, 4, 5].includes(Number(type));
export const isAlarmType = (type: string | number) => Number(type) === BINARY_INPUT || Number(type) === BINARY_VALUE;

/** `name` : nom du point, ou sa description s'il n'en a pas */
export function isAlarmPoint(type: string | number, name: string): boolean {
	if (!isAlarmType(type)) return false;
	const list = words(name);
	if (!list.some((w) => ALARM_WORDS.has(w)) || list.some((w) => ACK_WORDS.has(w))) return false;
	return Number(type) === BINARY_INPUT || !list.some((w) => SETTING_WORDS.has(w));
}

/** alarme de synthèse (« Active alarm group 6 ») : répète une alarme détaillée */
export const isSummaryAlarm = (name: string) => SUMMARY.test(words(name).join(" "));

/** alarme active ? undefined si la valeur ne le dit pas (point en erreur, jamais lu) */
export function alarmState(value: unknown, stateLabels?: string): boolean | undefined {
	const text = String(value ?? "").toLowerCase();
	const on = value === true || ["1", "true", "active"].includes(text);
	if (!on && !(value === false || ["0", "false", "inactive"].includes(text))) return undefined;
	let label = "";
	try {
		label = JSON.parse(stateLabels || "{}")?.["1"] || "";
	} catch {
		/* libellés illisibles : 1 = alarme */
	}
	return NORMAL_LABEL.test(clean(label)) ? !on : on;
}
