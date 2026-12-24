/** services that change something on a device (a value, its clock, its objects, its subscriptions, its alarms) */
export declare const REFUSED_SERVICES: string[];
/** The client class refuses the services above: an error to the callback when there is one, nothing sent either way. */
export declare function guardClient(Client: any): boolean;
export declare function installReadOnlyGuard(): void;
