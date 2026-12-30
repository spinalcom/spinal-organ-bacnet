export interface IHealthRequest {
    read: {
        kind: "health";
    };
}
export declare function isHealthRequest(request: any): request is IHealthRequest;
export declare const ORGAN_VERSION: string;
export interface HealthSources {
    service: () => Promise<any>;
    serviceInfo: () => {
        protocol: number;
        version: string;
        capabilities: string[];
    };
    hostsService: () => boolean;
    monitoring: () => {
        devices: number;
        intervals: number;
    };
    objectReads: () => {
        waiting: number;
        running: number;
    };
    timedReleases: () => number;
}
export declare function collectHealth(sources: HealthSources): Promise<{
    readAt: number;
    organ: {
        version: string;
        node: string;
        uptimeS: number;
        memory: {
            rssMB: number;
            heapMB: number;
            heapLimitMB: number;
        };
    };
    service: any;
    monitoring: {
        devices: number;
        intervals: number;
    };
    objectReads: {
        waiting: number;
        running: number;
    };
    timedReleases: number;
}>;
