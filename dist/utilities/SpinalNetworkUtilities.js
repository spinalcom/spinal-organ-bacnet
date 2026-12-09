"use strict";
/*
 * Copyright 2022 SpinalCom - www.spinalcom.com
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
exports.SpinalNetworkUtilities = void 0;
const spinal_model_bmsnetwork_1 = require("spinal-model-bmsnetwork");
const spinal_model_graph_1 = require("spinal-model-graph");
const spinal_env_viewer_plugin_documentation_service_1 = require("spinal-env-viewer-plugin-documentation-service");
const spinal_models_documentation_1 = require("spinal-models-documentation");
const SpinalDevice_1 = require("../modules/SpinalDevice");
const GlobalVariables_1 = require("./GlobalVariables");
const spinal_env_viewer_graph_service_1 = require("spinal-env-viewer-graph-service");
const Functions_1 = require("./Functions");
const debugLog_1 = require("./debugLog");
const communicationControlEndpoints_1 = require("../indicators/communicationControlEndpoints");
const bmsTypeNames = [spinal_model_bmsnetwork_1.SpinalBmsNetwork.nodeTypeName, spinal_model_bmsnetwork_1.SpinalBmsDevice.nodeTypeName, spinal_model_bmsnetwork_1.SpinalBmsEndpointGroup.nodeTypeName, spinal_model_bmsnetwork_1.SpinalBmsEndpoint.nodeTypeName];
class SpinalNetworkUtilitiesClass {
    static _instance;
    _timeSeriesService = null;
    _indicatorsContexts = new WeakMap();
    constructor() { }
    static getIntance() {
        if (!this._instance)
            this._instance = new SpinalNetworkUtilitiesClass();
        return this._instance;
    }
    ////////////////////////////////////////////////////////////////////////
    ////              INITIALIZATION FUNCTIONS FOR MODELS              ////
    ////////////////////////////////////////////////////////////////////////
    async initSpinalDiscoverNetwork(spinalModel) {
        const { graph, organ, context } = await this._getSpinalDiscoverModel(spinalModel);
        const network = await this._getOrCreateNetworkNode(context, organ, spinalModel.network.get());
        return { graph, context, organ, network };
    }
    getTimeSeriesInstance() {
        if (!this._timeSeriesService)
            this._timeSeriesService = new spinal_model_bmsnetwork_1.SpinalServiceTimeseries();
        return this._timeSeriesService;
    }
    async getOrCreateIndicatorsContext(graph) {
        const contextName = process.env.INDICATORS_CONTEXT_NAME?.trim();
        if (!contextName)
            throw new Error("Environment variable INDICATORS_CONTEXT_NAME is missing");
        let contextsByName = this._indicatorsContexts.get(graph);
        if (!contextsByName) {
            contextsByName = new Map();
            this._indicatorsContexts.set(graph, contextsByName);
        }
        let contextPromise = contextsByName.get(contextName);
        if (!contextPromise) {
            contextPromise = this._findOrCreateIndicatorsContext(graph, contextName);
            contextsByName.set(contextName, contextPromise);
        }
        try {
            return await contextPromise;
        }
        catch (error) {
            contextsByName.delete(contextName);
            throw error;
        }
    }
    async _findOrCreateIndicatorsContext(graph, contextName) {
        const existingContext = await graph.getContext(contextName);
        if (existingContext) {
            if (!(existingContext instanceof spinal_model_graph_1.SpinalContext)) {
                throw new Error(`Graph child "${contextName}" is not a SpinalContext`);
            }
            return existingContext;
        }
        return graph.addContext(new spinal_model_graph_1.SpinalContext(contextName));
    }
    async updateCommunicationControlEndpoints(deviceNode, indicatorContext, snapshot, recordTimeSeries = true, trigger) {
        for (const profile of (0, communicationControlEndpoints_1.getEnabledCommunicationControlProfiles)(trigger)) {
            await this._updateCommunicationControlProfile(deviceNode, indicatorContext, snapshot, profile, recordTimeSeries);
        }
    }
    async _updateCommunicationControlProfile(deviceNode, indicatorContext, snapshot, profile, recordTimeSeries) {
        const existingGroups = await deviceNode.getChildren([profile.relation]);
        const existingGroup = existingGroups.find((group) => group.info?.idNetwork?.get() === profile.id);
        const groupNode = existingGroup ? await this._updateControlPointGroupNode(existingGroup, profile) : await this._createControlPointGroupNode(deviceNode, profile);
        const existingEndpoints = await groupNode.getChildren([spinal_model_bmsnetwork_1.SpinalBmsEndpoint.relationName]);
        const endpointsById = this._convertExtingEndpointsToMap(existingEndpoints);
        const endpointInfos = (0, communicationControlEndpoints_1.getCommunicationControlEndpoints)(snapshot, profile);
        const historyTimestamp = Date.now();
        const promises = endpointInfos.map((endpointInfo) => {
            const existingEndpoint = endpointsById.get(endpointInfo.id);
            return existingEndpoint ? this._updateCommunicationControlEndpoint(existingEndpoint, endpointInfo, profile, recordTimeSeries, historyTimestamp) : this._createCommunicationControlEndpoint(groupNode, indicatorContext, endpointInfo, profile, recordTimeSeries, historyTimestamp);
        });
        return Promise.all(promises).then(async () => {
            await this._addControlPointToContext(groupNode, profile.relation, indicatorContext);
            await this._removeObsoleteCommunicationControlEndpoints(groupNode, existingEndpoints, endpointInfos);
        });
    }
    async _createCommunicationControlEndpoint(groupNode, indicatorContext, endpointInfo, profile, recordTimeSeries, historyTimestamp) {
        const endpointNode = await this.createControlPointNode(endpointInfo, spinal_model_bmsnetwork_1.SpinalBmsEndpoint.nodeTypeName);
        await groupNode.addChildInContext(endpointNode, spinal_model_bmsnetwork_1.SpinalBmsEndpoint.relationName, spinal_model_graph_1.SPINAL_RELATION_PTR_LST_TYPE, indicatorContext);
        await this._completeCommunicationControlEndpoint(endpointNode, endpointInfo, profile, recordTimeSeries, historyTimestamp);
    }
    async _updateCommunicationControlEndpoint(endpointNode, endpointInfo, profile, recordTimeSeries, historyTimestamp) {
        const element = await endpointNode.getElement(true);
        if (!element)
            throw new Error(`Failed to load control endpoint "${endpointInfo.name}"`);
        if (this._hasEndpointChanges(endpointInfo, element))
            await this.updateControlPointNode(endpointNode, endpointInfo);
        await this._completeCommunicationControlEndpoint(endpointNode, endpointInfo, profile, recordTimeSeries, historyTimestamp);
    }
    async _completeCommunicationControlEndpoint(endpointNode, endpointInfo, profile, recordTimeSeries, historyTimestamp) {
        const endpointConfig = profile.endpoints.find((endpoint) => endpoint.id === endpointInfo.id);
        if (endpointConfig?.timeSeriesStatusMap) {
            await this._createControlPointValueLegend(endpointNode, endpointConfig.timeSeriesStatusMap);
        }
        const value = (0, communicationControlEndpoints_1.getCommunicationControlEndpointTimeSeriesValue)(endpointInfo.id, endpointInfo.currentValue, profile);
        if (recordTimeSeries && typeof value === "number") {
            spinal_env_viewer_graph_service_1.SpinalGraphService._addNode(endpointNode);
            const saved = await this.getTimeSeriesInstance().insertFromEndpoint(endpointNode.getId().get(), value, historyTimestamp);
            if (!saved)
                throw new Error(`Failed to record time series for control endpoint "${endpointInfo.name}"`);
        }
    }
    async _createControlPointValueLegend(controlPointNode, statusMap) {
        const first = Object.entries(statusMap)[0];
        if (!first)
            return; // No entries in the status map, nothing to create
        const [firstStatus, firstValue] = first;
        await spinal_env_viewer_plugin_documentation_service_1.serviceDocumentation.addAttributeByCategoryName(controlPointNode, "value legend", String(firstValue), firstStatus);
        const remainingEntries = Object.entries(statusMap).slice(1);
        await Promise.all(remainingEntries.map(([status, value]) => spinal_env_viewer_plugin_documentation_service_1.serviceDocumentation.addAttributeByCategoryName(controlPointNode, "value legend", String(value), status)));
    }
    async _removeObsoleteCommunicationControlEndpoints(groupNode, existingEndpoints, endpointInfos) {
        const currentEndpointIds = new Set(endpointInfos.map((endpointInfo) => endpointInfo.id));
        const obsoleteEndpoints = existingEndpoints.filter((endpointNode) => {
            const id = endpointNode.info?.idNetwork?.get();
            return typeof id === "string" && /^bacnet_(?:indicator|ping)_/.test(id) && !currentEndpointIds.has(id);
        });
        await Promise.all(obsoleteEndpoints.map((endpointNode) => groupNode.removeChild(endpointNode, spinal_model_bmsnetwork_1.SpinalBmsEndpoint.relationName, spinal_model_graph_1.SPINAL_RELATION_PTR_LST_TYPE)));
    }
    _hasEndpointChanges(endpointInfo, element) {
        return Object.entries(endpointInfo).some(([key, value]) => {
            const modelValue = element[key];
            const currentValue = modelValue && typeof modelValue.get === "function" ? modelValue.get() : modelValue;
            return !Object.is(currentValue, value);
        });
    }
    _convertExtingEndpointsToMap(existingEndpoints) {
        const endpointsById = new Map();
        for (const endpointNode of existingEndpoints) {
            const id = endpointNode.info?.idNetwork?.get();
            if (typeof id === "string" && id.length > 0)
                endpointsById.set(id, endpointNode);
        }
        return endpointsById;
    }
    async _createControlPointGroupNode(deviceNode, profile) {
        const groupInfo = {
            id: profile.id,
            name: profile.name,
            type: spinal_model_bmsnetwork_1.SpinalBmsEndpointGroup.nodeTypeName,
            path: "",
            indicatorProfile: profile.indicatorProfile,
        };
        const groupNode = await this.createControlPointNode(groupInfo, spinal_model_bmsnetwork_1.SpinalBmsEndpointGroup.nodeTypeName);
        await deviceNode.addChild(groupNode, profile.relation, spinal_model_graph_1.SPINAL_RELATION_PTR_LST_TYPE);
        return groupNode;
    }
    async _updateControlPointGroupNode(groupNode, profile) {
        const groupInfo = {
            id: profile.id,
            name: profile.name,
            type: spinal_model_bmsnetwork_1.SpinalBmsEndpointGroup.nodeTypeName,
            path: "",
            indicatorProfile: profile.indicatorProfile,
        };
        return this.updateControlPointNode(groupNode, groupInfo);
    }
    async _addControlPointToContext(cpProfileNode, relationName, indicatorContext) {
        const indicatorInContext = await indicatorContext.getChildren([relationName]);
        const isAlreadyInContext = indicatorInContext.some((child) => child.getId().get() === cpProfileNode.getId().get());
        if (!isAlreadyInContext) {
            await indicatorContext.addChildInContext(cpProfileNode, relationName, spinal_model_graph_1.SPINAL_RELATION_PTR_LST_TYPE, indicatorContext);
        }
        return cpProfileNode;
    }
    async initSpinalBacnetValueModel(spinalModel) {
        const { node, context, network, organ } = await spinalModel.getAllItem();
        // if (node) SpinalGraphService._addNode(node);
        // if (context) SpinalGraphService._addNode(context);
        // if (graph) SpinalGraphService._addNode(graph);
        // if (network) SpinalGraphService._addNode(network);
        // const networkService: NetworkService = new NetworkService(false);
        // const organNetwork = {
        //    contextName: context.getName().get(),
        //    contextType: context.getType().get(),
        //    networkType: network.getType().get(),
        //    networkName: network.getName().get()
        // };
        // await networkService.init(graph, organNetwork);
        return { device: node, context, network, organ };
    }
    async initSpinalListenerModel(spinalModel) {
        const spinalDevice = new SpinalDevice_1.SpinalDevice();
        await spinalDevice.initExistingDevice(spinalModel);
        return spinalDevice;
    }
    /////////////////////////////////////////////////////////////
    //                BMS NETWORK FUNCTIONS                    //
    /////////////////////////////////////////////////////////////
    async updateEndpointInGraph(spinalDevice, children) {
        const deviceNode = spinalDevice.getBmsDeviceNode();
        if (!deviceNode)
            throw new Error("Device node not found in graph");
        let endpointsObj = await this._getAllEndpointsInGraph(deviceNode);
        const missingEndpoints = children.filter((child) => !endpointsObj[`${child.type}_${child.id}`]).map((child) => ({ instance: child.id, type: child.type }));
        if (missingEndpoints.length > 0) {
            await spinalDevice.checkAndCreateEndpointsIfNotExist(missingEndpoints);
            endpointsObj = await this._getAllEndpointsInGraph(deviceNode);
        }
        const updates = [];
        for (const child of children) {
            const endpointKey = `${child.type}_${child.id}`;
            const endpointNode = endpointsObj[endpointKey];
            if (endpointNode) {
                const saveTimeSeries = spinalDevice.shouldSaveTimeSeries({ instance: child.id, type: child.type });
                updates.push({
                    endpointNode,
                    currentValue: child.currentValue,
                    promise: this._updateEndpointNodeValue(endpointNode, child.currentValue, saveTimeSeries),
                });
            }
            else {
                console.error(`[updateEndpointInGraph] [${spinalDevice.Name}] - Failed to create missing endpoint ${child.id} of type ${child.type}`);
            }
        }
        return this._handleEndpointUpdatesAndLogResponse(updates, spinalDevice);
    }
    _handleEndpointUpdatesAndLogResponse(updates, spinalDevice) {
        return Promise.allSettled(updates.map(({ promise }) => promise)).then((results) => {
            return results.map((result, index) => {
                const { endpointNode, currentValue } = updates[index];
                const endpointName = endpointNode.getName().get();
                if (result.status === "fulfilled") {
                    console.log(`[mapCallback] [_handleEndpointUpdatesAndLogResponse] [${spinalDevice.Name}] - "${endpointName}" updated successfully with value: ${currentValue}`);
                    return result.value;
                }
                console.error(`[mapCallback] [_handleEndpointUpdatesAndLogResponse] [${spinalDevice.Name}] - Failed to update "${endpointName}"`);
                return false;
            });
        });
    }
    async _updateEndpointNodeValue(endpointNode, newValue, saveTimeSeries = false, itsBitStringChild = false) {
        const element = await endpointNode.getElement(true);
        if (!element) {
            console.error(`[updateEndpointNodeValue] - Failed to get element for endpoint node: ${endpointNode.getName().get()}`);
            return false;
        }
        const previousValue = element.currentValue?.get();
        const shouldSaveTimeSeries = saveTimeSeries === true || (saveTimeSeries === "onChange" && previousValue != newValue);
        if (element.currentValue)
            element.currentValue.set(newValue);
        if (endpointNode.info.currentValue)
            endpointNode.info.currentValue.set(newValue);
        if (shouldSaveTimeSeries && (typeof newValue === "number" || typeof newValue === "boolean" || !isNaN(newValue))) {
            spinal_env_viewer_graph_service_1.SpinalGraphService._addNode(endpointNode);
            const timeSeriesService = this.getTimeSeriesInstance();
            await timeSeriesService.pushFromEndpoint(endpointNode.getId().get(), Number(newValue));
        }
        const { typeId } = endpointNode.info.get();
        if (typeId === GlobalVariables_1.ObjectTypes.OBJECT_BITSTRING_VALUE && !itsBitStringChild) {
            await this.updateBitStringEndpointValue(endpointNode, newValue, saveTimeSeries);
        }
        return true;
    }
    async _getAllEndpointsInGraph(deviceNode) {
        const endpointGroups = await deviceNode.getChildren([spinal_model_bmsnetwork_1.SpinalBmsEndpointGroup.relationName]);
        const promises = endpointGroups.map(async (group) => {
            const endpointsObj = {};
            const typeId = group.info?.idNetwork?.get();
            const children = await group.getChildren([spinal_model_bmsnetwork_1.SpinalBmsEndpoint.relationName]);
            children.forEach((child) => {
                const idNetwork = child.info?.idNetwork?.get();
                if (typeof idNetwork !== "undefined" && idNetwork !== null)
                    endpointsObj[`${typeId}_${idNetwork}`] = child;
            });
            return endpointsObj;
        });
        return Promise.allSettled(promises).then((results) => {
            return results.reduce((acc, result) => {
                if (result.status === "fulfilled")
                    return { ...acc, ...result.value };
                return acc;
            }, {});
        });
    }
    async createEndpointsInGroup(context, device, endpointGroupName, endpointArray) {
        const endpointGroup = await this._createEndpointsGroup(context, device, endpointGroupName);
        const deviceName = device.info?.name?.get();
        // const groupId = endpointGroup.id.get();
        const endpointsNode = await this._createEndpointByArray(context, endpointGroup, endpointArray, deviceName);
        if (endpointGroup.info?.idNetwork?.get() == GlobalVariables_1.ObjectTypes.OBJECT_BITSTRING_VALUE) {
            await this._createBitStringSubEndpoints(context, endpointsNode, deviceName);
        }
        return endpointsNode;
    }
    async _createEndpointsGroup(context, deviceNode, endpointGroupName) {
        const groupNetworkId = GlobalVariables_1.ObjectTypes[`object_${endpointGroupName}`.toUpperCase()];
        const deviceName = deviceNode.info?.name?.get();
        const alreadyExist = await this._itemExistInChild(deviceNode, spinal_model_bmsnetwork_1.SpinalBmsEndpointGroup.relationName, groupNetworkId);
        const groupInfo = {
            name: endpointGroupName,
            id: groupNetworkId,
            type: spinal_model_bmsnetwork_1.SpinalBmsEndpointGroup.nodeTypeName,
            path: "",
        };
        if (alreadyExist) {
            (0, debugLog_1.debugLog)(`[_createEndpointsGroup] ${deviceName} - endpoint group "${endpointGroupName}" already exists, updating it, with info:`, groupInfo);
            return this.updateNetworkElementNode(alreadyExist, groupInfo);
        }
        (0, debugLog_1.debugLog)(`[_createEndpointsGroup] ${deviceName} - creating endpoint group "${endpointGroupName}" with info:`, groupInfo);
        const endpointGroup = await this.createNetworkElementNode(groupInfo, spinal_model_bmsnetwork_1.SpinalBmsEndpointGroup.nodeTypeName);
        return deviceNode.addChildInContext(endpointGroup, spinal_model_bmsnetwork_1.SpinalBmsEndpointGroup.relationName, spinal_model_graph_1.SPINAL_RELATION_PTR_LST_TYPE, context);
    }
    async _createBitStringSubEndpoints(context, endpointsNode, deviceName) {
        const promises = endpointsNode.map(async (endpointNode) => this._createOrUpdateEndpointsByBitStringValue(context, endpointNode, deviceName));
        return Promise.allSettled(promises).then((results) => {
            return results.filter((result) => result.status === "fulfilled").map((result) => result.value);
        });
    }
    async _createOrUpdateEndpointsByBitStringValue(context, endpointNode, deviceName) {
        const element = await endpointNode.getElement(true);
        const bitText = element.bit_text.get();
        const value = element.currentValue.get();
        const convertedValueToEndpointInfo = this._convertBitStringValueToEndpointInfo(value, bitText, endpointNode.info.get());
        return this._createEndpointByArray(context, endpointNode, convertedValueToEndpointInfo, deviceName).then(() => endpointNode);
    }
    async updateBitStringEndpointValue(endpointNode, newValue, saveTimeSeries = false) {
        const children = await endpointNode.getChildren([spinal_model_bmsnetwork_1.SpinalBmsEndpoint.relationName]);
        const childrenObj = children.reduce((acc, child) => {
            const idNetwork = child.info?.idNetwork?.get();
            if (typeof idNetwork === "undefined" || idNetwork === null)
                return acc;
            return { ...acc, [idNetwork]: child };
        }, {});
        const bitText = (await endpointNode.getElement(true)).bit_text.get();
        const convertedValueToEndpointInfo = this._convertBitStringValueToEndpointInfo(newValue, bitText, endpointNode.info.get());
        const promises = [];
        for (const endpoint of convertedValueToEndpointInfo) {
            const childFound = childrenObj[endpoint.id];
            if (childFound)
                promises.push(this._updateEndpointNodeValue(childFound, endpoint.currentValue, saveTimeSeries, true));
        }
        return Promise.allSettled(promises).then((results) => {
            return endpointNode;
        });
    }
    _convertBitStringValueToEndpointInfo(value, bitText, parentInfo) {
        const bitStringArray = (0, Functions_1.decodeBitStringValue)(value, bitText);
        return bitStringArray.map((bit) => ({
            id: `${parentInfo.idNetwork}_${bit.id}`,
            typeId: parentInfo.typeId,
            path: ` ${parentInfo.name}/${bit.name}`,
            currentValue: bit.value,
            present_value: bit.value,
            name: bit.name,
            type: spinal_model_bmsnetwork_1.SpinalBmsEndpoint.nodeTypeName,
        }));
    }
    async _createEndpointByArray(context, groupNode, endpointArray, deviceName) {
        const endpointAlreadyCreated = await this._getChildrenAsObj(groupNode, spinal_model_bmsnetwork_1.SpinalBmsEndpoint.relationName);
        const groupName = groupNode.info?.name?.get();
        const promises = endpointArray.map(async (endpointInfo) => {
            endpointInfo = this._formatEndpointCreationInfo(endpointInfo);
            const endpointInfoIsValid = this._checkIfInfoIsValid(endpointInfo, deviceName, groupName);
            if (!endpointInfoIsValid.valid) {
                throw `A required endpoint information is not valid: ${endpointInfoIsValid.message}`;
            }
            const existingEndpoint = endpointAlreadyCreated[endpointInfo.id];
            if (existingEndpoint) {
                (0, debugLog_1.debugLog)(`[mapCallback] [_createEndpointByArray] [${deviceName}] - [${groupName}] - endpoint "${endpointInfo.name}" already exists, updating it with new info`, endpointInfo);
                return this.updateNetworkElementNode(existingEndpoint, endpointInfo);
            }
            (0, debugLog_1.debugLog)(`[mapCallback] [_createEndpointByArray] [${deviceName}] - [${groupName}] - creating endpoint "${endpointInfo.name}" with info`, endpointInfo);
            const node = await this.createNetworkElementNode(endpointInfo, spinal_model_bmsnetwork_1.SpinalBmsEndpoint.nodeTypeName);
            return groupNode.addChildInContext(node, spinal_model_bmsnetwork_1.SpinalBmsEndpoint.relationName, spinal_model_graph_1.SPINAL_RELATION_PTR_LST_TYPE, context);
        });
        return Promise.allSettled(promises).then((results) => {
            const result = [];
            let index = 0;
            for (const res of results) {
                if (res.status === "fulfilled")
                    result.push(res.value);
                else {
                    endpointArray[index] && console.error(`[thenCallback] [_createEndpointByArray] Failed to create/update endpoint "${endpointArray[index].name}"`, res.reason);
                }
                index++;
            }
            return result;
        });
    }
    _formatEndpointCreationInfo(endpointInfo) {
        return {
            id: endpointInfo.id ?? endpointInfo.instance,
            typeId: endpointInfo.typeId,
            path: endpointInfo.path || "",
            currentValue: endpointInfo.currentValue ?? endpointInfo.present_value,
            name: endpointInfo.name || endpointInfo.object_name,
            type: spinal_model_bmsnetwork_1.SpinalBmsEndpoint.nodeTypeName,
            description: endpointInfo.description,
            max_pres_value: endpointInfo.max_pres_value ?? "",
            min_pres_value: endpointInfo.min_pres_value ?? "",
            unit: endpointInfo.unit || "",
            ...(endpointInfo.bit_text && { bit_text: endpointInfo.bit_text }),
        };
    }
    async updateNetworkElementNode(node, newInfo) {
        (0, debugLog_1.debugLog)(`[updateNetworkElementNode] Updating ${node.info?.name?.get()}`, newInfo);
        return this._updateNetworkElementNode(node, newInfo);
    }
    async updateControlPointNode(node, newInfo) {
        const name = node.info?.name?.get();
        // debugLog(`[updateControlPointNode] Starting update of "${name}"`);
        try {
            return await this._updateNetworkElementNode(node, newInfo, true);
        }
        finally {
            // debugLog(`[updateControlPointNode] Finished update of "${name}"`);
        }
    }
    async _updateNetworkElementNode(node, newInfo, isControlPoint = false) {
        const element = await node.getElement(true);
        this._updateElementInfo(element, newInfo, isControlPoint);
        this._modifyNodeInfo(node, element, isControlPoint);
        await this._createOrUpdateAttributesFromElement(node, element);
        return node;
    }
    async createNetworkElementNode(nodeInfo, type) {
        const element = this._createBmsElementFromType(nodeInfo, type);
        if (!element)
            throw new Error(`Unsupported BMS node type: ${type}`);
        return this._createBmsNodeFromElement(element);
    }
    async createControlPointNode(nodeInfo, type) {
        const name = nodeInfo.name;
        (0, debugLog_1.debugLog)(`[createControlPointNode] Starting creation of "${name}" (${type})`);
        try {
            if (type !== spinal_model_bmsnetwork_1.SpinalBmsEndpoint.nodeTypeName && type !== spinal_model_bmsnetwork_1.SpinalBmsEndpointGroup.nodeTypeName) {
                throw new Error(`Unsupported control point node type: ${type}`);
            }
            const element = this._createBmsElementFromType(nodeInfo, type);
            if (!element)
                throw new Error(`Failed to create control point node of type: ${type}`);
            return await this._createBmsNodeFromElement(element, true);
        }
        finally {
            (0, debugLog_1.debugLog)(`[createControlPointNode] Finished creation of "${name}" (${type})`);
        }
    }
    _updateElementInfo(element, newInfo, isControlPoint = false) {
        const updateAttribute = isControlPoint ? this._checkIfValueIsValidAndUpdateControlPoint.bind(this) : this._checkIfValueIsValidAndUpdate.bind(this);
        for (const key in newInfo) {
            const value = newInfo[key];
            updateAttribute(element, key, value, element.name.get());
        }
    }
    _createBmsElementFromType(nodeInfo, type) {
        nodeInfo.type = type;
        switch (type) {
            case spinal_model_bmsnetwork_1.SpinalBmsNetwork.nodeTypeName:
                return new spinal_model_bmsnetwork_1.SpinalBmsNetwork(nodeInfo.name, type);
            case spinal_model_bmsnetwork_1.SpinalBmsDevice.nodeTypeName:
                return new spinal_model_bmsnetwork_1.SpinalBmsDevice(nodeInfo);
            case spinal_model_bmsnetwork_1.SpinalBmsEndpointGroup.nodeTypeName:
                return new spinal_model_bmsnetwork_1.SpinalBmsEndpointGroup(nodeInfo);
            case spinal_model_bmsnetwork_1.SpinalBmsEndpoint.nodeTypeName:
                return new spinal_model_bmsnetwork_1.SpinalBmsEndpoint(nodeInfo);
        }
    }
    async _createBmsNodeFromElement(element, isControlPoint = false) {
        const name = element.name.get();
        const type = element.type.get();
        const node = new spinal_model_graph_1.SpinalNode(name, type, element);
        this._modifyNodeInfo(node, element, isControlPoint);
        await this._createOrUpdateAttributesFromElement(node, element);
        return node;
    }
    _modifyNodeInfo(node, element, isControlPoint = false) {
        const attribuesToMod = element._attribute_names;
        const updateAttribute = isControlPoint ? this._checkIfValueIsValidAndUpdateControlPoint.bind(this) : this._checkIfValueIsValidAndUpdate.bind(this);
        for (let attr of attribuesToMod) {
            let newValue = element[attr];
            if (attr === "id")
                attr = "idNetwork"; // Rename "id" attribute to "idNetwork" for the node info
            // If the attribute is "type" and its value is "device", replace it with the SpinalBmsDevice node type name.
            // it ensures that the node info correctly reflects the specific type for devices.
            if (attr === "type" && newValue == "device")
                newValue = spinal_model_bmsnetwork_1.SpinalBmsDevice.nodeTypeName;
            updateAttribute(node.info, attr, newValue, node.getName().get());
        }
    }
    async _createOrUpdateAttributesFromElement(node, nodeElement) {
        const attributes = nodeElement._attribute_names;
        const { element } = await spinal_env_viewer_plugin_documentation_service_1.serviceDocumentation.addCategoryAttribute(node, "default");
        const existingAttributes = _convertSpinalAttributeListToObj(element);
        for (const attr of attributes) {
            let spinalAttr = existingAttributes[attr];
            let value = nodeElement[attr].get();
            if (!spinalAttr) {
                // use .get because attributeService need a string as value
                spinalAttr = new spinal_models_documentation_1.SpinalAttribute(attr, value);
                element.push(spinalAttr);
                existingAttributes[attr] = spinalAttr;
                continue;
            }
            spinalAttr.value.set(value);
        }
        function _convertSpinalAttributeListToObj(element) {
            const obj = {};
            for (let i = 0; i < element.length; i++) {
                const attrName = element[i].label.get();
                obj[attrName] = element[i];
            }
            return obj;
        }
    }
    async _getSpinalDiscoverModel(discoverModel) {
        const promises = [discoverModel.getGraph(), discoverModel.getContext(), discoverModel.getOrgan()];
        const [graph, context, organ] = await Promise.all(promises);
        if (!(graph instanceof spinal_model_graph_1.SpinalGraph))
            throw new Error("Discover model graph is not a SpinalGraph");
        // const organ = {
        //    contextName: context.getName().get(),
        //    contextType: context.getType().get(),
        //    networkType: organNode.getType().get(),
        //    networkName: organNode.getName().get()
        // };
        return { graph, organ, context };
    }
    async _getOrCreateNetworkNode(context, organ, networkInfo) {
        const children = await organ.getChildrenInContext(context);
        for (const child of children) {
            if (child.getName().get() === networkInfo.name) {
                return child;
            }
        }
        const name = networkInfo.name;
        const type = spinal_model_bmsnetwork_1.SpinalBmsNetwork.nodeTypeName;
        const element = new spinal_model_bmsnetwork_1.SpinalBmsNetwork(name, type);
        const networkNode = new spinal_model_graph_1.SpinalNode(name, type, element);
        return organ.addChildInContext(networkNode, spinal_model_bmsnetwork_1.SpinalBmsNetwork.relationName, spinal_model_graph_1.SPINAL_RELATION_PTR_LST_TYPE, context);
    }
    async _itemExistInChild(parentNode, relationName, childNetworkId) {
        const children = await parentNode.getChildren([relationName]);
        const found = children.find((el) => el.info?.idNetwork?.get() == childNetworkId);
        return found;
    }
    async _getChildrenAsObj(parentNode, relationName) {
        const children = await parentNode.getChildren([relationName]);
        const childObj = {};
        const promises = [];
        for (const child of children) {
            if (this._existingNodeIsInvalid(child)) {
                // remove invalid child node
                promises.push(parentNode.removeChild(child, relationName, spinal_model_graph_1.SPINAL_RELATION_PTR_LST_TYPE));
                continue;
            }
            const networkId = child.info?.idNetwork?.get();
            if (typeof networkId !== "undefined" && networkId !== null)
                childObj[networkId] = child;
        }
        return Promise.allSettled(promises)
            .then(() => childObj)
            .catch((error) => childObj);
    }
    _existingNodeIsInvalid(child) {
        if (!child.info?.idNetwork || child.info?.idNetwork?.get().toString().trim() == "")
            return true;
        if (!child.info?.name || child.info?.name?.get().toString().trim() == "")
            return true;
        if (!child.info?.typeId || child.info?.typeId?.get().toString().trim() == "")
            return true;
        return false;
    }
    loadPtrValue(ptrModel) {
        return new Promise((resolve) => {
            ptrModel.load((data) => resolve(data));
        });
    }
    _checkIfValueIsValidAndUpdateControlPoint(model, attr, newValue, deviceName = "") {
        this._checkIfValueIsValidAndUpdate(model, attr, newValue, deviceName, false);
    }
    _checkIfValueIsValidAndUpdate(model, attr, newValue, deviceName = "", logUpdate = true) {
        try {
            if (newValue === undefined || newValue === null)
                return;
            const attrToNotUpdateIfEmpty = ["name", "type", "idNetwork", "currentValue"];
            if (attrToNotUpdateIfEmpty.includes(attr) && (newValue.toString().trim() === "" || typeof newValue === "undefined" || newValue === null))
                return;
            if (newValue === model[attr])
                return;
            if (model[attr]) {
                const v = typeof newValue?.get == "function" ? newValue.get() : newValue;
                if (logUpdate)
                    (0, debugLog_1.debugLog)(`[_checkIfValueIsValidAndUpdate] [${deviceName}] [${model[attr]._server_id}] updating attribute "${attr}"  with value "${v}"`);
                model.mod_attr(attr, newValue);
            }
            else if (!model[attr]) {
                const v = typeof newValue?.get == "function" ? newValue.get() : newValue;
                if (logUpdate)
                    (0, debugLog_1.debugLog)(`[_checkIfValueIsValidAndUpdate] [${deviceName}] updating attribute "${attr}" with value "${v}"`);
                model.add_attr({ [attr]: newValue });
            }
        }
        catch (error) {
            // console.log(`[${model._server_id}] - Failed to set attribute "${attr}"   on node "${deviceName}" due to:`, error.message);
            console.error(`[SpinalNetworkUtilities] [${model._server_id}] Failed to set attribute "${attr}" on node "${deviceName}"`, error);
        }
    }
    async _endpointCanBeCreate(endpointData) {
        if (!endpointData)
            return false;
        if (!endpointData.name || endpointData.name.toString().trim() === "")
            return false;
        if (!endpointData.type || endpointData.type.toString().trim() === "")
            return false;
        if (typeof endpointData.currentValue === "undefined" || endpointData.currentValue === undefined)
            return false;
        return true;
    }
    _checkIfInfoIsValid(endpointInfo, deviceName, groupName) {
        if (!endpointInfo)
            return { valid: false, message: "Endpoint info is missing" };
        const prefix = `[${deviceName} --> ${groupName} --> ${endpointInfo.typeId}_${endpointInfo.id}]`;
        if (!endpointInfo.name || endpointInfo.name.toString().trim() === "")
            return { valid: false, message: `${prefix} - Endpoint name is missing or empty` };
        if (!endpointInfo.type || endpointInfo.type.toString().trim() === "")
            return { valid: false, message: `${prefix} - Endpoint type is missing or empty` };
        if (endpointInfo.id === undefined || endpointInfo.id === null || endpointInfo.id.toString().trim() === "")
            return { valid: false, message: `${prefix} - Endpoint id is missing` };
        if (endpointInfo.typeId === undefined || endpointInfo.typeId === null || endpointInfo.typeId.toString().trim() === "")
            return { valid: false, message: `${prefix} - Endpoint typeId is missing` };
        // if (typeof endpointInfo.currentValue === "undefined" || endpointInfo.currentValue === undefined)
        // 	return { valid: false, message: "Endpoint current value is missing" };
        return { valid: true };
    }
}
const SpinalNetworkUtilities = SpinalNetworkUtilitiesClass.getIntance();
exports.SpinalNetworkUtilities = SpinalNetworkUtilities;
//# sourceMappingURL=SpinalNetworkUtilities.js.map