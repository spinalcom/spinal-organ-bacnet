import { InputDataDevice, InputDataEndpoint, InputDataEndpointGroup, SpinalServiceTimeseries } from "spinal-model-bmsnetwork";
import { SpinalBacnetValueModel, SpinalDiscoverModel, SpinalListenerModel } from "spinal-model-bacnet";
import { SpinalContext, SpinalGraph, SpinalNode } from "spinal-model-graph";
import { SpinalDevice } from "../modules/SpinalDevice";
import type { TimeSeriesSaveMode } from "../modules/SpinalDevice";
import { IDataDiscover } from "../Interfaces/IDataDiscover";
import { IDataBacnetValue } from "../Interfaces/IDataBacnetValue";
import type { IndicatorPredicate } from "../indicators/indicatorConfiguration";
import type { DeviceCommunicationIndicatorsSnapshot } from "../Interfaces/IDeviceCommunicationIndicators";
declare const bmsTypeNames: readonly [string, string, string, string];
type BmsNodeType = (typeof bmsTypeNames)[number];
type InputDataTypes = ({
    name: string;
    type: string;
} | InputDataDevice | InputDataEndpointGroup | InputDataEndpoint) & {
    [key: string]: any;
};
/** contexte des points d'indicateurs quand INDICATORS_CONTEXT_NAME n'est pas renseignée */
export declare const DEFAULT_INDICATORS_CONTEXT_NAME = ".Bacnet_devices_indicators";
declare class SpinalNetworkUtilitiesClass {
    private static _instance;
    private _timeSeriesService;
    private _indicatorsContexts;
    private constructor();
    static getIntance(): SpinalNetworkUtilitiesClass;
    initSpinalDiscoverNetwork(spinalModel: SpinalDiscoverModel): Promise<IDataDiscover>;
    getTimeSeriesInstance(): SpinalServiceTimeseries;
    getOrCreateIndicatorsContext(graph: SpinalGraph): Promise<SpinalContext>;
    private _findOrCreateIndicatorsContext;
    updateCommunicationControlEndpoints(deviceNode: SpinalNode, indicatorContext: SpinalContext, snapshot: DeviceCommunicationIndicatorsSnapshot, recordTimeSeries: boolean, trigger: string | undefined, isEnabled: IndicatorPredicate): Promise<void>;
    private _updateCommunicationControlProfile;
    private _createCommunicationControlEndpoint;
    private _updateCommunicationControlEndpoint;
    private _completeCommunicationControlEndpoint;
    private _createControlPointValueLegend;
    private _removeObsoleteCommunicationControlEndpoints;
    private _hasEndpointChanges;
    private _convertExtingEndpointsToMap;
    private _createControlPointGroupNode;
    private _updateControlPointGroupNode;
    private _addControlPointToContext;
    initSpinalBacnetValueModel(spinalModel: SpinalBacnetValueModel): Promise<IDataBacnetValue>;
    initSpinalListenerModel(spinalModel: SpinalListenerModel): Promise<SpinalDevice>;
    updateEndpointInGraph(spinalDevice: SpinalDevice, children: {
        id: string | number;
        type: string | number;
        currentValue: any;
    }[]): Promise<boolean[]>;
    private _handleEndpointUpdatesAndLogResponse;
    private _updateEndpointNodeValue;
    _getAllEndpointsInGraph(deviceNode: SpinalNode): Promise<{
        [key: string]: SpinalNode;
    }>;
    createEndpointsInGroup(context: SpinalContext, device: SpinalNode, endpointGroupName: string, endpointArray: InputDataEndpoint[]): Promise<SpinalNode[]>;
    _createEndpointsGroup(context: SpinalContext, deviceNode: SpinalNode, endpointGroupName: string): Promise<SpinalNode>;
    _createBitStringSubEndpoints(context: SpinalContext, endpointsNode: SpinalNode[], deviceName: string): Promise<SpinalNode[]>;
    _createOrUpdateEndpointsByBitStringValue(context: SpinalContext, endpointNode: SpinalNode, deviceName: string): Promise<SpinalNode>;
    updateBitStringEndpointValue(endpointNode: SpinalNode, newValue: {
        value: number[];
        bitsUsed: number;
    }, saveTimeSeries?: TimeSeriesSaveMode): Promise<SpinalNode>;
    private _convertBitStringValueToEndpointInfo;
    _createEndpointByArray(context: SpinalContext, groupNode: SpinalNode, endpointArray: InputDataEndpoint[], deviceName: string): Promise<SpinalNode[]>;
    private _formatEndpointCreationInfo;
    updateNetworkElementNode(node: SpinalNode, newInfo: InputDataTypes): Promise<SpinalNode>;
    updateControlPointNode(node: SpinalNode, newInfo: InputDataTypes): Promise<SpinalNode>;
    private _updateNetworkElementNode;
    createNetworkElementNode(nodeInfo: InputDataTypes, type: BmsNodeType): Promise<SpinalNode>;
    createControlPointNode(nodeInfo: InputDataTypes, type: BmsNodeType): Promise<SpinalNode>;
    private _updateElementInfo;
    private _createBmsElementFromType;
    private _createBmsNodeFromElement;
    private _modifyNodeInfo;
    private _createOrUpdateAttributesFromElement;
    private _getSpinalDiscoverModel;
    private _getOrCreateNetworkNode;
    private _itemExistInChild;
    private _getChildrenAsObj;
    private _existingNodeIsInvalid;
    private loadPtrValue;
    private _checkIfValueIsValidAndUpdateControlPoint;
    private _checkIfValueIsValidAndUpdate;
    private _endpointCanBeCreate;
    private _checkIfInfoIsValid;
}
declare const SpinalNetworkUtilities: SpinalNetworkUtilitiesClass;
export { SpinalNetworkUtilities };
