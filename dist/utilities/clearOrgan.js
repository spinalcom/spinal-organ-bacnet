"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.clearOrgan = clearOrgan;
const spinal_model_bmsnetwork_1 = require("spinal-model-bmsnetwork");
const displayLog_1 = __importDefault(require("./displayLog"));
async function clearOrgan(organModel) {
    const references = await getAllOrganReferences(organModel);
    const promises = references.map(clearReference);
    return Promise.all(promises)
        .then(async (result) => {
        organModel.rem_attr("discover");
        organModel.rem_attr("listener");
        organModel.rem_attr("pilot");
        await organModel.initializeModelsList(); // Reinitialize the models list after clearing the organ model
        console.log("Successfully cleared organ references:", result);
        return result;
    })
        .catch((err) => {
        displayLog_1.default.error("Failed to clear organ", err);
        process.exit(1);
    });
}
function getAllOrganReferences(organModel) {
    const ptrList = organModel.references._attribute_names.map((name) => organModel.references[name]);
    const promises = ptrList.map(_loadPtr);
    return Promise.allSettled(promises).then((result) => {
        const failures = result.filter((element) => element.status === "rejected");
        if (failures.length > 0) {
            throw new Error(`Failed to load ${failures.length} organ reference(s)`);
        }
        const references = [];
        for (const element of result) {
            if (element.status === "fulfilled")
                references.push(element.value);
        }
        return references;
    });
}
async function clearReference(reference) {
    const { devices, endpoints } = await getAndClearDeviceAndEndpointsFromOrgan(reference);
    console.log(`Clearing reference: ${reference.getName().get()} with ${devices.length} devices and ${endpoints.length} endpoints.`);
    // devices.forEach(clearDevice);
    // endpoints.forEach(clearEndpoint);
    console.log(`[clearReference] ${devices.length} devices and ${endpoints.length} endpoints cleared`);
}
async function getAndClearDeviceAndEndpointsFromOrgan(organNode) {
    const data = { devices: [], endpoints: [] };
    const context = await organNode.findOneParent(["hasBmsNetworkOrgan"], (node) => node.getType().get() === "Network");
    if (!context)
        return data;
    return organNode
        .findInContext(context, (node) => {
        try {
            if (node.getType().get() === spinal_model_bmsnetwork_1.SpinalBmsDevice.nodeTypeName) {
                data.devices.push(node);
                clearDevice(node);
            }
            else if (node.getType().get() === spinal_model_bmsnetwork_1.SpinalBmsEndpoint.nodeTypeName) {
                data.endpoints.push(node);
                clearEndpoint(node);
            }
            return true;
        }
        catch (error) {
            return false;
        }
    })
        .then(() => {
        return data;
    });
}
function clearEndpoint(endpoint) {
    endpoint.info.rem_attr("pilot");
}
function clearDevice(device) {
    device.info.rem_attr("listener");
}
function _loadPtr(ptr) {
    return new Promise((resolve, reject) => {
        ptr.load((node) => {
            resolve(node);
        });
    });
}
//# sourceMappingURL=clearOrgan.js.map