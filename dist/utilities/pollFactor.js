"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.pollFactor = pollFactor;
/**
 * BACNET_POLL_FACTOR: every polling interval of the profiles is multiplied by it (2 = half as often). For a second
 * organ reading the same devices (a copy of a project): less load on them. 1 or unset: the intervals as they are.
 */
function pollFactor(env = process.env) {
    const value = Number((env.BACNET_POLL_FACTOR || "").trim());
    return Number.isFinite(value) && value >= 1 ? Math.min(value, 1000) : 1;
}
//# sourceMappingURL=pollFactor.js.map