"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.ProfileManager = void 0;
const spinal_env_viewer_plugin_network_tree_service_1 = require("spinal-env-viewer-plugin-network-tree-service");
const spinal_env_viewer_graph_service_1 = require("spinal-env-viewer-graph-service");
const spinal_env_viewer_plugin_documentation_service_1 = require("spinal-env-viewer-plugin-documentation-service");
const bacnetEnum_1 = require("./bacnetEnum");
const EventEmitter = require("node:events");
class ProfileManager extends EventEmitter {
    static instance;
    _profiles;
    _isProcessingQueue = false;
    constructor() {
        super();
        this._profiles = new Map();
    }
    static getInstance() {
        if (!ProfileManager.instance) {
            ProfileManager.instance = new ProfileManager();
        }
        return ProfileManager.instance;
    }
    async getProfileData(profileSpinalNode) {
        // Wait if another process is currently processing the queue
        // This ensures that we don't have multiple processes trying to access the same profile data at the same time
        await this._waitIfProcessing();
        const profileId = profileSpinalNode.getId().get();
        const profileData = this._profiles.get(profileId);
        if (profileData)
            return profileData;
        this._bindProfileNode(profileSpinalNode);
        this._isProcessingQueue = true;
        try {
            const data = await this._fetchProfileData(profileSpinalNode);
            this._profiles.set(profileId, data);
            return data;
        }
        finally {
            this._isProcessingQueue = false;
        }
    }
    _bindProfileNode(profileSpinalNode) {
        profileSpinalNode.info.directModificationDate.bind(async () => {
            try {
                console.log("[bindCallback] Profil has been updated");
                const profileId = profileSpinalNode.getId().get();
                const data = await this._fetchProfileData(profileSpinalNode);
                this._profiles.set(profileId, data);
                console.log("[bindCallback] data => ", data);
                this.emit("changed", { profileId, data });
            }
            catch (error) {
                console.error("[bindCallback] Failed to refresh profile data", error);
            }
        }, false);
    }
    async _waitIfProcessing() {
        while (this._isProcessingQueue) {
            await new Promise((resolve) => setTimeout(resolve, 500));
        }
    }
    async _fetchProfileData(profileNode) {
        spinal_env_viewer_graph_service_1.SpinalGraphService._addNode(profileNode);
        const contextNode = await this._getProfileContext(profileNode);
        if (!contextNode)
            throw new Error("Profile context not found");
        spinal_env_viewer_graph_service_1.SpinalGraphService._addNode(contextNode);
        const profileId = profileNode.getId().get();
        const contextId = contextNode.getId().get();
        const intervalsNodes = await spinal_env_viewer_plugin_network_tree_service_1.DeviceProfileUtilities.getIntervalNodes(profileId, contextId);
        const promises = intervalsNodes.map((intervalNode) => this._getIntervalInfo(intervalNode));
        return Promise.all(promises).then((result) => this._filterIntervals(result));
    }
    async _getProfileContext(profileNode) {
        const parents = await profileNode.getParents("hasParts");
        const parent = parents[0];
        const contexts = await parent.getParents("hasDevice");
        return contexts[0];
    }
    async _filterIntervals(monitors) {
        const res = [];
        for (const monitor of monitors) {
            if (!monitor || monitor.monitoring.IntervalTime <= 0 || monitor.children.length <= 0)
                continue;
            const { monitoring, children } = monitor;
            res.push({
                interval: monitoring.IntervalTime,
                monitoring: monitoring.Monitoring,
                children,
            });
        }
        return res;
    }
    async _getIntervalInfo(intervalNodeRef) {
        return Promise.all([this._getSharedAttributes(intervalNodeRef), this._getEndpointsObjectIds(intervalNodeRef)]).then(([monitoring, children]) => {
            return { monitoring, children };
        });
    }
    async _getSharedAttributes(intervalNode) {
        const attributeCategory = "Supervision";
        const realNode = spinal_env_viewer_graph_service_1.SpinalGraphService.getRealNode(intervalNode.id.get());
        const attributes = await spinal_env_viewer_plugin_documentation_service_1.serviceDocumentation.getAttributesByCategory(realNode, attributeCategory);
        return attributes.reduce((obj, attribute) => {
            const label = attribute.label.get();
            const value = attribute.value.get();
            if (label === "Monitoring")
                obj.Monitoring = value;
            else if (label === "IntervalTime")
                obj.IntervalTime = Number(value);
            return obj;
        }, { Monitoring: "", IntervalTime: 0 });
    }
    async _getEndpointsObjectIds(intervalNode) {
        const intervalRealNode = spinal_env_viewer_graph_service_1.SpinalGraphService.getRealNode(intervalNode.id.get());
        const profileItems = await intervalRealNode.getChildren(["hasIntervalTime"]);
        const promises = profileItems.map(async (item) => {
            const { instance, savetimeseries } = await this._getInstanceAnPriority(item);
            return { instance, savetimeseries, type: this._getBacnetObjectType(item) };
        });
        return Promise.all(promises).then((result) => {
            return result.filter((item) => item.instance !== undefined);
        });
    }
    async _getInstanceAnPriority(item) {
        const attributes = await spinal_env_viewer_plugin_documentation_service_1.serviceDocumentation.getAttributesByCategory(item, "default");
        const result = { instance: undefined, savetimeseries: undefined };
        for (const attr of attributes) {
            const label = attr.label.get();
            const value = attr.value;
            if (label === "IDX")
                result.instance = parseInt(value.get()) + 1;
            else if (label.toLowerCase() === "savetimeseries")
                result.savetimeseries = value;
        }
        return result;
    }
    _getBacnetObjectType(item) {
        let type = item.getType().get();
        if (type.toLowerCase() == "loopvalue")
            type = "loop";
        const typeToKebabCase = type.replace(/[A-Z]/g, (match) => `_${match.toLowerCase()}`); // convert camelCase to kebab-case
        const objectName = `object_${typeToKebabCase}`.toUpperCase(); // convert to uppercase
        return bacnetEnum_1.BacnetEnum.ObjectTypes[objectName]; // convert type to bacnet object type enum
    }
}
exports.default = ProfileManager;
exports.ProfileManager = ProfileManager;
// async getIntervalsModel(profilId) {
//     return utilities
//         .getProfilIntervals(profilId)
//         .then((result) => {
//             const data = result.map(({ monitoring, children }) => {
//                 return {
//                     monitoring: monitoring.Monitoring,
//                     interval: monitoring.IntervalTime,
//                     children,
//                 };
//             });
//             const profilNode = SpinalGraphService.getRealNode(profilId);
//             return new SpinalMonitorInfoModel(profilNode, data);
//         })
//         .catch((err) => {
//             console.error(err);
//             return;
//         });
// }
//# sourceMappingURL=profileManager.js.map