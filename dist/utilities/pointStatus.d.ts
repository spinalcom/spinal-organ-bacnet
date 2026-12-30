import { SpinalNode } from "spinal-model-graph";
import { IDevice } from "../Interfaces";
export declare const POINT_STATUS_CAPABILITY = "pointStatus";
/** le service sait lire Present_Value avec l'état */
export declare const POINT_VALUES_CAPABILITY = "pointValues";
export declare const STATE_LABELS_ATTR = "stateLabels";
export interface PointStatus {
    type: number;
    instance: number;
    flags?: {
        inAlarm: boolean;
        fault: boolean;
        overridden: boolean;
        outOfService: boolean;
    };
    reliability?: number;
    /** Present_Value, lue avec l'état sur demande */
    value?: boolean | string | number;
    stateText?: string[];
    activeText?: string;
    inactiveText?: string;
    error?: string;
}
export interface IPointStatusRequest {
    read: {
        kind: "pointStatus";
        address: string;
        SADR?: any;
        deviceId?: number;
        objects: {
            type: number;
            instance: number;
        }[];
        texts?: boolean;
        values?: boolean;
    };
}
export declare function isPointStatusRequest(request: any): request is IPointStatusRequest;
/** libellés d'un point, ou null s'il n'en a pas (textes vides ignorés) */
export declare function labelsOf(status: Pick<PointStatus, "stateText" | "activeText" | "inactiveText">): Record<string, string> | null;
type StatusReader = (device: any, objects: {
    type: number;
    instance: number;
}[], texts: boolean, values?: boolean) => Promise<PointStatus[]>;
export declare function readPointStatus({ read }: IPointStatusRequest, reader: StatusReader): Promise<{
    points: (PointStatus & {
        labels?: Record<string, string>;
    })[];
    readAt: number;
}>;
/**
 * Lit et enregistre les libellés des points tout ou rien et multi-états d'un automate (à la suite d'une lecture
 * de ses objets). `endpoints` : clé `${type}_${instance}` → nœud. Rend le nombre de points étiquetés.
 */
export declare function saveStateLabels(device: IDevice, endpoints: {
    [key: string]: SpinalNode;
}, reader: StatusReader, setAttr: (model: any, name: string, value: any) => void): Promise<number>;
export {};
