import { SpinalNode } from "spinal-model-graph";
import { IObjectId } from "../Interfaces";
import EventEmitter = require("node:events");
export type IProfileData = {
    monitoring?: string;
    interval?: number;
    children?: IObjectId[];
};
export default class ProfileManager extends EventEmitter {
    private static instance;
    private _profiles;
    private _isProcessingQueue;
    private _boundProfiles;
    private _changeTimers;
    private _refreshing;
    private _refreshPending;
    /**
     * Délai de regroupement des modifications d'un profil (ms). Plusieurs écritures rapprochées (réglages
     * successifs depuis le Studio, action groupée en plusieurs étapes) ne déclenchent qu'une relecture
     * et un seul « changed ». BACNET_PROFILE_CHANGE_DELAY_MS, 3000 par défaut.
     */
    static changeDelayMs: number;
    private constructor();
    static getInstance(): ProfileManager;
    getProfileData(profileSpinalNode: SpinalNode): Promise<IProfileData[]>;
    private _bindProfileNode;
    /** relit le profil après un délai de calme : les modifications rapprochées sont regroupées */
    scheduleRefresh(profileSpinalNode: SpinalNode): void;
    /** relit le profil et émet « changed » ; une modification arrivée pendant la relecture en relance une */
    refreshProfile(profileSpinalNode: SpinalNode): Promise<void>;
    private _waitIfProcessing;
    private _fetchProfileData;
    private _getProfileContext;
    private _filterIntervals;
    private _getIntervalInfo;
    private _getSharedAttributes;
    private _getEndpointsObjectIds;
    private _getInstanceAnPriority;
    private _getBacnetObjectType;
}
export { ProfileManager };
