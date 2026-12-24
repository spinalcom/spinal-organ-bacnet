/**
 * BACNET_READ_ONLY=1 (or true / yes): this organ never writes to a device. For a copy of a project that reads the
 * real building: a command request found in the graph (a new one, or one the copied data already held) is refused
 * and marked failed, nothing is sent.
 */
export declare const READ_ONLY_MESSAGE = "this organ is read-only (BACNET_READ_ONLY): nothing is written to the devices";
export declare function isReadOnly(env?: {
    [key: string]: string | undefined;
}): boolean;
