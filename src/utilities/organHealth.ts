/*
 * Santé de l'organ, lue à la demande du Studio (onglet Organ) : versions, mémoire, files d'attente, service BACnet.
 */
import * as v8 from "node:v8";
import * as path from "node:path";

export interface IHealthRequest {
	read: { kind: "health" };
}

export function isHealthRequest(request: any): request is IHealthRequest {
	return !!request && typeof request === "object" && !!request.read && request.read.kind === "health";
}

export const ORGAN_VERSION: string = (() => {
	try {
		return require(path.resolve(__dirname, "../../package.json")).version;
	} catch {
		return "inconnue";
	}
})();

const mb = (bytes: number) => Math.round(bytes / (1024 * 1024));

export interface HealthSources {
	service: () => Promise<any>;
	serviceInfo: () => { protocol: number; version: string; capabilities: string[] };
	hostsService: () => boolean;
	monitoring: () => { devices: number; intervals: number };
	objectReads: () => { waiting: number; running: number };
	timedReleases: () => number;
}

export async function collectHealth(sources: HealthSources) {
	const memory = process.memoryUsage();
	const info = sources.serviceInfo();
	let service: any = { version: info.version, protocol: info.protocol, capabilities: info.capabilities, hostedHere: sources.hostsService() };
	const t0 = Date.now();
	try {
		service = { ...service, ...(await sources.service()), ok: true, responseMs: Date.now() - t0 };
	} catch (error: any) {
		service = { ...service, ok: false, error: String(error?.message || error) };
	}
	return {
		readAt: Date.now(),
		organ: {
			version: ORGAN_VERSION,
			node: process.version,
			uptimeS: Math.round(process.uptime()),
			memory: { rssMB: mb(memory.rss), heapMB: mb(memory.heapUsed), heapLimitMB: mb(v8.getHeapStatistics().heap_size_limit) },
		},
		service,
		monitoring: sources.monitoring(),
		objectReads: sources.objectReads(),
		timedReleases: sources.timedReleases(),
	};
}
