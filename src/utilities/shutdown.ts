/*
 * Arrêt propre de l'organ (pm2 stop / restart, Ctrl+C) : journal enregistré, abonnements COV annulés auprès des
 * automates si cet organ héberge le service, port du service libéré pour la relève par un autre organ.
 * pm2 envoie SIGINT puis tue le processus après 1,6 s : l'ensemble tient dans ce délai.
 */
export interface ShutdownSteps {
	/** actions immédiates (journal, minuteries) */
	before: Array<() => void>;
	/** arrêt du service hébergé, borné par le délai passé */
	stopService: (timeoutMs: number) => Promise<{ total: number; cancelled: number } | undefined>;
	exit?: (code: number) => void;
	/** temps laissé au Hub pour recevoir les dernières écritures */
	hubDelayMs?: number;
	serviceTimeoutMs?: number;
}

export function createShutdown(steps: ShutdownSteps): (signal: string) => Promise<void> {
	let stopping = false;
	return async (signal) => {
		if (stopping) return;
		stopping = true;
		console.log(`[shutdown] arrêt de l'organ (${signal})`);
		for (const step of steps.before) {
			try {
				step();
			} catch (error) {
				console.error("[shutdown]", error);
			}
		}
		const hub = new Promise((resolve) => setTimeout(resolve, steps.hubDelayMs ?? 700));
		try {
			const result = await steps.stopService(steps.serviceTimeoutMs ?? 1000);
			if (result?.total) console.log(`[shutdown] ${result.cancelled}/${result.total} abonnement(s) COV annulé(s)`);
		} catch (error) {
			console.error("[shutdown] arrêt du service BACnet", error);
		}
		await hub;
		(steps.exit || process.exit)(0);
	};
}
