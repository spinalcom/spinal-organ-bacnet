"use strict";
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
Object.defineProperty(exports, "__esModule", { value: true });
exports.RULES_INFO_KEY = void 0;
exports.parseRules = parseRules;
exports.ruleIntervalFor = ruleIntervalFor;
exports.readRules = readRules;
exports.RULES_INFO_KEY = "supervisionRules";
function stripAccents(text) {
    return String(text !== null && text !== void 0 ? text : "")
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .trim();
}
function normalize(text) {
    return stripAccents(text).toLowerCase();
}
const compiled = new Map();
/** Expression compilée (sans casse ni accents), null si invalide : la règle ne correspond alors à aucun point. */
function compileRegex(pattern) {
    let regex = compiled.get(pattern);
    if (regex === undefined) {
        try {
            // pas de toLowerCase sur le motif : \D, \S, \W changeraient de sens
            regex = new RegExp(stripAccents(pattern), "i");
        }
        catch (error) {
            console.warn(`[supervision rules] expression régulière invalide, règle ignorée : ${error.message}`);
            regex = null;
        }
        compiled.set(pattern, regex);
    }
    return regex;
}
/** Le nom correspond-il à la règle ? (aucun texte : tous les noms) */
function nameMatches(rule, pointName) {
    const names = (rule.names || []).filter((n) => String(n !== null && n !== void 0 ? n : "").trim());
    if (!names.length)
        return true;
    if (rule.regex) {
        const name = stripAccents(pointName);
        return names.some((n) => { var _a; return !!((_a = compileRegex(n)) === null || _a === void 0 ? void 0 : _a.test(name)); });
    }
    const name = normalize(pointName);
    return names.map(normalize).some((n) => !!n && name.includes(n));
}
function intervalKey(value) {
    const text = String(value !== null && value !== void 0 ? value : "").trim().toLowerCase();
    if (text === "cov" || text === "nan")
        return "COV";
    const n = Number(text);
    return Number.isFinite(n) && n > 0 ? String(n) : "0";
}
/** Règles lues depuis le texte JSON ; null si aucune règle n'est définie (ou texte illisible). */
function parseRules(text) {
    if (typeof text !== "string" || !text.trim())
        return null;
    try {
        const rules = JSON.parse(text);
        if (!Array.isArray(rules) || rules.length === 0)
            return null;
        return rules.filter((r) => r && typeof r === "object" && r.interval !== undefined);
    }
    catch (error) {
        console.warn("[supervision rules] règles illisibles, ignorées");
        return null;
    }
}
/** Clé d'intervalle donnée par la première règle qui correspond au point, sinon "0" (non supervisé). */
function ruleIntervalFor(rules, point) {
    for (const rule of rules) {
        const categories = (rule.categories || []).filter(Boolean);
        if (categories.length && !categories.includes(point.category))
            continue;
        if (!nameMatches(rule, point.name))
            continue;
        return intervalKey(rule.interval);
    }
    return "0";
}
/** Règles enregistrées sur le contexte des profils, ou null. */
function readRules(context) {
    var _a;
    const attr = (_a = context === null || context === void 0 ? void 0 : context.info) === null || _a === void 0 ? void 0 : _a[exports.RULES_INFO_KEY];
    return parseRules(attr && typeof attr.get === "function" ? attr.get() : attr);
}
//# sourceMappingURL=supervisionRules.js.map