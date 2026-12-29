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
	/** `names` contient des expressions régulières (sans casse ni accents) au lieu de textes */
	regex?: boolean;
	/** familles concernées ; vide : toutes */
	categories?: RuleCategory[];
	/** "COV", "0" (non supervisé) ou millisecondes */
	interval: string | number;
}

export const RULES_INFO_KEY = "supervisionRules";

function stripAccents(text: unknown): string {
	return String(text ?? "")
		.normalize("NFD")
		.replace(/[\u0300-\u036f]/g, "")
		.trim();
}

function normalize(text: unknown): string {
	return stripAccents(text).toLowerCase();
}

const compiled = new Map<string, RegExp | null>();

/** Expression compilée (sans casse ni accents), null si invalide : la règle ne correspond alors à aucun point. */
function compileRegex(pattern: string): RegExp | null {
	let regex = compiled.get(pattern);
	if (regex === undefined) {
		try {
			// pas de toLowerCase sur le motif : \D, \S, \W changeraient de sens
			regex = new RegExp(stripAccents(pattern), "i");
		} catch (error: any) {
			console.warn(`[supervision rules] expression régulière invalide, règle ignorée : ${error.message}`);
			regex = null;
		}
		compiled.set(pattern, regex);
	}
	return regex;
}

/** Le nom correspond-il à la règle ? (aucun texte : tous les noms) */
function nameMatches(rule: SupervisionRule, pointName: string): boolean {
	const names = (rule.names || []).filter((n) => String(n ?? "").trim());
	if (!names.length) return true;
	if (rule.regex) {
		const name = stripAccents(pointName);
		return names.some((n) => !!compileRegex(n)?.test(name));
	}
	const name = normalize(pointName);
	return names.map(normalize).some((n) => !!n && name.includes(n));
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
	for (const rule of rules) {
		const categories = (rule.categories || []).filter(Boolean);
		if (categories.length && !categories.includes(point.category)) continue;
		if (!nameMatches(rule, point.name)) continue;
		return intervalKey(rule.interval);
	}
	return "0";
}

/** Règles enregistrées sur le contexte des profils, ou null. */
export function readRules(context: { info: any } | undefined): SupervisionRule[] | null {
	const attr = context?.info?.[RULES_INFO_KEY];
	return parseRules(attr && typeof attr.get === "function" ? attr.get() : attr);
}
