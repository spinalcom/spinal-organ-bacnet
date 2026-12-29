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
 * Profil automatique d'un automate : après chaque lecture de ses objets, l'organ
 *  - crée un profil à partir des endpoints de l'automate et le lie à l'automate (comme « Link to profile »,
 *    ce qui garde la liaison BIM), si aucun profil n'est lié ;
 *  - tient à jour le profil automatique déjà lié : nouveaux objets ajoutés, noms mis à jour, intervalle de
 *    supervision de chaque objet aligné sur celui de sa famille (`autoIntervals`), objets disparus retirés de la
 *    supervision (mais gardés dans le profil : leurs liens BIM restent valides).
 * Un profil créé à la main (sans `info.autoProfile`) n'est jamais modifié.
 *
 * Structure (identique au plugin « device profile », lue par ProfileManager) :
 *   deviceProfileContext ─hasDevice→ deviceProfile ─hasParts→ device (profil)
 *     ─hasBacnetValues→ BacnetValues ─has<Groupe>s→ groupe ─has<Groupe>→ item (attributs « default » : IDX, NAME, type, typeId)
 *     ─hasGlobalSupervision→ Supervision ─hasGlobalMeasures→ Measures ─hasIntervalTimeNode→ intervalle ─hasIntervalTime→ items
 */
import { SpinalContext, SpinalGraph, SpinalNode, SPINAL_RELATION_PTR_LST_TYPE, SPINAL_RELATION_LST_PTR_TYPE } from "spinal-model-graph";
import { SpinalGraphService } from "spinal-env-viewer-graph-service";
import { serviceDocumentation } from "spinal-env-viewer-plugin-documentation-service";
import { SpinalBmsEndpoint, SpinalBmsEndpointGroup } from "spinal-model-bmsnetwork";
import { createHash } from "crypto";
import { readRules, ruleIntervalFor } from "./supervisionRules";

export type ProfileCategory = "inputs" | "outputs" | "values" | "others";

interface ObjectTypeDef {
	group: string;
	groupType: string;
	groupRel: string;
	itemType: string;
	itemRel: string;
	category: ProfileCategory;
}

/** Types d'objets repris dans un profil (noms compatibles avec ProfileManager et le plugin device profile) */
export const PROFILE_OBJECT_TYPES: { [typeId: number]: ObjectTypeDef } = {
	0: { group: "Analog Input", groupType: "analogInputs", groupRel: "hasAnalogInputs", itemType: "analogInput", itemRel: "hasAnalogInput", category: "inputs" },
	1: { group: "Analog Output", groupType: "analogOutputs", groupRel: "hasAnalogOutputs", itemType: "analogOutput", itemRel: "hasAnalogOutput", category: "outputs" },
	2: { group: "Analog Values", groupType: "analogValues", groupRel: "hasAnalogValues", itemType: "analogValue", itemRel: "hasAnalogValue", category: "values" },
	3: { group: "Binary Input", groupType: "binaryInputs", groupRel: "hasBinaryInputs", itemType: "binaryInput", itemRel: "hasBinaryInput", category: "inputs" },
	4: { group: "Binary Output", groupType: "binaryOutputs", groupRel: "hasBinaryOutputs", itemType: "binaryOutput", itemRel: "hasBinaryOutput", category: "outputs" },
	5: { group: "Binary Values", groupType: "binaryValues", groupRel: "hasBinaryValues", itemType: "binaryValue", itemRel: "hasBinaryValue", category: "values" },
	12: { group: "Loop", groupType: "loopValues", groupRel: "hasLoopValues", itemType: "loopValue", itemRel: "hasLoopValue", category: "others" },
	13: { group: "Multi State Input", groupType: "multiStateInputs", groupRel: "hasMultiStateInputs", itemType: "multiStateInput", itemRel: "hasMultiStateInput", category: "inputs" },
	14: { group: "Multi State Output", groupType: "multiStateOutputs", groupRel: "hasMultiStateOutputs", itemType: "multiStateOutput", itemRel: "hasMultiStateOutput", category: "outputs" },
	19: { group: "Multi-State Value", groupType: "multiStateValues", groupRel: "hasMultiStateValues", itemType: "multiStateValue", itemRel: "hasMultiStateValue", category: "values" },
	39: { group: "Bit_String", groupType: "bitStringValues", groupRel: "hasBitStringValues", itemType: "bitstringValue", itemRel: "hasBitStringValue", category: "others" },
	40: { group: "CharacterString Value", groupType: "characterstringValues", groupRel: "hasCharacterstringValues", itemType: "characterstringValue", itemRel: "hasCharacterstringValue", category: "others" },
	45: { group: "Integer Value", groupType: "integerValues", groupRel: "hasIntegerValues", itemType: "integerValue", itemRel: "hasIntegerValue", category: "values" },
	46: { group: "Large Analog Value", groupType: "largeAnalogValues", groupRel: "hasLargeAnalogValues", itemType: "largeAnalogValue", itemRel: "hasLargeAnalogValue", category: "values" },
	48: { group: "Positive Integer Value", groupType: "positiveIntegerValues", groupRel: "hasPositiveIntegerValues", itemType: "positiveIntegerValue", itemRel: "hasPositiveIntegerValue", category: "values" },
	54: { group: "Lighting Output", groupType: "lightingOutputs", groupRel: "hasLightingOutputs", itemType: "lightingOutput", itemRel: "hasLightingOutput", category: "outputs" },
	55: { group: "Binary Lighting output", groupType: "binaryLightingOutputs", groupRel: "hasBinaryLightingOutputs", itemType: "binaryLightingOutput", itemRel: "hasBinaryLightingOutput", category: "outputs" },
};

const TYPE_BY_ITEM_TYPE = new Map(Object.entries(PROFILE_OBJECT_TYPES).map(([id, def]) => [def.itemType.toLowerCase(), Number(id)]));
// profils historiques (plugin device profile) : « bitStringValue »
TYPE_BY_ITEM_TYPE.set("bitstringvalue", 39);

/** Intervalle de supervision : millisecondes (> 0), 0 = non supervisé, ou "COV" (abonnement COV) */
export type SupervisionInterval = number | "COV";

/**
 * Clé normalisée d'un intervalle : "COV", "0" (non supervisé) ou les millisecondes en texte.
 * « nan » vaut COV, comme dans SpinalMonitoring (un IntervalTime "COV" devient NaN dans ProfileManager).
 */
export function intervalKey(value: unknown): string {
	const text = String(value ?? "").trim().toLowerCase();
	if (text === "cov" || text === "nan") return "COV";
	const n = Number(text);
	return Number.isFinite(n) && n > 0 ? String(n) : "0";
}

/**
 * Intervalles par famille des profils créés automatiquement (ms, 0 = non supervisé, "COV").
 * Par défaut aucune famille n'est supervisée : le profil contient tous les objets, mais seuls ceux que
 * l'on choisit dans le Studio (réglage point par point) sont lus. BACNET_AUTO_PROFILE_INTERVALS (JSON)
 * rétablit des fréquences par famille, par exemple {"inputs":60000,"outputs":60000,"values":300000}.
 */
export const DEFAULT_PROFILE_INTERVALS: Record<ProfileCategory, SupervisionInterval> = (() => {
	const defaults: Record<ProfileCategory, SupervisionInterval> = { inputs: 0, outputs: 0, values: 0, others: 0 };
	try {
		const env = process.env.BACNET_AUTO_PROFILE_INTERVALS;
		if (env) Object.assign(defaults, JSON.parse(env));
	} catch (error) {
		console.warn("[auto profile] BACNET_AUTO_PROFILE_INTERVALS invalide, valeurs par défaut utilisées");
	}
	return defaults;
})();

export const PROFILE_CONTEXT_TYPE = "deviceProfileContext";
const PROFILE_TO_DEVICE = "hasDevice";
const PROFILE_TO_PART = "hasParts";
const AUTOMATE_TO_PROFILE = "hasBacnetProfile";
const INTERVAL_TYPE = "supervisionIntervalTime";
const PTR = SPINAL_RELATION_PTR_LST_TYPE;

export interface DeviceObject {
	typeId: number;
	instance: number;
	name: string;
}

export interface AutoProfileResult {
	/** shared : lié au profil modèle d'automates identiques (voir `template`) */
	action: "created" | "updated" | "unchanged" | "manual" | "empty" | "shared";
	profile?: SpinalNode;
	added: number;
	renamed: number;
	moved: number;
}

export function autoProfileEnabled(): boolean {
	return !/^(0|false|no|off)$/i.test(process.env.BACNET_AUTO_PROFILE || "");
}

/////////////////////////////////////////////////////////////////
//                         helpers                             //
/////////////////////////////////////////////////////////////////

const contextPromises = new WeakMap<SpinalGraph, Promise<SpinalContext>>();

/** Contexte des profils d'automate (créé s'il n'existe pas ; une seule création même en lectures parallèles) */
export function getProfileContext(graph: SpinalGraph): Promise<SpinalContext> {
	let promise = contextPromises.get(graph);
	if (!promise) {
		promise = (async () => {
			const contexts = await graph.getChildren(["hasContext"]);
			const found = contexts.find((c) => c.getType().get() === PROFILE_CONTEXT_TYPE);
			if (found) return found as SpinalContext;
			return graph.addContext(new SpinalContext(PROFILE_CONTEXT_TYPE, PROFILE_CONTEXT_TYPE));
		})();
		promise.catch(() => contextPromises.delete(graph));
		contextPromises.set(graph, promise);
	}
	return promise;
}

function setInfo(node: SpinalNode, key: string, value: string | number | boolean) {
	const info: any = node.info;
	if (info[key]) info[key].set(value);
	else info.add_attr({ [key]: value });
}

async function setAttributes(node: SpinalNode, categoryName: string, attributes: Record<string, string | number | boolean>) {
	const category = await serviceDocumentation.addCategoryAttribute(node, categoryName);
	for (const [label, value] of Object.entries(attributes)) serviceDocumentation.addAttributeByCategory(node, category, label, String(value));
}

async function getAttribute(node: SpinalNode, categoryName: string, label: string): Promise<string | undefined> {
	const attributes = await serviceDocumentation.getAttributesByCategory(node, categoryName);
	const found = attributes.find((a: any) => a.label.get() === label);
	return found ? found.value.get() : undefined;
}

async function addChild(parent: SpinalNode, child: SpinalNode, relation: string, context: SpinalContext, type = PTR): Promise<SpinalNode> {
	return parent.addChildInContext(child, relation, type, context);
}

async function firstChild(node: SpinalNode, relation: string): Promise<SpinalNode | undefined> {
	const children = await node.getChildren([relation]);
	return children[0];
}

/** Objets de l'automate tels qu'ils sont dans le graphe (endpoints) */
export async function readDeviceObjects(deviceNode: SpinalNode): Promise<DeviceObject[]> {
	const objects: DeviceObject[] = [];
	const add = (endpoint: SpinalNode) => {
		const info: any = endpoint.info;
		const typeId = Number(info.typeId?.get());
		const instance = Number(info.idNetwork?.get());
		if (!Number.isInteger(typeId) || !Number.isInteger(instance) || info.typeId?.get() === "") return;
		objects.push({ typeId, instance, name: info.name?.get() || "" });
	};
	const groups = await deviceNode.getChildren([SpinalBmsEndpointGroup.relationName]);
	for (const group of groups) (await group.getChildren([SpinalBmsEndpoint.relationName])).forEach(add);
	(await deviceNode.getChildren([SpinalBmsEndpoint.relationName])).forEach(add);
	return objects;
}

/**
 * Signature des objets d'un automate (types, numéros et noms) : deux automates de même signature sont identiques.
 * "" si l'automate n'a aucun objet.
 */
export function objectSignature(objects: DeviceObject[]): string {
	const lines = Array.from(new Set(objects.map((o) => `${o.typeId}_${o.instance}:${o.name || ""}`))).sort();
	if (!lines.length) return "";
	return createHash("sha1").update(lines.join("\n")).digest("hex");
}

/**
 * Profil marqué « modèle pour les automates identiques » dans le Studio (`info.template`), dont la signature
 * (`info.templateSignature`) est celle donnée.
 */
export async function findTemplateProfile(context: SpinalContext, signature: string): Promise<SpinalNode | undefined> {
	if (!signature) return undefined;
	for (const root of await context.getChildren([PROFILE_TO_DEVICE])) {
		for (const profile of await root.getChildren([PROFILE_TO_PART])) {
			const info: any = profile.info;
			if (info.template?.get() && info.templateSignature?.get() === signature) return profile;
		}
	}
	return undefined;
}

export function profileIntervalsOf(profile: SpinalNode): Record<ProfileCategory, SupervisionInterval> {
	const raw = (profile.info as any).autoIntervals?.get();
	try {
		return Object.assign({}, DEFAULT_PROFILE_INTERVALS, raw ? JSON.parse(raw) : {});
	} catch (error) {
		return { ...DEFAULT_PROFILE_INTERVALS };
	}
}

/////////////////////////////////////////////////////////////////
//                     structure du profil                     //
/////////////////////////////////////////////////////////////////

interface ProfileStructure {
	bacnetValues: SpinalNode;
	measures: SpinalNode;
	intervals: Map<string, SpinalNode>; // intervalKey -> nœud d'intervalle ("0" = « Not Monitored », "COV")
	groups: Map<number, SpinalNode>; // typeId -> groupe
	items: Map<string, { node: SpinalNode; typeId: number; instance: number }>; // `${typeId}_${instance}`
}

async function createIntervalNode(measures: SpinalNode, value: unknown, context: SpinalContext): Promise<SpinalNode> {
	const key = intervalKey(value);
	const node = await addChild(measures, new SpinalNode(key === "0" ? "Not Monitored" : key, INTERVAL_TYPE), "hasIntervalTimeNode", context);
	await setAttributes(node, "Supervision", { Monitoring: key !== "0", IntervalTime: key });
	return node;
}

async function createProfileSkeleton(name: string, deviceNode: SpinalNode, context: SpinalContext, intervals: Record<ProfileCategory, SupervisionInterval>): Promise<SpinalNode> {
	const root = await addChild(context, new SpinalNode(name, "deviceProfile"), PROFILE_TO_DEVICE, context, SPINAL_RELATION_LST_PTR_TYPE);
	const profile = await addChild(root, new SpinalNode(name, "device"), PROFILE_TO_PART, context, SPINAL_RELATION_LST_PTR_TYPE);
	setInfo(profile, "autoProfile", true);
	setInfo(profile, "sourceDevice", deviceNode.getId().get());
	setInfo(profile, "autoIntervals", JSON.stringify(intervals));

	const supervision = await addChild(profile, new SpinalNode("Supervision", "globalDeviceSupervision"), "hasGlobalSupervision", context);
	const measures = await addChild(supervision, new SpinalNode("Measures", "deviceGlobalMeasures"), "hasGlobalMeasures", context);
	const alarms = await addChild(supervision, new SpinalNode("Alarms", "deviceGlobalAlarms"), "hasGlobalAlarms", context);
	await addChild(supervision, new SpinalNode("Commands", "deviceGlobalCommands"), "hasGlobalCommands", context);
	await createIntervalNode(measures, 0, context);
	await createIntervalNode(alarms, 0, context);
	await addChild(profile, new SpinalNode("BacnetValues", "bacnetValues"), "hasBacnetValues", context);
	return profile;
}

async function readProfileStructure(profile: SpinalNode): Promise<ProfileStructure | undefined> {
	const bacnetValues = await firstChild(profile, "hasBacnetValues");
	const supervision = await firstChild(profile, "hasGlobalSupervision");
	const measures = supervision && (await firstChild(supervision, "hasGlobalMeasures"));
	if (!bacnetValues || !measures) return undefined;

	const intervals = new Map<string, SpinalNode>();
	for (const node of await measures.getChildren(["hasIntervalTimeNode"])) {
		const key = intervalKey(await getAttribute(node, "Supervision", "IntervalTime"));
		if (!intervals.has(key)) intervals.set(key, node);
	}

	const groups = new Map<number, SpinalNode>();
	const items = new Map<string, { node: SpinalNode; typeId: number; instance: number }>();
	const groupRelations = Object.values(PROFILE_OBJECT_TYPES).map((d) => d.groupRel);
	for (const group of await bacnetValues.getChildren(groupRelations)) {
		const itemRelations = Object.values(PROFILE_OBJECT_TYPES).map((d) => d.itemRel);
		for (const item of await group.getChildren(itemRelations)) {
			const typeId = TYPE_BY_ITEM_TYPE.get(item.getType().get().toLowerCase());
			const idx = Number(await getAttribute(item, "default", "IDX"));
			if (typeId === undefined || !Number.isInteger(idx)) continue;
			if (!groups.has(typeId)) groups.set(typeId, group);
			items.set(`${typeId}_${idx + 1}`, { node: item, typeId, instance: idx + 1 });
		}
		const typeFromGroup = Object.entries(PROFILE_OBJECT_TYPES).find(([, d]) => d.groupType === group.getType().get());
		if (typeFromGroup && !groups.has(Number(typeFromGroup[0]))) groups.set(Number(typeFromGroup[0]), group);
	}
	return { bacnetValues, measures, intervals, groups, items };
}

/** Place l'item dans l'intervalle voulu (un seul intervalle de mesure par item) ; true si déplacé */
async function placeInInterval(item: SpinalNode, target: SpinalNode, structure: ProfileStructure, context: SpinalContext): Promise<boolean> {
	const intervalNodes = new Set(Array.from(structure.intervals.values()));
	const parents = (await item.getParents("hasIntervalTime")).filter((p) => intervalNodes.has(p));
	if (parents.length === 1 && parents[0] === target) return false;
	for (const parent of parents) await parent.removeChild(item, "hasIntervalTime", PTR).catch(() => undefined);
	await target.addChildInContext(item, "hasIntervalTime", PTR, context);
	return true;
}

/////////////////////////////////////////////////////////////////
//                      synchronisation                        //
/////////////////////////////////////////////////////////////////

/**
 * Crée ou met à jour le profil automatique de l'automate. `objects` : objets de l'automate (lus dans le graphe si omis).
 * `link(profile)` lie le profil à l'automate (voir linkProfileToDevice) ; appelé à la création et quand des objets sont ajoutés.
 */
export async function syncDeviceProfile(
	graph: SpinalGraph,
	deviceNode: SpinalNode,
	link: (profile: SpinalNode) => Promise<void>,
	objects?: DeviceObject[],
): Promise<AutoProfileResult> {
	const result: AutoProfileResult = { action: "unchanged", added: 0, renamed: 0, moved: 0 };
	objects = (objects || (await readDeviceObjects(deviceNode))).filter((o) => PROFILE_OBJECT_TYPES[o.typeId] && o.instance >= 0);
	// signature des objets : le Studio regroupe les automates identiques
	const signature = objectSignature(objects);
	if (signature && (deviceNode.info as any).objectSignature?.get() !== signature) setInfo(deviceNode, "objectSignature", signature);

	const linked = await firstChild(deviceNode, AUTOMATE_TO_PROFILE);
	if (linked && !(linked.info as any).autoProfile?.get()) return { ...result, action: "manual", profile: linked };
	// profil automatique d'un autre automate, lié aussi à celui-ci depuis le Studio : il suit les objets de son automate
	// d'origine ; le mettre à jour d'après celui-ci retirerait de la supervision les objets que l'autre est seul à avoir
	const owner = (linked?.info as any)?.sourceDevice?.get();
	if (linked && owner && owner !== deviceNode.getId().get()) return { ...result, action: "manual", profile: linked };

	if (!linked && objects.length === 0) return { ...result, action: "empty" };

	const context = await getProfileContext(graph);
	let profile = linked;
	if (!profile) {
		// automate identique à un automate dont le profil est le modèle : il partage ce profil
		const template = await findTemplateProfile(context, signature);
		if (template) {
			await link(template);
			return { ...result, action: "shared", profile: template };
		}
	}
	// règles de supervision du site : fréquence des nouveaux points
	const rules = readRules(context as any);
	if (!profile) {
		const name = `${deviceNode.getName().get() || "Automate"} – profil auto`;
		profile = await createProfileSkeleton(name, deviceNode, context, DEFAULT_PROFILE_INTERVALS);
		result.action = "created";
	}
	result.profile = profile;

	const structure = await readProfileStructure(profile);
	if (!structure) throw new Error(`profil « ${profile.getName().get()} » incomplet (BacnetValues ou Supervision manquant)`);
	const intervals = profileIntervalsOf(profile);
	const intervalNode = async (value: unknown) => {
		const key = intervalKey(value);
		let node = structure.intervals.get(key);
		if (!node) {
			node = await createIntervalNode(structure.measures, key, context);
			structure.intervals.set(key, node);
		}
		return node;
	};

	const present = new Set<string>();
	for (const object of objects) {
		const key = `${object.typeId}_${object.instance}`;
		if (present.has(key)) continue;
		present.add(key);
		const def = PROFILE_OBJECT_TYPES[object.typeId];
		const name = object.name || `${def.itemType}${object.instance}`;
		const existing = structure.items.get(key);
		// réglage fait point par point dans le Studio (`intervalOverride`), sinon intervalle de la famille
		const override = existing && (existing.node.info as any).intervalOverride?.get();
		// nouveau point avec des règles : fréquence de la règle, mémorisée comme un réglage du point
		const ruleKey = !existing && rules ? ruleIntervalFor(rules, { category: def.category, name }) : "";
		const target = await intervalNode(ruleKey || (override ? override : intervals[def.category]));

		if (!existing) {
			let group = structure.groups.get(object.typeId);
			if (!group) {
				group = await addChild(structure.bacnetValues, new SpinalNode(def.group, def.groupType), def.groupRel, context);
				structure.groups.set(object.typeId, group);
			}
			const item = await addChild(group, new SpinalNode(name, def.itemType), def.itemRel, context);
			await setAttributes(item, "default", { IDX: object.instance - 1, NAME: name, type: def.itemType, typeId: object.typeId });
			if (ruleKey) setInfo(item, "intervalOverride", ruleKey);
			await target.addChildInContext(item, "hasIntervalTime", PTR, context);
			structure.items.set(key, { node: item, typeId: object.typeId, instance: object.instance });
			result.added++;
			continue;
		}

		if ((existing.node.info as any).absent?.get()) {
			setInfo(existing.node, "absent", false); // objet revenu sur l'automate
			result.renamed++;
		}
		if (existing.node.getName().get() !== name) {
			existing.node.info.name.set(name);
			await setAttributes(existing.node, "default", { NAME: name });
			result.renamed++;
		}
		if (await placeInInterval(existing.node, target, structure, context)) result.moved++;
	}

	// objets disparus de l'automate : plus supervisés, mais gardés (liens BIM)
	for (const [key, item] of structure.items) {
		if (present.has(key)) continue;
		if (!(item.node.info as any).absent?.get()) setInfo(item.node, "absent", true);
		if (await placeInInterval(item.node, await intervalNode(0), structure, context)) result.moved++;
	}

	if (result.action === "created" || result.added) await link(profile);
	if (result.action !== "created" && (result.added || result.renamed || result.moved)) result.action = "updated";
	if (result.action !== "unchanged") {
		// ProfileManager surveille cette date : la supervision en cours prend en compte le profil modifié
		profile.info.directModificationDate?.set(Date.now());
	}
	return result;
}

/**
 * Lie le profil à l'automate comme « Link to profile » (LinkBmsDeviceService : relation automate → profil
 * et liens endpoint → item utilisés par la liaison BIM). À défaut, pose seulement la relation automate → profil.
 */
export async function linkProfileToDevice(networkContext: SpinalContext, deviceNode: SpinalNode, profile: SpinalNode, profileContext?: SpinalContext): Promise<void> {
	for (const node of [networkContext, deviceNode, profile, profileContext]) if (node) SpinalGraphService._addNode(node as any);
	try {
		const { LinkBmsDeviceService } = require("spinal-env-viewer-plugin-network-tree-service");
		await LinkBmsDeviceService.linkProfilToBmsDevice(networkContext.getId().get(), deviceNode.getId().get(), profile.getId().get());
	} catch (error) {
		console.warn(`[auto profile] liaison complète impossible (${(error as Error).message}) : relation automate → profil seule`);
	}
	const linked = await firstChild(deviceNode, AUTOMATE_TO_PROFILE);
	if (linked && linked.getId().get() === profile.getId().get()) return;
	if (linked) await deviceNode.removeChild(linked, AUTOMATE_TO_PROFILE, PTR).catch(() => undefined);
	await deviceNode.addChild(profile, AUTOMATE_TO_PROFILE, PTR);
}
