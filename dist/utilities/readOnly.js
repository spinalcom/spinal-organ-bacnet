"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.READ_ONLY_MESSAGE = void 0;
exports.isReadOnly = isReadOnly;
/**
 * BACNET_READ_ONLY=1 (or true / yes): this organ never writes to a device. For a copy of a project that reads the
 * real building: a command request found in the graph (a new one, or one the copied data already held) is refused
 * and marked failed, nothing is sent.
 */
exports.READ_ONLY_MESSAGE = "this organ is read-only (BACNET_READ_ONLY): nothing is written to the devices";
function isReadOnly(env = process.env) {
    const value = (env.BACNET_READ_ONLY || "").trim().toLowerCase();
    return value === "1" || value === "true" || value === "yes";
}
//# sourceMappingURL=readOnly.js.map