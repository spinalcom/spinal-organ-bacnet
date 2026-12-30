/*
 * Journal des événements constatés par la supervision : alarmes apparues ou disparues, automates perdus ou revenus.
 *
 * Écrit dans le log de l'organ (console.warn : console.log est coupé hors DEBUG_LOGS) et gardé dans son modèle
 * (attribut JSON `eventLog`, MAX_ENTRIES dernières entrées) pour l'assistant du Studio.
 * Seuls les points supervisés sont vus, à leur fréquence de lecture près, et seulement quand l'organ tourne.
 */
import { BoundedLog } from "./commandLog";
import { alarmState, isAlarmPoint, isSummaryAlarm } from "../utilities/alarmPoints";
import { STATE_LABELS_ATTR } from "../utilities/pointStatus";

export const EVENT_LOG_ATTR = "eventLog";
/** lectures de suite sans réponse avant de déclarer un automate perdu : un paquet perdu ne suffit pas */
export const LOST_AFTER_FAILURES = 3;
/** erreurs du service BACnet ou de sa liaison : elles ne disent rien de l'automate */
const SERVICE_ERRORS = new Set(["disconnected", "timeout", "stalled"]);

export type EventKind = "alarmOn" | "alarmOff" | "deviceLost" | "deviceBack";

export interface EventEntry {
	at: number;
	kind: EventKind;
	deviceId?: number;
	deviceName?: string;
	address?: string;
	type?: number;
	instance?: number;
	pointName?: string;
	/** alarme de synthèse : répète une alarme détaillée */
	summary?: boolean;
	/** fin d'alarme, retour d'un automate : heure du début, si elle est dans le journal */
	since?: number;
	error?: string;
}

type Device = { address?: string; deviceId?: string | number; name?: string } | undefined;

const MESSAGES: Record<EventKind, string> = { alarmOn: "ALARME apparue", alarmOff: "alarme disparue", deviceLost: "automate PERDU", deviceBack: "automate de nouveau joignable" };
const START_OF: Partial<Record<EventKind, EventKind>> = { alarmOff: "alarmOn", deviceBack: "deviceLost" };
const keyOf = (device: NonNullable<Device>) => `${device.address}|${device.deviceId}`;
const attr = (node: any, name: string) => String(node?.info?.[name]?.get?.() ?? "");
const duration = (ms: number) => {
	const min = Math.round(ms / 60000);
	return min < 1 ? "moins d'une minute" : min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${min % 60} min`;
};

export class EventLog extends BoundedLog<EventEntry> {
	/** dernier état connu de chaque alarme : le graphe peut être mis à jour par d'autres (relecture, Studio) */
	private readonly alarms = new WeakMap<object, boolean>();
	private readonly failures = new Map<string, number>();
	private readonly lost = new Set<string>();

	constructor(saveDelayMs?: number, maxEntries?: number) {
		super(EVENT_LOG_ATTR, saveDelayMs, maxEntries);
	}

	/** reprend le journal : un automate perdu avant l'arrêt n'est pas annoncé une seconde fois */
	public start(organModel: any): void {
		super.start(organModel);
		for (const e of this.entries) {
			if (e.kind === "deviceLost") this.lost.add(keyOf(e));
			else if (e.kind === "deviceBack") this.lost.delete(keyOf(e));
		}
	}

	/** valeur lue d'un point tout ou rien ; `previous` : valeur du graphe avant cette lecture */
	public pointRead(device: Device, child: { id: string | number; type: string | number; currentValue: any }, node: any, previous: any): void {
		try {
			const name = String(node.getName().get() || "") || attr(node, "description");
			if (!device || !isAlarmPoint(child.type, name)) return;
			const labels = attr(node, STATE_LABELS_ATTR);
			const on = alarmState(child.currentValue, labels);
			if (on === undefined) return; // point en erreur : l'alarme n'a pas disparu
			const before = this.alarms.get(node) ?? alarmState(previous, labels) ?? false;
			this.alarms.set(node, on);
			if (on === before) return;
			this.add(on ? "alarmOn" : "alarmOff", device, { type: Number(child.type), instance: Number(child.id), pointName: name.slice(0, 120), ...(isSummaryAlarm(name) && { summary: true }) });
		} catch (error) {
			console.error("[eventLog]", error); // le journal ne doit jamais empêcher la mise à jour du point
		}
	}

	public deviceAnswered(device: Device): void {
		if (!device) return;
		const key = keyOf(device);
		this.failures.delete(key);
		if (this.lost.delete(key)) this.add("deviceBack", device);
	}

	public deviceFailed(device: Device, error?: any): void {
		if (!device || SERVICE_ERRORS.has(error?.code)) return;
		const key = keyOf(device);
		if (this.lost.has(key)) return;
		const count = (this.failures.get(key) || 0) + 1;
		this.failures.set(key, count);
		if (count < LOST_AFTER_FAILURES) return;
		this.failures.delete(key);
		this.lost.add(key);
		this.add("deviceLost", device, { error: String(error?.message || error || "").slice(0, 200) });
	}

	private add(kind: EventKind, device: NonNullable<Device>, details: Partial<EventEntry> = {}): void {
		const entry: EventEntry = { at: Date.now(), kind, deviceId: Number(device.deviceId), deviceName: device.name, address: device.address, ...details };
		const since = START_OF[kind] && this.startOf(entry, START_OF[kind]!);
		if (since) entry.since = since;
		this.push(entry);
		const point = entry.pointName ? ` : « ${entry.pointName} » (objet ${entry.type}:${entry.instance})` : "";
		console.warn(`[événement] ${new Date(entry.at).toISOString()} ${MESSAGES[kind]} - ${device.name || "sans nom"} #${device.deviceId} ${device.address}${point}${since ? ` après ${duration(entry.at - since)}` : ""}${entry.error ? ` (${entry.error})` : ""}`);
	}

	private startOf(entry: EventEntry, kind: EventKind): number | undefined {
		for (let i = this.entries.length - 1; i >= 0; i--) {
			const e = this.entries[i];
			if (e.kind === kind && e.deviceId === entry.deviceId && e.address === entry.address && e.type === entry.type && e.instance === entry.instance) return e.at;
		}
		return undefined;
	}
}

export const eventLog = new EventLog();
