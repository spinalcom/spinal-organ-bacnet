"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.isIndicatorEnabled = isIndicatorEnabled;
exports.areIndicatorsEnabled = areIndicatorsEnabled;
exports.arePingIndicatorsEnabled = arePingIndicatorsEnabled;
function isIndicatorEnabled(environmentVariable) {
    var _a;
    const value = (_a = process.env[environmentVariable]) === null || _a === void 0 ? void 0 : _a.trim().toLowerCase();
    return value === "1" || value === "true";
}
function areIndicatorsEnabled() {
    return isIndicatorEnabled("ADD_BACNET_INDICATORS");
}
function arePingIndicatorsEnabled() {
    return isIndicatorEnabled("ADD_PING_INDICATORS");
}
//# sourceMappingURL=indicatorConfiguration.js.map