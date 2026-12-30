import type { PriorityArrayResult, PriorityValue } from "./priorityArray";
export declare const PROP_PRESENT_VALUE = 85;
export declare const TEST_PRIORITY = 16;
/** fonctionnalités annoncées au Studio (attribut bacnetFeatures de l'organ) */
export declare const COMMISSIONING_FEATURES: string[];
interface ObjectRef {
    address: string;
    SADR?: any;
    deviceId?: number;
    objectId: {
        type: number;
        instance: number;
    };
}
export interface IPresentValueReadRequest {
    read: ObjectRef & {
        kind: "presentValue";
    };
}
export interface IWriteCheckRequest {
    test: ObjectRef & {
        kind: "writeCheck";
    };
}
export declare function isPresentValueReadRequest(request: any): request is IPresentValueReadRequest;
export declare function isWriteCheckRequest(request: any): request is IWriteCheckRequest;
export interface LiveReadResult {
    value?: PriorityValue;
    ms?: number;
    error?: string;
    /** non lu : une lecture précédente sur le même automate a échoué (on ne bloque pas la file de pilotage) */
    skipped?: boolean;
}
export declare function readPresentValues(requests: IPresentValueReadRequest[], deps: {
    readProperty: (address: string, sadr: any, objectId: any, property: number) => Promise<any>;
    now?: () => number;
}): Promise<LiveReadResult[]>;
export interface WriteCheckResult {
    status: "ok" | "failed" | "skipped";
    reason: string;
    value?: PriorityValue;
    /** priorité active avant le test (null : valeur de repli) */
    activePriority?: number | null;
    /** priorité 16 bien relâchée à la fin (false : à vérifier sur l'automate) */
    released?: boolean;
    ms?: number;
}
export declare function sameValue(a: PriorityValue, b: PriorityValue): boolean;
/** valeur appliquée par l'objet : priorité active, sinon valeur de repli */
export declare function effectiveValue(array: PriorityArrayResult): PriorityValue;
export declare function writeCheck(test: IWriteCheckRequest["test"], deps: {
    readPriorityArray: (address: string, sadr: any, objectId: any) => Promise<PriorityArrayResult>;
    write: (request: any) => Promise<any>;
    canRelease: boolean;
    now?: () => number;
}): Promise<WriteCheckResult>;
export {};
