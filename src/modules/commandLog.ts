/*
 * Journal des commandes envoyées par l'organ : qui, quoi, quand, à quelle priorité, avec quel résultat.
 *
 * Conservé dans le modèle de l'organ (attribut JSON `commandLog`), donc visible de tous les postes du Studio et
 * gardé après un redémarrage. Limité aux MAX_ENTRIES dernières commandes ; les écritures dans le Hub sont
 * regroupées (une rafale de commandes n'envoie pas le journal à chaque fois).
 * `user` est le nom transmis par le Studio ; une commande déposée par un autre programme n'en a pas.
 */
export const COMMAND_LOG_ATTR = "commandLog";
const MAX_ENTRIES = 300;
const SAVE_DELAY_MS = 2000;

/** write : écriture ; release : relâchement ; timed : commande temporaire ; autoRelease : fin de commande temporaire ; test : analyse complète */
export type CommandAction = "write" | "release" | "timed" | "autoRelease" | "test";

export interface CommandMeta {
	user?: string;
	pointName?: string;
	deviceName?: string;
}

export interface CommandEntry extends CommandMeta {
	at: number;
	action: CommandAction;
	address: string;
	deviceId?: number;
	type: number;
	instance: number;
	value?: any;
	priority?: number;
	/** commande temporaire : heure de relâchement prévue */
	until?: number;
	ok: boolean;
	error?: string;
}

export function parseJsonList<T>(json: unknown): T[] {
	try {
		const list = JSON.parse(String(json || "[]"));
		return Array.isArray(list) ? list.filter((e) => e && typeof e === "object") : [];
	} catch {
		return [];
	}
}

const text = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim().slice(0, 120) : undefined);

/** informations d'affichage jointes à une demande (jamais transmises à l'automate) */
export function metaOf(request: any): CommandMeta {
	const meta = request?.meta || {};
	const result: CommandMeta = {};
	for (const key of ["user", "pointName", "deviceName"] as const) {
		const value = text(meta[key]);
		if (value) result[key] = value;
	}
	return result;
}

/** liste bornée gardée dans un attribut JSON du modèle de l'organ, écrite par paquets */
export class BoundedLog<T> {
	private model: any = null;
	protected entries: T[] = [];
	private timer: NodeJS.Timeout | null = null;

	constructor(
		private readonly attribute: string,
		private readonly saveDelayMs = SAVE_DELAY_MS,
		private readonly maxEntries = MAX_ENTRIES,
	) {}

	/** branché au démarrage : reprend le journal déjà enregistré */
	public start(organModel: any): void {
		this.model = organModel;
		const attr = organModel?.[this.attribute];
		const saved = parseJsonList<T>(attr && typeof attr.get === "function" ? attr.get() : "[]");
		this.entries = [...saved, ...this.entries].slice(-this.maxEntries);
	}

	public list(): T[] {
		return this.entries.slice();
	}

	protected push(entry: T): void {
		this.entries.push(entry);
		if (this.entries.length > this.maxEntries) this.entries.splice(0, this.entries.length - this.maxEntries);
		if (!this.timer && this.model) {
			this.timer = setTimeout(() => this.flush(), this.saveDelayMs);
			this.timer.unref?.();
		}
	}

	/** écrit tout de suite (arrêt de l'organ) */
	public flush(): void {
		if (this.timer) clearTimeout(this.timer);
		const pending = !!this.timer;
		this.timer = null;
		if (!this.model || !pending) return;
		setJsonAttr(this.model, this.attribute, this.entries);
	}
}

export class CommandLog extends BoundedLog<CommandEntry> {
	constructor(saveDelayMs?: number, maxEntries?: number) {
		super(COMMAND_LOG_ATTR, saveDelayMs, maxEntries);
	}

	public record(target: { address: string; deviceId?: number; objectId: { type: any; instance: any } }, details: Omit<CommandEntry, "at" | "address" | "deviceId" | "type" | "instance"> & { at?: number }): void {
		const entry: CommandEntry = { at: Date.now(), address: target.address, deviceId: target.deviceId, type: Number(target.objectId?.type), instance: Number(target.objectId?.instance), ...details };
		if (entry.error) entry.error = String(entry.error).slice(0, 200);
		this.push(entry);
	}
}

export function setJsonAttr(model: any, name: string, value: unknown): void {
	const json = JSON.stringify(value);
	const attr = model?.[name];
	if (attr && typeof attr.set === "function") attr.set(json);
	else if (typeof model?.add_attr === "function") model.add_attr({ [name]: json });
}

export const commandLog = new CommandLog();
