import { SpinalPilotModel } from "spinal-model-bacnet";
import { TimedReleases } from "./TimedReleases";
/** fonctionnalités annoncées au Studio (attribut bacnetFeatures de l'organ) */
export declare const PILOT_FEATURES: string[];
/** commandes temporaires : relâchées par l'organ à l'échéance */
export declare const timedReleases: TimedReleases;
declare class SpinalPilot {
    private queue;
    private isProcessing;
    private static instance;
    private constructor();
    static getInstance(): SpinalPilot;
    private init;
    addToPilotList(spinalPilotModel: SpinalPilotModel): Promise<void>;
    private pilot;
    private _handlePilot;
}
declare const spinalPilot: SpinalPilot;
export default spinalPilot;
export { spinalPilot };
