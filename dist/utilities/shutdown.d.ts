export interface ShutdownSteps {
    /** actions immédiates (journal, minuteries) */
    before: Array<() => void>;
    /** arrêt du service hébergé, borné par le délai passé */
    stopService: (timeoutMs: number) => Promise<{
        total: number;
        cancelled: number;
    } | undefined>;
    exit?: (code: number) => void;
    /** temps laissé au Hub pour recevoir les dernières écritures */
    hubDelayMs?: number;
    serviceTimeoutMs?: number;
}
export declare function createShutdown(steps: ShutdownSteps): (signal: string) => Promise<void>;
