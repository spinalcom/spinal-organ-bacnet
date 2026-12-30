export declare const ORGAN_VERSION: string;
export declare const MIN_SERVICE_VERSION: string;
/** service plus ancien que la version attendue ; une version illisible (service d'avant la poignée de main) l'est aussi */
export declare function isServiceOutdated(version: string, expected?: string): boolean;
