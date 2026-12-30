/*
 * Commandes temporaires : une valeur est écrite à une priorité, puis l'organ relâche cette priorité (NULL)
 * au bout de la durée demandée, même si le Studio est fermé.
 *
 * - L'échéance est enregistrée dans le modèle de l'organ (attribut JSON `timedReleases`) AVANT l'écriture :
 *   un organ redémarré entre-temps relâche quand même.
 * - La priorité n'est relâchée que si elle contient encore la valeur écrite : si quelqu'un l'a changée,
 *   sa valeur est laissée en place.
 * - Une nouvelle commande ou un relâchement manuel sur le même objet et la même priorité annule l'échéance.
 * - Automate injoignable à l'échéance : nouvel essai (30 s, puis de plus en plus espacé, 5 min au plus).
 */
import { PriorityArrayResult, PriorityValue, isReleasablePriority } from "../utilities/priorityArray";
import { sameValue } from "../utilities/commissioningTests";
import { CommandLog, CommandMeta, commandLog, parseJsonList, setJsonAttr } from "./commandLog";

export const TIMED_RELEASES_ATTR = "timedReleases";
export const MIN_DURATION_S = 60;
export const MAX_DURATION_S = 7 * 24 * 3600;
const RETRY_MS = [30_000, 60_000, 120_000, 300_000];

export interface CommandTarget {
	address: string;
	SADR?: any;
	deviceId?: number;
	objectId: { type: number; instance: number };
	priority: number;
}

export interface TimedRelease extends CommandTarget, CommandMeta {
	value: PriorityValue;
	releaseAt: number;
}

/** Demande déposée par le Studio ; pas d'objectId au premier niveau : un ancien organ la refuse sans écrire */
export interface ITimedWriteRequest {
	timed: CommandTarget & { kind: "write"; value: PriorityValue; durationS: number };
	meta?: CommandMeta;
}

export function isTimedWriteRequest(request: any): request is ITimedWriteRequest {
	return !!request && typeof request === "object" && !!request.timed && request.timed.kind === "write";
}

export interface TimedReleaseDeps {
	readPriorityArray: (address: string, sadr: any, objectId: any) => Promise<PriorityArrayResult>;
	write: (request: any) => Promise<any>;
	canRelease: () => boolean;
	/** relecture de la valeur supervisée après un relâchement */
	refresh?: (request: any) => void;
}

export function targetKey(target: { address: string; SADR?: any; deviceId?: number; objectId?: { type: any; instance: any }; priority?: any }): string {
	return `${target.deviceId ?? target.address}|${target.objectId?.type}:${target.objectId?.instance}|${Number(target.priority) || 16}`;
}

/** exécute les actions d'une même clé l'une après l'autre (commande et relâchement automatique ne se croisent pas) */
export class KeyedLock {
	private readonly tails = new Map<string, Promise<unknown>>();
	public run<T>(key: string, action: () => Promise<T>): Promise<T> {
		const previous = this.tails.get(key) || Promise.resolve();
		const next = previous.catch(() => undefined).then(action);
		this.tails.set(key, next);
		const clear = () => {
			if (this.tails.get(key) === next) this.tails.delete(key);
		};
		next.then(clear, clear);
		return next;
	}
}

export class TimedReleases {
	public readonly lock = new KeyedLock();
	private model: any = null;
	private readonly items = new Map<string, { entry: TimedRelease; timer?: NodeJS.Timeout; attempts: number }>();

	constructor(
		private readonly deps: TimedReleaseDeps,
		private readonly log: CommandLog = commandLog,
		private readonly retryMs: number[] = RETRY_MS,
		private readonly minDurationS: number = MIN_DURATION_S,
	) {}

	/** branché au démarrage (service BACnet connecté) : reprend les échéances enregistrées, même dépassées */
	public start(organModel: any): void {
		this.model = organModel;
		const attr = organModel?.[TIMED_RELEASES_ATTR];
		const saved = parseJsonList<TimedRelease>(attr && typeof attr.get === "function" ? attr.get() : "[]");
		for (const entry of saved) {
			if (!entry.objectId || !entry.address || !Number.isFinite(entry.releaseAt)) continue;
			const key = targetKey(entry);
			if (!this.items.has(key)) this.schedule(key, entry);
		}
		if (this.items.size) console.log(`[timed release] ${this.items.size} commande(s) temporaire(s) à relâcher`);
	}

	public stop(): void {
		for (const item of this.items.values()) if (item.timer) clearTimeout(item.timer);
		this.items.clear();
	}

	public list(): TimedRelease[] {
		return Array.from(this.items.values(), (item) => item.entry).sort((a, b) => a.releaseAt - b.releaseAt);
	}

	/** écrit la valeur et programme le relâchement ; lève une erreur sans rien écrire si le relâchement n'est pas possible */
	public async write(request: ITimedWriteRequest, meta: CommandMeta = {}): Promise<{ array: PriorityArrayResult; releaseAt: number }> {
		const { kind, durationS, value, ...target } = request.timed;
		const seconds = Number(durationS);
		if (!isReleasablePriority(target.priority)) throw new Error(`priorité ${target.priority} non relâchable`);
		if (!Number.isFinite(seconds) || seconds < this.minDurationS || seconds > MAX_DURATION_S) throw new Error(`durée invalide (${durationS} s) : entre 1 minute et 7 jours`);
		if (value === null || value === undefined || value === "") throw new Error("valeur absente");
		if (!this.deps.canRelease()) throw new Error("service BACnet trop ancien pour relâcher une priorité : mettez-le à jour");

		const key = targetKey(target);
		return this.lock.run(key, async () => {
			// objet sans tableau de priorités : on ne pourrait jamais le relâcher, donc on n'écrit pas
			await this.deps.readPriorityArray(target.address, target.SADR, target.objectId);
			const previous = this.items.get(key);
			const entry: TimedRelease = { ...target, ...meta, value, releaseAt: Date.now() + seconds * 1000 };
			this.schedule(key, entry);
			this.save();
			try {
				await this.deps.write({ ...target, value });
			} catch (error) {
				// refusée : l'échéance précédente (valeur encore en place) reprend
				if (previous) this.schedule(key, previous.entry);
				else this.remove(key);
				this.save();
				throw error;
			}
			const array = await this.deps.readPriorityArray(target.address, target.SADR, target.objectId);
			return { array, releaseAt: entry.releaseAt };
		});
	}

	/** commande ou relâchement manuel sur cette priorité : l'échéance automatique n'a plus lieu d'être */
	public cancel(target: { address: string; deviceId?: number; objectId: { type: any; instance: any }; priority?: any }): boolean {
		const key = targetKey(target);
		if (!this.items.has(key)) return false;
		this.remove(key);
		this.save();
		return true;
	}

	private remove(key: string): void {
		const item = this.items.get(key);
		if (item?.timer) clearTimeout(item.timer);
		this.items.delete(key);
	}

	private save(): void {
		if (this.model) setJsonAttr(this.model, TIMED_RELEASES_ATTR, this.list());
	}

	private schedule(key: string, entry: TimedRelease, delay = Math.max(0, entry.releaseAt - Date.now()), attempts = 0): void {
		this.remove(key);
		const item: { entry: TimedRelease; timer?: NodeJS.Timeout; attempts: number } = { entry, attempts };
		item.timer = setTimeout(() => void this.release(key, entry), delay);
		item.timer.unref?.();
		this.items.set(key, item);
	}

	private release(key: string, entry: TimedRelease): Promise<void> {
		return this.lock.run(key, async () => {
			const item = this.items.get(key);
			if (!item || item.entry !== entry) return; // annulée ou remplacée pendant l'attente
			const { value, releaseAt, user, pointName, deviceName, ...target } = entry;
			const meta: CommandMeta = { user, pointName, deviceName };
			const label = `${target.address} ${target.objectId.type}:${target.objectId.instance} P${target.priority}`;
			try {
				if (!this.deps.canRelease()) throw new Error("service BACnet trop ancien pour relâcher une priorité");
				const array = await this.deps.readPriorityArray(target.address, target.SADR, target.objectId);
				const slot = array.slots.find((s) => s.priority === target.priority);
				const current = slot ? slot.value : null;
				if (current !== null && sameValue(current, value)) {
					const request = { ...target, value: 0, release: true };
					await this.deps.write(request);
					this.log.record(target, { action: "autoRelease", priority: target.priority, ok: true, ...meta });
					console.log(`[timed release] ${label} relâchée`);
					this.deps.refresh?.(request);
				} else if (current !== null) {
					this.log.record(target, { action: "autoRelease", priority: target.priority, value: current, ok: false, error: `valeur changée entre-temps (${current}) : laissée en place`, ...meta });
				}
				if (this.items.get(key) !== item) return;
				this.remove(key);
				this.save();
			} catch (error: any) {
				if (this.items.get(key) !== item) return;
				const delay = this.retryMs[Math.min(item.attempts, this.retryMs.length - 1)];
				if (item.attempts === 0) {
					console.error(`[timed release] ${label} non relâchée : ${error?.message || error} ; nouvel essai jusqu'au retour de l'automate`);
					this.log.record(target, { action: "autoRelease", priority: target.priority, ok: false, error: `${error?.message || error} (nouveaux essais automatiques)`, ...meta });
				}
				this.schedule(key, entry, delay, item.attempts + 1);
			}
		});
	}
}
