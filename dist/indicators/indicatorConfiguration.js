"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.isIndicatorEnabled = isIndicatorEnabled;
exports.areIndicatorsEnabled = areIndicatorsEnabled;
exports.arePingIndicatorsEnabled = arePingIndicatorsEnabled;
function isIndicatorEnabled(environmentVariable) {
    const value = process.env[environmentVariable]?.trim().toLowerCase();
    return value === "1" || value === "true";
}
function areIndicatorsEnabled() {
    return isIndicatorEnabled("ADD_BACNET_INDICATORS");
}
function arePingIndicatorsEnabled() {
    return isIndicatorEnabled("ADD_PING_INDICATORS");
}
//# sourceMappingURL=indicatorConfiguration.js.map