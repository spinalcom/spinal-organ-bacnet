const assert = require("node:assert/strict");
const { test } = require("node:test");
const reg = require("../../dist/utilities/organRegistration");

const val = (v) => ({ get: () => v });
function fakeContext(name, type = "Network", id = "ctx-" + name) {
	return { name, getType: () => val(type), getId: () => val(id) };
}
function fakeGraph(contexts = []) {
	return {
		contexts,
		getContext: async (name) => contexts.find((c) => c.name === name),
		addContext: async (c) => (contexts.push(c), c),
	};
}
function fakeOrgan(refs = []) {
	return {
		refs: new Set(refs),
		links: 0,
		isReferencedInContext(id) { return this.refs.has(id); },
		async linkOrganToContext(c) { this.links++; this.refs.add(c.getId().get()); return true; },
	};
}

test("valeurs par défaut quand le .env ne définit rien", () => {
	assert.deepEqual(reg.registrationSettings({}), { digitalTwinPath: "/__users__/admin/Digital twin", contextName: "Bacnet Network context" });
	assert.deepEqual(reg.registrationSettings({ DIGITAL_TWIN_PATH: " /a/b ", NETWORK_CONTEXT_NAME: " Réseau GTB " }), { digitalTwinPath: "/a/b", contextName: "Réseau GTB" });
});

test("contexte absent : créé en type Network puis organ rattaché", async () => {
	const graph = fakeGraph();
	const organ = fakeOrgan();
	const r = await reg.registerOrganInNetworkContext(graph, organ, "Bacnet Network context", (n) => fakeContext(n));
	assert.equal(r.contextCreated, true);
	assert.equal(r.linked, true);
	assert.equal(graph.contexts.length, 1);
	assert.equal(organ.links, 1);
});

test("organ déjà rattaché : rien n'est refait au redémarrage", async () => {
	const ctx = fakeContext("Bacnet Network context");
	const graph = fakeGraph([ctx]);
	const organ = fakeOrgan([ctx.getId().get(), "autre-contexte"]);
	const r = await reg.registerOrganInNetworkContext(graph, organ, "Bacnet Network context", () => assert.fail("ne doit pas créer"));
	assert.deepEqual([r.contextCreated, r.linked, organ.links, graph.contexts.length], [false, false, 0, 1]);
	assert.equal(organ.refs.has("autre-contexte"), true);
});

test("nom déjà pris par un contexte d'un autre type : erreur, pas de second contexte", async () => {
	const graph = fakeGraph([fakeContext("Bacnet Network context", "SpatialContext")]);
	const organ = fakeOrgan();
	await assert.rejects(reg.registerOrganInNetworkContext(graph, organ, "Bacnet Network context", () => assert.fail("ne doit pas créer")), /type « SpatialContext »/);
	assert.deepEqual([graph.contexts.length, organ.links], [1, 0]);
});

test("jumeau numérique introuvable : erreur dédiée (arrêt de l'organ)", () => {
	const e = new reg.DigitalTwinNotFoundError("/x");
	assert.equal(e instanceof Error, true);
	assert.match(e.message, /DIGITAL_TWIN_PATH/);
});

test("loadDigitalTwin : rejette si le fichier n'existe pas ou n'est pas un graphe", async () => {
	const { spinalCore } = require("spinal-core-connectorjs_type");
	const original = spinalCore.load;
	try {
		spinalCore.load = (_c, _p, ok, ko) => ko();
		await assert.rejects(reg.loadDigitalTwin({}, "/absent"), reg.DigitalTwinNotFoundError);
		spinalCore.load = (_c, _p, ok) => ok({});
		await assert.rejects(reg.loadDigitalTwin({}, "/pas-un-graphe"), /pas un graphe/);
		const graph = { getContext: async () => undefined };
		spinalCore.load = (_c, _p, ok) => ok(graph);
		assert.equal(await reg.loadDigitalTwin({}, "/ok"), graph);
	} finally {
		spinalCore.load = original;
	}
});
