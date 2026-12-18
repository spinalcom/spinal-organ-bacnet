"use strict";
var __awaiter = (this && this.__awaiter) || function (thisArg, _arguments, P, generator) {
    function adopt(value) { return value instanceof P ? value : new P(function (resolve) { resolve(value); }); }
    return new (P || (P = Promise))(function (resolve, reject) {
        function fulfilled(value) { try { step(generator.next(value)); } catch (e) { reject(e); } }
        function rejected(value) { try { step(generator["throw"](value)); } catch (e) { reject(e); } }
        function step(result) { result.done ? resolve(result.value) : adopt(result.value).then(fulfilled, rejected); }
        step((generator = generator.apply(thisArg, _arguments || [])).next());
    });
};
var _a;
Object.defineProperty(exports, "__esModule", { value: true });
exports.ProfileManager = void 0;
const spinal_env_viewer_plugin_network_tree_service_1 = require("spinal-env-viewer-plugin-network-tree-service");
const spinal_env_viewer_graph_service_1 = require("spinal-env-viewer-graph-service");
const spinal_env_viewer_plugin_documentation_service_1 = require("spinal-env-viewer-plugin-documentation-service");
const bacnetEnum_1 = require("./bacnetEnum");
const EventEmitter = require("node:events");
class ProfileManager extends EventEmitter {
    constructor() {
        super();
        this._isProcessingQueue = false;
        this._boundProfiles = new Set();
        this._changeTimers = new Map();
        this._refreshing = new Set();
        this._refreshPending = new Set();
        this._profiles = new Map();
    }
    static getInstance() {
        if (!ProfileManager.instance) {
            ProfileManager.instance = new ProfileManager();
        }
        return ProfileManager.instance;
    }
    getProfileData(profileSpinalNode) {
        return __awaiter(this, void 0, void 0, function* () {
            // Wait if another process is currently processing the queue
            // This ensures that we don't have multiple processes trying to access the same profile data at the same time
            yield this._waitIfProcessing();
            const profileId = profileSpinalNode.getId().get();
            const profileData = this._profiles.get(profileId);
            if (profileData)
                return profileData;
            this._bindProfileNode(profileSpinalNode);
            this._isProcessingQueue = true;
            try {
                const data = yield this._fetchProfileData(profileSpinalNode);
                this._profiles.set(profileId, data);
                return data;
            }
            finally {
                this._isProcessingQueue = false;
            }
        });
    }
    _bindProfileNode(profileSpinalNode) {
        const profileId = profileSpinalNode.getId().get();
        if (this._boundProfiles.has(profileId))
            return;
        this._boundProfiles.add(profileId);
        profileSpinalNode.info.directModificationDate.bind(() => this.scheduleRefresh(profileSpinalNode), false);
    }
    /** relit le profil après un délai de calme : les modifications rapprochées sont regroupées */
    scheduleRefresh(profileSpinalNode) {
        const profileId = profileSpinalNode.getId().get();
        const previous = this._changeTimers.get(profileId);
        if (previous)
            clearTimeout(previous);
        const timer = setTimeout(() => {
            this._changeTimers.delete(profileId);
            void this.refreshProfile(profileSpinalNode);
        }, ProfileManager.changeDelayMs);
        this._changeTimers.set(profileId, timer);
    }
    /** relit le profil et émet « changed » ; une modification arrivée pendant la relecture en relance une */
    refreshProfile(profileSpinalNode) {
        return __awaiter(this, void 0, void 0, function* () {
            var _a, _b, _c, _d;
            const profileId = profileSpinalNode.getId().get();
            if (this._refreshing.has(profileId)) {
                this._refreshPending.add(profileId);
                return;
            }
            this._refreshing.add(profileId);
            try {
                do {
                    this._refreshPending.delete(profileId);
                    try {
                        const data = yield this._fetchProfileData(profileSpinalNode);
                        this._profiles.set(profileId, data);
                        const points = data.reduce((sum, el) => { var _a; return sum + (((_a = el.children) === null || _a === void 0 ? void 0 : _a.length) || 0); }, 0);
                        console.log(`[bindCallback] Profile "${(_d = (_c = (_a = profileSpinalNode.getName) === null || _a === void 0 ? void 0 : (_b = _a.call(profileSpinalNode)).get) === null || _c === void 0 ? void 0 : _c.call(_b)) !== null && _d !== void 0 ? _d : profileId}" updated: ${points} point(s) in ${data.length} interval(s)`);
                        this.emit("changed", { profileId, data });
                    }
                    catch (error) {
                        console.error("[bindCallback] Failed to refresh profile data", error);
                    }
                } while (this._refreshPending.has(profileId));
            }
            finally {
                this._refreshing.delete(profileId);
            }
        });
    }
    _waitIfProcessing() {
        return __awaiter(this, void 0, void 0, function* () {
            while (this._isProcessingQueue) {
                yield new Promise((resolve) => setTimeout(resolve, 500));
            }
        });
    }
    _fetchProfileData(profileNode) {
        return __awaiter(this, void 0, void 0, function* () {
            spinal_env_viewer_graph_service_1.SpinalGraphService._addNode(profileNode);
            const contextNode = yield this._getProfileContext(profileNode);
            if (!contextNode)
                throw new Error("Profile context not found");
            spinal_env_viewer_graph_service_1.SpinalGraphService._addNode(contextNode);
            const profileId = profileNode.getId().get();
            const contextId = contextNode.getId().get();
            const intervalsNodes = yield spinal_env_viewer_plugin_network_tree_service_1.DeviceProfileUtilities.getIntervalNodes(profileId, contextId);
            const promises = intervalsNodes.map((intervalNode) => this._getIntervalInfo(intervalNode));
            return Promise.all(promises).then((result) => this._filterIntervals(result));
        });
    }
    _getProfileContext(profileNode) {
        return __awaiter(this, void 0, void 0, function* () {
            const parents = yield profileNode.getParents("hasParts");
            const parent = parents[0];
            const contexts = yield parent.getParents("hasDevice");
            return contexts[0];
        });
    }
    _filterIntervals(monitors) {
        return __awaiter(this, void 0, void 0, function* () {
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
        });
    }
    _getIntervalInfo(intervalNodeRef) {
        return __awaiter(this, void 0, void 0, function* () {
            return Promise.all([this._getSharedAttributes(intervalNodeRef), this._getEndpointsObjectIds(intervalNodeRef)]).then(([monitoring, children]) => {
                return { monitoring, children };
            });
        });
    }
    _getSharedAttributes(intervalNode) {
        return __awaiter(this, void 0, void 0, function* () {
            const attributeCategory = "Supervision";
            const realNode = spinal_env_viewer_graph_service_1.SpinalGraphService.getRealNode(intervalNode.id.get());
            const attributes = yield spinal_env_viewer_plugin_documentation_service_1.serviceDocumentation.getAttributesByCategory(realNode, attributeCategory);
            return attributes.reduce((obj, attribute) => {
                const label = attribute.label.get();
                const value = attribute.value.get();
                if (label === "Monitoring")
                    obj.Monitoring = value;
                else if (label === "IntervalTime")
                    obj.IntervalTime = Number(value);
                return obj;
            }, { Monitoring: "", IntervalTime: 0 });
        });
    }
    _getEndpointsObjectIds(intervalNode) {
        return __awaiter(this, void 0, void 0, function* () {
            const intervalRealNode = spinal_env_viewer_graph_service_1.SpinalGraphService.getRealNode(intervalNode.id.get());
            const profileItems = yield intervalRealNode.getChildren(["hasIntervalTime"]);
            const promises = profileItems.map((item) => __awaiter(this, void 0, void 0, function* () {
                const { instance, savetimeseries } = yield this._getInstanceAnPriority(item);
                return { instance, savetimeseries, type: this._getBacnetObjectType(item) };
            }));
            return Promise.all(promises).then((result) => {
                return result.filter((item) => item.instance !== undefined);
            });
        });
    }
    _getInstanceAnPriority(item) {
        return __awaiter(this, void 0, void 0, function* () {
            const attributes = yield spinal_env_viewer_plugin_documentation_service_1.serviceDocumentation.getAttributesByCategory(item, "default");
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
        });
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
exports.ProfileManager = ProfileManager;
/**
 * Délai de regroupement des modifications d'un profil (ms). Plusieurs écritures rapprochées (réglages
 * successifs depuis le Studio, action groupée en plusieurs étapes) ne déclenchent qu'une relecture
 * et un seul « changed ». BACNET_PROFILE_CHANGE_DELAY_MS, 3000 par défaut.
 */
ProfileManager.changeDelayMs = Math.max(0, Number((_a = process.env.BACNET_PROFILE_CHANGE_DELAY_MS) !== null && _a !== void 0 ? _a : 3000) || 0);
exports.default = ProfileManager;
//# sourceMappingURL=profileManager.js.map