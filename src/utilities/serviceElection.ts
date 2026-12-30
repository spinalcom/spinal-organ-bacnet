/*
 * Un seul service BACnet par machine, sans installation à part (mode « auto ») :
 * le premier organ qui démarre héberge le service ; les suivants s'y connectent.
 *
 * Le verrou est le port IPC du service (TCP, 127.0.0.1:47810 par défaut) : un port TCP n'est ouvert que par
 * un seul programme, le système départage deux organs qui démarrent en même temps. Un service installé à part
 * reste prioritaire : il tient déjà le port. Si l'organ hôte s'arrête, les autres perdent la connexion,
 * et l'un d'eux reprend le service (relève).
 */
import * as net from "net";

export type ServiceMode = "auto" | "client";
export type ServiceRole = "hosted" | "external";

/** cet organ héberge-t-il le service BACnet en ce moment ? (arrêt propre, page de santé) */
export const serviceHosting = { here: false };

/**
 * `LAUNCH_OWN_BACNET_SERVICE` : `false` / `0` / `client` = toujours se connecter à un service existant ;
 * vide, `auto`, `true` ou `1` = mode « auto » (héberger le service si aucun n'écoute).
 */
export function serviceModeOf(value?: string): ServiceMode {
	const v = String(value ?? "").trim().toLowerCase();
	return ["0", "false", "no", "non", "client", "off"].includes(v) ? "client" : "auto";
}

/** délai avant de reprendre le service d'un organ hôte disparu (ms) ; laisse un service installé à part redémarrer */
export function takeoverDelayOf(value?: string): number {
	const n = Number.parseInt(String(value ?? ""), 10);
	return Number.isInteger(n) && n >= 0 ? n : 5000;
}

/** un programme écoute-t-il sur ce port TCP local ? */
export function portIsListening(port: number, host = "127.0.0.1", timeoutMs = 1000): Promise<boolean> {
	return new Promise((resolve) => {
		const socket = net.connect({ port, host });
		const done = (listening: boolean) => {
			clearTimeout(timer);
			socket.removeAllListeners();
			socket.destroy();
			resolve(listening);
		};
		const timer = setTimeout(() => done(false), timeoutMs);
		socket.once("connect", () => done(true));
		socket.once("error", () => done(false));
	});
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Tente d'héberger le service. « taken » si un autre programme tient déjà le port, ou a gagné la course :
 * le lancement échoue, ou (ancien service qui ne signale pas l'échec) ne se termine pas dans le délai.
 */
export async function tryHostService(port: number, launch: (port: number) => Promise<unknown>, launchTimeoutMs = 10000): Promise<"hosted" | "taken"> {
	if (await portIsListening(port)) return "taken";
	let timer: NodeJS.Timeout | undefined;
	try {
		await Promise.race([
			Promise.resolve().then(() => launch(port)),
			new Promise((_, reject) => (timer = setTimeout(() => reject(new Error("launch timeout")), launchTimeoutMs))),
		]);
		return "hosted";
	} catch (error) {
		return "taken";
	} finally {
		clearTimeout(timer);
	}
}

export interface EnsureServiceOptions {
	/** début de l'attente (coupure) : la reprise n'est tentée qu'après `takeoverDelayMs` */
	since?: number;
	takeoverDelayMs?: number;
	pollMs?: number;
	launchTimeoutMs?: number;
	log?: (message: string) => void;
}

/**
 * Attend qu'un service écoute sur le port, ou l'héberge : immédiatement au démarrage (délai 0),
 * après `takeoverDelayMs` lors d'une coupure. Renvoie le rôle de cet organ.
 */
export async function ensureServiceAvailable(port: number, launch: (port: number) => Promise<unknown>, options: EnsureServiceOptions = {}): Promise<ServiceRole> {
	const { since = Date.now(), takeoverDelayMs = 0, pollMs = 1000, launchTimeoutMs = 10000, log = () => undefined } = options;
	let warned = false;
	for (;;) {
		if (await portIsListening(port)) return "external";
		if (Date.now() - since >= takeoverDelayMs) {
			if ((await tryHostService(port, launch, launchTimeoutMs)) === "hosted") return "hosted";
			if (await portIsListening(port)) return "external"; // un autre organ a gagné
			if (!warned) log(`[bacnet service] impossible d'héberger le service sur le port ${port}, nouvel essai…`);
			warned = true;
		}
		await sleep(pollMs);
	}
}
