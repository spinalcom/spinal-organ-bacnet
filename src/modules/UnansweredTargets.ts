/*
 * IP d'une découverte unicast qui n'ont pas répondu : mémorisées dans le modèle de l'organ (attribut
 * « unansweredTargets », JSON) pour le rapport de commissioning du Studio. Seules celles que l'intégrateur
 * a choisi de surveiller depuis le Studio (`watched`) sont resondées périodiquement (Who-Is unicast, sans
 * rien créer dans le graphe) ; `probeNow` demande une sonde immédiate. Une IP qui répond est marquée
 * « answered » : le Studio prévient l'utilisateur, qui crée l'automate par une découverte.
 *
 * Seules les adresses saisies une par une sont suivies : les plages et sous-réseaux (`range: true`) ne le sont pas.
 */
import BacnetUtilities from "../utilities/BacnetUtilities";

export const UNANSWERED_ATTR = "unansweredTargets";
const MAX_ENTRIES = 500;

export interface ProbeSettings {
	port: number;
	interface: string;
	apduTimeout: number;
	broadcastAddress: string;
}

export interface UnansweredTarget {
	/** adresse saisie (avec « :port » éventuel) */
	address: string;
	/** deviceId attendu, s'il a été saisi */
	deviceId?: number | "";
	network: string;
	settings: ProbeSettings;
	firstMissedAt: number;
	lastProbeAt: number;
	/** découvertes et sondes restées sans réponse */
	attempts: number;
	answered: null | { at: number; deviceId: number; name: string; vendorId?: number; address: string };
	/** surveillance demandée par l'intégrateur (Studio) : sans elle, l'IP n'est pas resondée */
	watched?: boolean;
	/** sonde immédiate demandée (mise à true par le Studio, remise à false par l'organ) */
	probeNow?: boolean;
}

export interface DiscoveryTarget {
	address?: string;
	deviceId?: number | string;
	process?: string;
	range?: boolean;
}

const host = (address: string) => String(address || "").trim().split(":")[0];

/** cibles unicast saisies une par une (ni BBMD, ni plage / sous-réseau) */
export function trackableTargets(targets: DiscoveryTarget[] = []): DiscoveryTarget[] {
	return targets.filter((t) => t && (!t.process || t.process === "unicast") && !t.range && String(t.address || "").trim());
}

function respondedHosts(devices: Array<{ address?: string }> = []): Set<string> {
	return new Set(devices.map((d) => host(String(d.address || ""))).filter(Boolean));
}

/**
 * Résultat d'une découverte unicast : les cibles muettes sont ajoutées (ou leur compteur augmente),
 * celles qui ont répondu sont retirées.
 */
export function mergeDiscovery(list: UnansweredTarget[], { targets, devices, network, settings, now = Date.now() }: { targets: DiscoveryTarget[]; devices: Array<{ address?: string }>; network: string; settings: ProbeSettings; now?: number }): UnansweredTarget[] {
	const tracked = trackableTargets(targets);
	const responded = respondedHosts(devices);
	const byAddress = new Map(list.map((e) => [e.address, e]));
	for (const t of tracked) {
		const address = String(t.address).trim();
		if (responded.has(host(address))) {
			byAddress.delete(address);
			continue;
		}
		const previous = byAddress.get(address);
		const deviceId = t.deviceId === undefined || t.deviceId === "" ? "" : Number(t.deviceId);
		byAddress.set(address, {
			address,
			deviceId,
			network,
			settings,
			firstMissedAt: previous && !previous.answered ? previous.firstMissedAt : now,
			lastProbeAt: now,
			attempts: previous && !previous.answered ? previous.attempts + 1 : 1,
			answered: null,
			watched: !!(previous && previous.watched),
			probeNow: false,
		});
	}
	return Array.from(byAddress.values())
		.sort((a, b) => b.lastProbeAt - a.lastProbeAt)
		.slice(0, MAX_ENTRIES);
}

/** cibles encore muettes */
export function pendingTargets(list: UnansweredTarget[]): UnansweredTarget[] {
	return list.filter((e) => !e.answered);
}

/** cibles muettes que l'intégrateur surveille (les seules resondées) */
export function watchedTargets(list: UnansweredTarget[]): UnansweredTarget[] {
	return list.filter((e) => !e.answered && e.watched);
}

/** Résultat d'une sonde : les cibles qui ont répondu sont marquées, les autres comptent une tentative de plus. */
export function applyProbe(list: UnansweredTarget[], probed: string[], devices: Array<{ address?: string; deviceId?: number; name?: string; vendorId?: number }>, now = Date.now()): { list: UnansweredTarget[]; answered: UnansweredTarget[] } {
	const probedSet = new Set(probed);
	const answered: UnansweredTarget[] = [];
	const next = list.map((e) => {
		if (e.answered || !probedSet.has(e.address)) return e;
		const device = devices.find((d) => host(String(d.address || "")) === host(e.address));
		if (!device) return { ...e, lastProbeAt: now, attempts: e.attempts + 1, probeNow: false };
		const done: UnansweredTarget = {
			...e,
			lastProbeAt: now,
			probeNow: false,
			answered: { at: now, deviceId: Number(device.deviceId), name: String(device.name || ""), vendorId: device.vendorId, address: String(device.address || e.address) },
		};
		answered.push(done);
		return done;
	});
	return { list: next, answered };
}

export function parseList(json: unknown): UnansweredTarget[] {
	try {
		const list = JSON.parse(String(json || "[]"));
		return Array.isArray(list) ? list.filter((e) => e && typeof e.address === "string") : [];
	} catch {
		return [];
	}
}

/* ------------------------------------------------------------------ suivi */

const PROBE_MS = (() => {
	const v = Number.parseInt(process.env.BACNET_UNANSWERED_PROBE_MS || "", 10);
	return Number.isFinite(v) && v >= 0 ? v : 5 * 60_000;
})();

class UnansweredWatch {
	private model: any = null;
	private timer: NodeJS.Timeout | null = null;
	private probing = false;
	private soon: NodeJS.Timeout | null = null;
	private binds: Array<() => void> = [];
	private attrBound = false;

	/** branché au démarrage de l'organ sur son modèle (SpinalOrganConfigModel) */
	public start(organModel: any, probeMs: number = PROBE_MS): void {
		this.stop();
		this.model = organModel;
		if (probeMs > 0) {
			this.timer = setInterval(() => void this.probe(), probeMs);
			this.timer.unref?.();
		}
		this.bindRequests();
	}

	public stop(): void {
		if (this.timer) clearInterval(this.timer);
		if (this.soon) clearTimeout(this.soon);
		this.timer = this.soon = null;
		this.binds.forEach((fn) => fn());
		this.binds = [];
		this.attrBound = false;
	}

	/** surveillance activée depuis le Studio (`probeNow`) : sonde sans attendre la prochaine période */
	private bindRequests(): void {
		const model = this.model;
		if (!model || typeof model.bind !== "function") return;
		const check = () => {
			this.attachAttr();
			if (this.read().some((e) => e.probeNow && e.watched && !e.answered)) this.probeSoon();
		};
		const p = model.bind(check, false);
		this.binds.push(() => model.unbind?.(p));
		this.attachAttr();
	}

	private attachAttr(): void {
		const attr = this.model?.[UNANSWERED_ATTR];
		if (this.attrBound || !attr || typeof attr.bind !== "function") return;
		this.attrBound = true;
		const p = attr.bind(() => {
			if (this.read().some((e) => e.probeNow && e.watched && !e.answered)) this.probeSoon();
		}, false);
		this.binds.push(() => attr.unbind?.(p));
	}

	private probeSoon(): void {
		if (this.soon) return;
		this.soon = setTimeout(() => {
			this.soon = null;
			void this.probe();
		}, 500);
		this.soon.unref?.();
	}

	public read(): UnansweredTarget[] {
		const attr = this.model?.[UNANSWERED_ATTR];
		return parseList(attr && typeof attr.get === "function" ? attr.get() : "[]");
	}

	private write(list: UnansweredTarget[]): void {
		if (!this.model) return;
		const json = JSON.stringify(list);
		const attr = this.model[UNANSWERED_ATTR];
		if (attr && typeof attr.set === "function") attr.set(json);
		else if (typeof this.model.add_attr === "function") this.model.add_attr({ [UNANSWERED_ATTR]: json });
	}

	/** appelé à la fin de chaque découverte (unicast) */
	public recordDiscovery(networkInfo: any, devices: Array<{ address?: string }>, network: string): void {
		if (!this.model || networkInfo?.mode !== "unicast") return;
		const settings: ProbeSettings = {
			port: Number(networkInfo.port) || 47808,
			interface: String(networkInfo.interface || ""),
			apduTimeout: Number(networkInfo.apduTimeout) || 3000,
			broadcastAddress: String(networkInfo.broadcastAddress || "255.255.255.255"),
		};
		const before = this.read();
		const next = mergeDiscovery(before, { targets: networkInfo.ips || [], devices, network, settings });
		const silent = pendingTargets(next).length;
		const watched = watchedTargets(next).length;
		if (silent) console.log(`[unanswered] ${silent} IP sans réponse (dont ${watched} surveillée(s), resondées toutes les ${Math.round(PROBE_MS / 1000)} s)`);
		this.write(next);
	}

	/** resonde les IP muettes (par réglages réseau) ; une sonde à la fois */
	public async probe(): Promise<UnansweredTarget[]> {
		if (this.probing || !this.model) return [];
		this.probing = true;
		const answeredAll: UnansweredTarget[] = [];
		try {
			const groups = new Map<string, UnansweredTarget[]>();
			for (const e of watchedTargets(this.read())) {
				const key = `${e.settings.port}|${e.settings.interface}|${e.settings.apduTimeout}`;
				groups.set(key, (groups.get(key) || []).concat([e]));
			}
			for (const entries of groups.values()) {
				const s = entries[0].settings;
				const networkInfo = { mode: "unicast", ...s, ips: entries.map((e) => ({ address: e.address, deviceId: e.deviceId, process: "unicast" })) };
				let devices: any[] = [];
				try {
					devices = (await BacnetUtilities.discoverDevices(networkInfo, { timeoutMs: 60_000 + Math.ceil(entries.length / 8) * s.apduTimeout * 3 })) || [];
				} catch {
					devices = [];
				}
				// relu juste avant l'écriture : le Studio a pu retirer des entrées entre-temps
				const { list, answered } = applyProbe(this.read(), entries.map((e) => e.address), devices);
				for (const e of answered) console.log(`[unanswered] ${e.address} répond maintenant : « ${e.answered?.name} » #${e.answered?.deviceId} (réseau ${e.network})`);
				answeredAll.push(...answered);
				this.write(list);
			}
		} finally {
			this.probing = false;
		}
		return answeredAll;
	}
}

export const unansweredWatch = new UnansweredWatch();
