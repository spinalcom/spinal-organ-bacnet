/*
 * Assistant d'intégration BACnet embarqué (optionnel).
 *
 * Si BACNET_TOOLKIT_PORT est défini, l'organ démarre le serveur de spinal-bacnet-toolkit
 * (découverte rapide, inventaire, supervision de test, pilotage, rapport de commissioning).
 * Le Studio l'affiche dans le panneau « Assistant d'intégration BACnet ».
 *
 * Le toolkit ouvre son propre socket UDP sur BACNET_TOOLKIT_LOCAL_PORT (défaut 47809) et
 * envoie vers le port BACnet des automates (BACNET_PORT, défaut 47808) : il cohabite ainsi avec
 * spinal-bacnet-service qui occupe 47808. Les réponses aux services confirmés et les COV
 * reviennent sur le port source ; les I-Am émis en broadcast arrivent, eux, sur 47808 :
 * en cohabitation, préférer la découverte « unicast + ReadProperty ».
 */
import * as path from "path";
import * as os from "os";

/** Première IPv4 non interne de la machine (pour construire une URL joignable depuis le Studio) */
function firstLanIPv4(): string | undefined {
	for (const list of Object.values(os.networkInterfaces())) {
		for (const i of list || []) if (i.family === "IPv4" && !i.internal) return i.address;
	}
	return undefined;
}

/**
 * Publie l'adresse de l'assistant dans le modèle de l'organ (attribut `bacnetAssistant`) :
 * le panneau Studio s'y connecte sans configuration. Le jeton n'est JAMAIS publié.
 */
function publishInOrganModel(organModel: any, info: { url: string; tokenRequired: boolean; readOnly: boolean; startedAt: number }) {
	if (!organModel || typeof organModel.add_attr !== "function") return;
	try {
		if (organModel.bacnetAssistant && typeof organModel.mod_attr === "function") organModel.mod_attr("bacnetAssistant", info);
		else organModel.add_attr("bacnetAssistant", info);
	} catch (error) {
		console.error("[toolkit] impossible de publier l'adresse dans le modèle de l'organ", error);
	}
}

export async function startToolkitIfConfigured(organModel?: any): Promise<void> {
	const port = process.env.BACNET_TOOLKIT_PORT?.trim();
	if (!port) return;

	let toolkit: any;
	try {
		// eslint-disable-next-line @typescript-eslint/no-var-requires
		toolkit = require("spinal-bacnet-toolkit");
	} catch (error) {
		console.error("[toolkit] BACNET_TOOLKIT_PORT défini mais le paquet spinal-bacnet-toolkit est introuvable (npm i <chemin>/spinal-bacnet-toolkit)");
		return;
	}

	const token = process.env.BACNET_TOOLKIT_TOKEN?.trim();
	const host = process.env.BACNET_TOOLKIT_HOST?.trim() || "127.0.0.1";
	if (host !== "127.0.0.1" && !token) {
		console.error("[toolkit] écoute réseau refusée sans BACNET_TOOLKIT_TOKEN");
		return;
	}

	const engine = new toolkit.Engine(
		{
			port: Number(process.env.BACNET_PORT || 47808),
			localPort: Number(process.env.BACNET_TOOLKIT_LOCAL_PORT || 47809),
			interface: process.env.BACNET_INTERFACE || undefined,
			broadcastAddress: process.env.BACNET_BROADCAST_ADDRESS || undefined,
			apduTimeout: Number(process.env.BACNET_APDU_TIMEOUT || 3000),
		},
		process.env.BACNET_TOOLKIT_PROJECT || path.resolve(process.cwd(), "bacnet-commissioning.json"),
	);
	await engine.start();

	const server = toolkit.createServer(engine, {
		port: Number(port),
		host,
		token,
		readOnly: process.env.BACNET_TOOLKIT_READ_ONLY === "1" || process.env.BACNET_TOOLKIT_READ_ONLY === "true",
		corsOrigin: process.env.BACNET_TOOLKIT_CORS || undefined,
	});
	const { port: listening } = await server.listen();
	console.log(`[toolkit] assistant d'intégration BACnet disponible sur http://${host}:${listening}`);

	// URL vue par le navigateur du Studio : explicite (reverse-proxy, nom DNS) ou déduite de l'écoute
	const publicUrl =
		process.env.BACNET_TOOLKIT_PUBLIC_URL?.trim().replace(/\/+$/, "") ||
		(host === "0.0.0.0" ? `http://${firstLanIPv4() || "127.0.0.1"}:${listening}` : `http://${host}:${listening}`);
	const readOnly = process.env.BACNET_TOOLKIT_READ_ONLY === "1" || process.env.BACNET_TOOLKIT_READ_ONLY === "true";
	publishInOrganModel(organModel, { url: publicUrl, tokenRequired: !!token, readOnly, startedAt: Date.now() });

	const stop = async () => {
		publishInOrganModel(organModel, { url: "", tokenRequired: !!token, readOnly, startedAt: 0 });
		await engine.stop().catch(() => undefined);
		await server.close().catch(() => undefined);
	};
	process.once("SIGINT", stop);
	process.once("SIGTERM", stop);
}
