export declare const DEADBAND_ATTR = "historyDeadband";
export interface Deadband {
    value: number;
    relative: boolean;
}
export declare function isAnalogType(type: unknown): boolean;
export declare function parseDeadband(raw: unknown): Deadband | null;
export declare function readListenerDeadband(listener: any): Deadband | null;
export declare function exceedsDeadband(last: number, next: number, deadband: Deadband): boolean;
/** Faut-il enregistrer ce changement ? `previous` : valeur du graphe avant la mise à jour. */
export declare function shouldSaveChange(endpoint: object, previous: unknown, next: unknown, deadband: Deadband | null): boolean;
