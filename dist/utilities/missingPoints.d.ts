import { IObjectId } from "../Interfaces";
/** attribut posé sur le nœud de l'automate (`info.missingPoints`, JSON), lu par l'assistant du Studio */
export declare const MISSING_POINTS_ATTR = "missingPoints";
/** unread : l'automate n'a rien répondu ; noName : objet lu mais sans nom ; notCreated : refusé par le graphe */
export type MissingReason = "unread" | "noName" | "notCreated";
export interface IMissingPoint {
    type: number;
    instance: number;
    reason: MissingReason;
}
export interface IMissingPoints {
    at: number;
    total: number;
    items: IMissingPoint[];
}
export declare function parseMissingPoints(raw: any): IMissingPoints | null;
/** objets annoncés par l'automate (`requested`) mais absents du graphe (`existing` : clés « type_instance ») */
export declare function findMissingPoints(requested: IObjectId[], details: any[], existing: {
    [key: string]: any;
}): IMissingPoint[];
/** Valeur de l'attribut ("" si rien ne manque). Les types non relus cette fois gardent leur dernier constat. */
export declare function serializeMissingPoints(missing: IMissingPoint[], typesRead: number[], previous: any, existing: {
    [key: string]: any;
}, now?: number): string;
