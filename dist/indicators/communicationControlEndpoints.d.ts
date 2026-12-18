import { InputDataEndpoint } from "spinal-model-bmsnetwork";
import type { DeviceCommunicationIndicatorsSnapshot } from "../Interfaces/IDeviceCommunicationIndicators";
import type { IndicatorPredicate } from "./indicatorConfiguration";
import type { CommunicationControlProfileConfig } from "../Interfaces/IControlPointProfile";
export type { CommunicationControlProfileConfig, ControlPointEndpointConfig, SnapshotProperty, TimeSeriesFormat } from "../Interfaces/IControlPointProfile";
export declare const COMMUNICATION_CONTROL_PROFILES: CommunicationControlProfileConfig[];
/** Profils d'indicateurs actifs pour un automate (`isEnabled` : son réglage par famille). */
export declare function getEnabledCommunicationControlProfiles(trigger: string | undefined, isEnabled: IndicatorPredicate): CommunicationControlProfileConfig[];
export declare const COMMUNICATION_CONTROL_ENDPOINT_GROUP_ID: string;
export declare const COMMUNICATION_CONTROL_ENDPOINT_GROUP_NAME: string;
export declare const COMMUNICATION_CONTROL_ENDPOINT_GROUP_RELATION: string;
export declare const COMMUNICATION_CONTROL_ENDPOINT_PROFILE: string;
export declare function getCommunicationControlEndpoints(snapshot: DeviceCommunicationIndicatorsSnapshot, profile?: CommunicationControlProfileConfig): InputDataEndpoint[];
export declare function getCommunicationControlEndpointTimeSeriesValue(endpointId: string, value: InputDataEndpoint["currentValue"], profile?: CommunicationControlProfileConfig): number | undefined;
