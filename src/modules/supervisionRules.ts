/*
 * Copyright 2026 SpinalCom - www.spinalcom.com
 *
 * This file is part of SpinalCore.
 *
 * Please read all of the following terms and conditions
 * of the Free Software license Agreement ("Agreement")
 * carefully.
 *
 * This Agreement is a legally binding contract between
 * the Licensee (as defined below) and SpinalCom that
 * sets forth the terms and conditions that govern your
 * use of the Program. By installing and/or using the
 * Program, you agree to abide by all the terms and
 * conditions stated or referenced herein.
 *
 * If you do not agree to abide by these terms and
 * conditions, do not demonstrate your acceptance and do
 * not install or use the Program.
 * You should have received a copy of the license along
 * with this file. If not, see
 * <http://resources.spinalcom.com/licenses.pdf>.
 */

/*
 * Règles de supervision du site : fréquence donnée aux nouveaux points des profils automatiques.
 * Enregistrées par le Studio sur le contexte des profils (`info.supervisionRules`, JSON), lues par l'organ.
 * La première règle qui correspond l'emporte ; aucun point ne correspond : non supervisé.
 * Même logique que `supervisionRules.js` du plugin (Studio).
 */

export type RuleCategory = "inputs" | "outputs" | "values" | "others";

export interface SupervisionRule {
	/** le nom du point contient l'un de ces textes (sans tenir compte de la casse ni des accents) ; vide : tous */
	names?: string[];
	/** familles concernées ; vide : toutes */
	categories?: RuleCategory[];
	/** "COV", "0" (non supervisé) ou millisecondes */
	interval: string | number;
}

export const RULES_INFO_KEY = "supervisionRules";

function normalize(text: unknown): string {
	return String(text ?? "")
		.normalize("NFD")
		.replace(/[\u0300-\u036f]/g, "")
		.toLowerCase()
		.trim();
}

function intervalKey(value: unknown): string {
	const text = String(value ?? "").trim().toLowerCase();
	if (text === "cov" || text === "nan") return "COV";
	const n = Number(text);
	return Number.isFinite(n) && n > 0 ? String(n) : "0";
}

/** Règles lues depuis le texte JSON ; null si aucune règle n'est définie (ou texte illisible). */
export function parseRules(text: unknown): SupervisionRule[] | null {
	if (typeof text !== "string" || !text.trim()) return null;
	try {
		const rules = JSON.parse(text);
		if (!Array.isArray(rules) || rules.length === 0) return null;
		return rules.filter((r) => r && typeof r === "object" && r.interval !== undefined);
	} catch (error) {
		console.warn("[supervision rules] règles illisibles, ignorées");
		return null;
	}
}

/** Clé d'intervalle donnée par la première règle qui correspond au point, sinon "0" (non supervisé). */
export function ruleIntervalFor(rules: SupervisionRule[], point: { category: RuleCategory; name: string }): string {
	const name = normalize(point.name);
	for (const rule of rules) {
		const categories = (rule.categories || []).filter(Boolean);
		if (categories.length && !categories.includes(point.category)) continue;
		const names = (rule.names || []).map(normalize).filter(Boolean);
		if (names.length && !names.some((n) => name.includes(n))) continue;
		return intervalKey(rule.interval);
	}
	return "0";
}

/** Règles enregistrées sur le contexte des profils, ou null. */
export function readRules(context: { info: any } | undefined): SupervisionRule[] | null {
	const attr = context?.info?.[RULES_INFO_KEY];
	return parseRules(attr && typeof attr.get === "function" ? attr.get() : attr);
}
