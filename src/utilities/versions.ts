/*
 * Versions de l'organ et du service BACnet. `minBacnetServiceVersion` (package.json de l'organ) est la version du
 * service avec laquelle cet organ a été livré : un service plus ancien fonctionne, mais sans les nouveautés.
 */
import * as path from "node:path";

const organPackage: { version?: string; minBacnetServiceVersion?: string } = (() => {
	try {
		return require(path.resolve(__dirname, "../../package.json"));
	} catch {
		return {};
	}
})();

export const ORGAN_VERSION: string = organPackage.version || "inconnue";
export const MIN_SERVICE_VERSION: string = organPackage.minBacnetServiceVersion || "";

const parts = (version: string) => /^(\d+)\.(\d+)\.(\d+)/.exec(String(version || ""))?.slice(1).map(Number);

/** service plus ancien que la version attendue ; une version illisible (service d'avant la poignée de main) l'est aussi */
export function isServiceOutdated(version: string, expected: string = MIN_SERVICE_VERSION): boolean {
	const min = parts(expected);
	if (!min) return false;
	const current = parts(version);
	if (!current) return true;
	for (let i = 0; i < 3; i++) if (current[i] !== min[i]) return current[i] < min[i];
	return false;
}
