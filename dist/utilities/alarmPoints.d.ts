/** entrée, sortie ou valeur tout ou rien */
export declare const isBinaryType: (type: string | number) => boolean;
export declare const isAlarmType: (type: string | number) => boolean;
/** `name` : nom du point, ou sa description s'il n'en a pas */
export declare function isAlarmPoint(type: string | number, name: string): boolean;
/** alarme de synthèse (« Active alarm group 6 ») : répète une alarme détaillée */
export declare const isSummaryAlarm: (name: string) => boolean;
/** alarme active ? undefined si la valeur ne le dit pas (point en erreur, jamais lu) */
export declare function alarmState(value: unknown, stateLabels?: string): boolean | undefined;
