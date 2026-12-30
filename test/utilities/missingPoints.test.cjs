/* Objets annoncés par l'automate mais absents du graphe : notés sur l'automate, et relus en mode « changed ». */
const assert = require("node:assert/strict");
const { test } = require("node:test");
const { Model } = require("spinal-core-connectorjs_type");
const { BACNET_VALUES_STATE } = require("spinal-model-bacnet");
const { findMissingPoints, serializeMissingPoints, parseMissingPoints } = require("../../dist/utilities/missingPoints");
const { SpinalDevice } = require("../../dist/modules/SpinalDevice");
const { SpinalNetworkUtilities } = require("../../dist/utilities/SpinalNetworkUtilities");
const BacnetUtilities = require("../../dist/utilities/BacnetUtilities").default;
const reader = require("../../dist/modules/SpinalObjectReader");

const obj = (type, instance) => ({ type, instance });
const detail = (type, instance, object_name) => ({ type: "binary_input", typeId: type, instance, object_name });

test("motif de chaque objet manquant ; un point déjà dans le graphe ne manque pas", () => {
	const requested = [obj(3, 1), obj(3, 2), obj(3, 3), obj(3, 4), obj(3, 5)];
	const details = [detail(3, 1, "A"), detail(3, 2, ""), detail(3, 4, "D"), detail(3, 5, "")];
	assert.deepEqual(findMissingPoints(requested, details, { "3_1": {}, "3_5": {} }), [
		{ type: 3, instance: 2, reason: "noName" },
		{ type: 3, instance: 3, reason: "unread" },
		{ type: 3, instance: 4, reason: "notCreated" },
	]);
});

test("lecture de certains types seulement : le constat des autres types est gardé", () => {
	const previous = serializeMissingPoints([{ type: 3, instance: 2, reason: "noName" }, { type: 5, instance: 9, reason: "unread" }], [3, 5], "", {}, 1);
	const next = parseMissingPoints(serializeMissingPoints([], [3], previous, {}, 2));
	assert.deepEqual(next, { at: 2, total: 1, items: [{ type: 5, instance: 9, reason: "unread" }] });
	assert.equal(serializeMissingPoints([], [3], previous, { "5_9": {} }), "", "créé depuis : plus rien ne manque");
	assert.equal(parseMissingPoints("{abîmé"), null);
	const many = Array.from({ length: 500 }, (_, instance) => ({ type: 3, instance, reason: "unread" }));
	const big = parseMissingPoints(serializeMissingPoints(many, [3], "", {}));
	assert.deepEqual([big.total, big.items.length], [500, 200]);
});

function setup(answers) {
	const graph = {};
	const saved = [
		[BacnetUtilities, "_getDeviceObjectList"], [BacnetUtilities, "_getObjectDetail"],
		[SpinalNetworkUtilities, "createEndpointsInGroup"], [SpinalNetworkUtilities, "_getAllEndpointsInGraph"],
	].map(([target, key]) => [target, key, Object.prototype.hasOwnProperty.call(target, key), target[key]]);
	BacnetUtilities._getDeviceObjectList = async () => [1, 2, 3].map((i) => ({ value: obj(3, i) }));
	BacnetUtilities._getObjectDetail = async () => answers.details;
	SpinalNetworkUtilities.createEndpointsInGroup = async (_c, _d, _g, items) => items.filter((i) => i.object_name).map((i) => (graph[`${i.typeId}_${i.instance}`] = {}));
	SpinalNetworkUtilities._getAllEndpointsInGraph = async () => graph;
	const info = new Model();
	info.add_attr({ name: "CTA" });
	const model = new Model();
	model.add_attr({ state: BACNET_VALUES_STATE.wait, progress: 0, sensor: [3] });
	model.changeState = (state) => model.state.set(state);
	const restore = () => saved.forEach(([target, key, own, value]) => (own ? (target[key] = value) : delete target[key]));
	return { node: { info }, model, restore };
}

test("lecture complète : la liste est posée sur l'automate, puis vidée quand tout est créé", async () => {
	const answers = { details: [detail(3, 1, "A"), detail(3, 2, "")] };
	const { node, model, restore } = setup(answers);
	try {
		const device = new SpinalDevice({ name: "CTA", address: "10.0.0.1", deviceId: 1 });
		assert.equal(await device.createDeviceItemList({}, node, model), true);
		assert.deepEqual(parseMissingPoints(node.info.missingPoints.get()).items, [
			{ type: 3, instance: 2, reason: "noName" },
			{ type: 3, instance: 3, reason: "unread" },
		]);
		answers.details = [detail(3, 1, "A"), detail(3, 2, "B"), detail(3, 3, "C")];
		assert.equal(await device.createDeviceItemList({}, node, model), true);
		assert.equal(node.info.missingPoints.get(), "");
	} finally {
		restore();
	}
});

test("rien ne manque : aucun attribut ajouté à l'automate", async () => {
	const { node, model, restore } = setup({ details: [detail(3, 1, "A"), detail(3, 2, "B"), detail(3, 3, "C")] });
	try {
		assert.equal(await new SpinalDevice({ name: "CTA", address: "10.0.0.1", deviceId: 1 }).createDeviceItemList({}, node, model), true);
		assert.equal(node.info.missingPoints, undefined);
	} finally {
		restore();
	}
});

test("mode « changed » : automate inchangé mais incomplet, relu", async () => {
	const { SpinalBmsEndpoint, SpinalBmsEndpointGroup } = require("spinal-model-bmsnetwork");
	const read = BacnetUtilities._getPropertyValue;
	const create = SpinalDevice.prototype.createDeviceItemList;
	let reads = 0;
	BacnetUtilities._getPropertyValue = async () => ({ database_revision: 7 });
	SpinalDevice.prototype.createDeviceItemList = async () => (reads++, true);
	try {
		const run = async (missingPoints) => {
			const { model, restore } = setup({ details: [] });
			restore();
			model.add_attr({ mode: "changed" });
			const info = new Model();
			info.add_attr({ name: "CTA", databaseRevision: 7, missingPoints });
			const group = { getChildren: async (rel) => (rel[0] === SpinalBmsEndpoint.relationName ? [{}] : []) };
			const node = { info, getChildren: async (rel) => (rel[0] === SpinalBmsEndpointGroup.relationName ? [group] : []) };
			return reader.processObjectReadJob({ device: { deviceId: 1, address: "10.0.0.1", name: "CTA" }, node, context: {}, model, attempt: 1 }, { retry: false, final: false });
		};
		assert.equal(await run(serializeMissingPoints([{ type: 3, instance: 2, reason: "noName" }], [3], "", {})), "success");
		assert.equal(await run(""), "skipped");
		assert.equal(reads, 1);
	} finally {
		BacnetUtilities._getPropertyValue = read;
		SpinalDevice.prototype.createDeviceItemList = create;
	}
});
