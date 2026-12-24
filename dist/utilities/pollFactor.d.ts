/**
 * BACNET_POLL_FACTOR: every polling interval of the profiles is multiplied by it (2 = half as often). For a second
 * organ reading the same devices (a copy of a project): less load on them. 1 or unset: the intervals as they are.
 */
export declare function pollFactor(env?: {
    [key: string]: string | undefined;
}): number;
