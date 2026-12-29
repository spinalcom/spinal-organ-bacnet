/*
 * Profil automatique : création + liaison, mise à jour (ajout, renommage, objets disparus, intervalles),
 * profil manuel intouché, lecture par ProfileManager (ce que la supervision utilise vraiment).
 */
const assert = require("node:assert/strict");
const { test } = require("node:test");
const { SpinalGraph, SpinalContext, SpinalNode } = require("spinal-model-graph");
const { SpinalBmsEndpoint, SpinalBmsEndpointGroup } = require("spinal-model-bmsnetwork");
const auto = require("../../dist/modules/SpinalAutoProfile");
const { ProfileManager } = require("../../dist/utilities/profileManager");

async function setup(objects) {
	const graph = new SpinalGraph("g");
	const network = new SpinalContext("Réseau", "Network");
	await graph.addContext(network);
	const device = new SpinalNode("CTA-01", "BmsDevice");
	await network.addChildInContext(device, "hasBmsDevice", "PtrLst", network);
	const group = new SpinalNode("AI", "BmsEndpointGroup");
	await device.addChildInContext(group, SpinalBmsEndpointGroup.relationName, "PtrLst", network);
	const endpoints = new Map();
	for (const o of objects) await addEndpoint(group, network, o, endpoints);
	return { graph, network, device, group, endpoints };
}

async function addEndpoint(group, network, { typeId, instance, name }, endpoints) {
	const ep = new SpinalNode(name, "BmsEndpoint");
	ep.info.add_attr({ typeId, idNetwork: instance });
	await group.addChildInContext(ep, SpinalBmsEndpoint.relationName, "PtrLst", network);
	endpoints.set(`${typeId}_${instance}`, ep);
}

const link = (network, device) => (profile) => auto.linkProfileToDevice(network, device, profile);

function summarize(data) {
	return data
		.map((d) => `${d.interval}:${d.children.map((c) => `${c.type}/${c.instance}`).sort().join(",")}`)
		.sort()
		.join(" | ");
}

test("création : profil créé, lié à l'automate et lisible par ProfileManager", async () => {
	const { graph, network, device } = await setup([
		{ typeId: 0, instance: 1, name: "T_Soufflage" },
		{ typeId: 0, instance: 2, name: "T_Reprise" },
		{ typeId: 1, instance: 1, name: "Vanne" },
		{ typeId: 2, instance: 4, name: "Consigne" },
		{ typeId: 12, instance: 1, name: "PID" },
		{ typeId: 8, instance: 1001, name: "Device" }, // non géré
	]);
	const result = await auto.syncDeviceProfile(graph, device, link(network, device));
	assert.equal(result.action, "created");
	assert.equal(result.added, 5);
	const linked = (await device.getChildren(["hasBacnetProfile"]))[0];
	assert.equal(linked.getId().get(), result.profile.getId().get(), "profil lié à l'automate");
	assert.equal(linked.info.autoProfile.get(), true);

	// sans famille : tous les objets sont dans le profil, aucun n'est supervisé tant qu'on ne les choisit pas
	assert.deepEqual(JSON.parse(linked.info.autoIntervals.get()), { inputs: 0, outputs: 0, values: 0, others: 0 });
	const data = await ProfileManager.getInstance().getProfileData(result.profile);
	assert.equal(summarize(data), "");
	const groups = await (await result.profile.getChildren(["hasBacnetValues"]))[0].getChildren();
	assert.equal((await Promise.all(groups.map((g) => g.getChildren()))).flat().length, 5, "5 objets dans le profil");

	const again = await auto.syncDeviceProfile(graph, device, link(network, device));
	assert.equal(again.action, "unchanged", "deuxième passage sans changement");
});

test("mise à jour : ajout, renommage, objet disparu retiré de la supervision, intervalles du profil", async () => {
	const { graph, network, device, group, endpoints } = await setup([
		{ typeId: 0, instance: 1, name: "T1" },
		{ typeId: 0, instance: 2, name: "T2" },
		{ typeId: 3, instance: 1, name: "Défaut" },
	]);
	const { profile } = await auto.syncDeviceProfile(graph, device, link(network, device));
	const manager = ProfileManager.getInstance();
	await manager.getProfileData(profile);

	await addEndpoint(group, network, { typeId: 2, instance: 7, name: "Consigne" }, endpoints);
	endpoints.get("0_1").info.name.set("T_Soufflage");
	await group.removeChild(endpoints.get("0_2"), SpinalBmsEndpoint.relationName, "PtrLst");
	profile.info.autoIntervals.set(JSON.stringify({ inputs: 30000 }));

	const refreshed = new Promise((resolve) => {
		const onChanged = ({ profileId, data }) => {
			if (profileId !== profile.getId().get()) return;
			manager.off("changed", onChanged);
			resolve(data);
		};
		manager.on("changed", onChanged);
	});
	const result = await auto.syncDeviceProfile(graph, device, link(network, device));
	assert.equal(result.action, "updated");
	assert.deepEqual([result.added, result.renamed], [1, 1]);
	assert.ok(result.moved >= 2, "T1 et Défaut passent à 30 s (T2 disparu reste non supervisé)");

	const data = await refreshed; // la supervision en cours est prévenue de la modification
	assert.equal(summarize(data), "30000:0/1,3/1", "Consigne ajoutée sans être supervisée (famille valeurs à 0)");
	const items = await (await (await profile.getChildren(["hasBacnetValues"]))[0].getChildren(["hasAnalogInputs"]))[0].getChildren(["hasAnalogInput"]);
	assert.deepEqual(items.map((i) => i.getName().get()).sort(), ["T2", "T_Soufflage"], "objet disparu gardé dans le profil (liens BIM)");
});

test("profil lié à la main : jamais modifié", async () => {
	const { graph, network, device } = await setup([{ typeId: 0, instance: 1, name: "T1" }]);
	const manual = new SpinalNode("Profil Niagara", "device");
	await device.addChild(manual, "hasBacnetProfile", "PtrLst");
	const result = await auto.syncDeviceProfile(graph, device, link(network, device));
	assert.equal(result.action, "manual");
	assert.equal((await manual.getChildren(["hasBacnetValues"])).length, 0);
});

test("automate sans objet : pas de profil", async () => {
	const { graph, network, device } = await setup([]);
	assert.equal((await auto.syncDeviceProfile(graph, device, link(network, device))).action, "empty");
	assert.equal((await device.getChildren(["hasBacnetProfile"])).length, 0);
});

test("un seul contexte de profils, même en lectures parallèles", async () => {
	const graph = new SpinalGraph("g");
	const [a, b] = await Promise.all([auto.getProfileContext(graph), auto.getProfileContext(graph)]);
	assert.equal(a, b);
	const contexts = await graph.getChildren(["hasContext"]);
	assert.equal(contexts.filter((c) => c.getType().get() === "deviceProfileContext").length, 1);
});

test("réglage point par point (intervalOverride) et COV : conservés par la mise à jour, COV lu par la supervision", async () => {
	const { graph, network, device } = await setup([
		{ typeId: 0, instance: 1, name: "T1" },
		{ typeId: 0, instance: 2, name: "T2" },
	]);
	const { profile } = await auto.syncDeviceProfile(graph, device, link(network, device));
	const ai = await (await (await profile.getChildren(["hasBacnetValues"]))[0].getChildren(["hasAnalogInputs"]))[0].getChildren(["hasAnalogInput"]);
	const t1 = ai.find((n) => n.getName().get() === "T1");
	t1.info.add_attr({ intervalOverride: "COV" });
	profile.info.autoIntervals.set(JSON.stringify({ inputs: 15000 }));

	const result = await auto.syncDeviceProfile(graph, device, link(network, device));
	assert.equal(result.moved, 2, "T1 → COV, T2 → 15 s");
	const again = await auto.syncDeviceProfile(graph, device, link(network, device));
	assert.equal(again.action, "unchanged");

	const manager = ProfileManager.getInstance();
	const fresh = await manager._fetchProfileData(profile);
	const cov = fresh.find((d) => String(d.interval).toLowerCase() === "nan" || String(d.interval).toLowerCase() === "cov");
	assert.ok(cov, "un intervalle COV est vu par la supervision");
	assert.deepEqual(cov.children.map((c) => c.instance), [1]);
	assert.deepEqual(fresh.find((d) => d.interval === 15000).children.map((c) => c.instance), [2]);
});

test("intervalKey : COV, nan, ms, non supervisé", () => {
	assert.deepEqual(["COV", "cov", "NaN", 60000, "30000", 0, "", null, -5].map(auto.intervalKey), ["COV", "COV", "COV", "60000", "30000", "0", "0", "0", "0"]);
});

test("profil automatique d'un autre automate, lié aussi à celui-ci : pas réécrit d'après lui", async () => {
	const { graph, network, device } = await setup([
		{ typeId: 0, instance: 1, name: "T1" },
		{ typeId: 0, instance: 2, name: "T2" },
	]);
	const { profile } = await auto.syncDeviceProfile(graph, device, link(network, device));
	profile.info.autoIntervals.set(JSON.stringify({ inputs: 60000 }));
	await auto.syncDeviceProfile(graph, device, link(network, device));
	const other = new SpinalNode("CTA-02", "BmsDevice");
	await network.addChildInContext(other, "hasBmsDevice", "PtrLst", network);
	await other.addChild(profile, "hasBacnetProfile", "PtrLst");
	const result = await auto.syncDeviceProfile(graph, other, link(network, other), [{ typeId: 0, instance: 1, name: "X" }]);
	assert.equal(result.action, "manual");
	const data = await ProfileManager.getInstance().getProfileData(profile);
	assert.equal(summarize(data), "60000:0/1,0/2", "T2 toujours supervisé, T1 non renommé");
});

/* ---------- règles de supervision, automates identiques ---------- */
const rulesLib = require("../../dist/modules/supervisionRules");

test("règles : première règle qui correspond, nom sans casse ni accents, sinon non supervisé", () => {
	const rules = [
		{ names: ["alarme", "défaut"], interval: "COV" },
		{ categories: ["inputs"], interval: 60000 },
		{ categories: ["outputs"], names: ["vanne"], interval: 300000 },
	];
	assert.equal(rulesLib.ruleIntervalFor(rules, { category: "inputs", name: "DEFAUT pompe" }), "COV");
	assert.equal(rulesLib.ruleIntervalFor(rules, { category: "inputs", name: "T_Soufflage" }), "60000");
	assert.equal(rulesLib.ruleIntervalFor(rules, { category: "outputs", name: "Vanne chaude" }), "300000");
	assert.equal(rulesLib.ruleIntervalFor(rules, { category: "outputs", name: "Ventilateur" }), "0");
	assert.equal(rulesLib.parseRules(""), null);
	assert.equal(rulesLib.parseRules("[]"), null);
	assert.equal(rulesLib.parseRules("{pas du json"), null);
});

test("règles du site : appliquées aux nouveaux points et mémorisées, points existants inchangés", async () => {
	const { graph, network, device, group, endpoints } = await setup([
		{ typeId: 0, instance: 1, name: "T_Soufflage" },
		{ typeId: 3, instance: 1, name: "Défaut filtre" },
		{ typeId: 1, instance: 1, name: "Vanne" },
	]);
	const context = await auto.getProfileContext(graph);
	context.info.add_attr({ supervisionRules: JSON.stringify([{ names: ["defaut"], interval: "COV" }, { categories: ["inputs"], interval: 60000 }]) });
	const { profile } = await auto.syncDeviceProfile(graph, device, link(network, device));
	const data = await ProfileManager.getInstance().getProfileData(profile);
	assert.equal(summarize(data), "60000:0/1 | NaN:3/1");

	// règle changée ensuite : un point déjà dans le profil ne bouge pas, un nouveau suit la nouvelle règle
	context.info.supervisionRules.set(JSON.stringify([{ categories: ["inputs"], interval: 300000 }]));
	await addEndpoint(group, network, { typeId: 0, instance: 2, name: "T_Reprise" }, endpoints);
	const r = await auto.syncDeviceProfile(graph, device, link(network, device));
	assert.equal(r.added, 1);
	assert.equal(r.moved, 0, "points existants inchangés");
});

test("signature : identique pour les mêmes objets, quel que soit l'ordre ; différente si un nom change", () => {
	const a = [{ typeId: 0, instance: 1, name: "T1" }, { typeId: 1, instance: 2, name: "V" }];
	const b = [a[1], a[0]];
	assert.equal(auto.objectSignature(a), auto.objectSignature(b));
	assert.notEqual(auto.objectSignature(a), auto.objectSignature([a[0], { typeId: 1, instance: 2, name: "V2" }]));
	assert.equal(auto.objectSignature([]), "");
});

test("automate identique à un profil modèle : lié à ce profil partagé, aucun profil créé", async () => {
	const objects = [{ typeId: 0, instance: 1, name: "T1" }, { typeId: 1, instance: 1, name: "Vanne" }];
	const first = await setup(objects);
	const { profile } = await auto.syncDeviceProfile(first.graph, first.device, link(first.network, first.device));
	const signature = first.device.info.objectSignature.get();
	assert.equal(signature, auto.objectSignature(objects));
	profile.info.add_attr({ template: true, templateSignature: signature });

	// second automate identique, dans le même graphe
	const twin = new SpinalNode("CTA-02", "BmsDevice");
	await first.network.addChildInContext(twin, "hasBmsDevice", "PtrLst", first.network);
	const group = new SpinalNode("AI", "BmsEndpointGroup");
	await twin.addChildInContext(group, SpinalBmsEndpointGroup.relationName, "PtrLst", first.network);
	for (const o of objects) await addEndpoint(group, first.network, o, new Map());
	const before = (await (await auto.getProfileContext(first.graph)).getChildren(["hasDevice"])).length;
	const r = await auto.syncDeviceProfile(first.graph, twin, link(first.network, twin));
	assert.equal(r.action, "shared");
	assert.equal((await twin.getChildren(["hasBacnetProfile"]))[0].getId().get(), profile.getId().get());
	assert.equal((await (await auto.getProfileContext(first.graph)).getChildren(["hasDevice"])).length, before, "aucun profil créé");

	// modèle désactivé : un autre automate identique reçoit son propre profil
	profile.info.template.set(false);
	const third = new SpinalNode("CTA-03", "BmsDevice");
	await first.network.addChildInContext(third, "hasBmsDevice", "PtrLst", first.network);
	const g3 = new SpinalNode("AI", "BmsEndpointGroup");
	await third.addChildInContext(g3, SpinalBmsEndpointGroup.relationName, "PtrLst", first.network);
	for (const o of objects) await addEndpoint(g3, first.network, o, new Map());
	assert.equal((await auto.syncDeviceProfile(first.graph, third, link(first.network, third))).action, "created");
});

test("regex : casse et accents ignorés, virgules gardées, motif invalide = aucun point", () => {
	const R = rulesLib.ruleIntervalFor;
	const at = (names, name) => R([{ names, regex: true, interval: "COV" }], { category: "inputs", name });
	assert.equal(at(["^(SA|EA)_.*Press$"], "sa_DuctPress"), "COV");
	assert.equal(at(["^(SA|EA)_.*Press$"], "PTH_SA_DuctPress"), "0");
	assert.equal(at(["défaut\\s\\d{1,2}$"], "DEFAUT 12"), "COV");
	assert.equal(at(["^\\D+$"], "Pompe"), "COV", "\\D garde son sens");
	assert.equal(at(["^\\D+$"], "P1"), "0");
	assert.equal(at(["("], "Pompe ("), "0", "invalide : ne correspond à rien");
	assert.equal(at([""], "Pompe"), "COV", "vide : tous les noms");
	assert.equal(R([{ names: ["^P"], interval: "COV" }], { category: "inputs", name: "Pompe" }), "0", "sans regex : texte littéral");
});
