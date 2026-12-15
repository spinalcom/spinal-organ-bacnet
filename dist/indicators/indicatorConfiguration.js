"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.isIndicatorEnabled = isIndicatorEnabled;
exports.areIndicatorsEnabled = areIndicatorsEnabled;
exports.arePingIndicatorsEnabled = arePingIndicatorsEnabled;
// Le README et les tests documentent ADD_INDICATORS, le code et `.env copy` utilisaient ADD_BACNET_INDICATORS :
// avec la variable documentée, les indicateurs ne s'activaient jamais. Les deux noms sont désormais acceptés.
const ENVIRONMENT_ALIASES = {
    ADD_BACNET_INDICATORS: ["ADD_INDICATORS"],
};
function isTrue(environmentVariable) {
    var _a;
    const value = (_a = process.env[environmentVariable]) === null || _a === void 0 ? void 0 : _a.trim().toLowerCase();
    return value === "1" || value === "true";
}
function isIndicatorEnabled(environmentVariable) {
    return [environmentVariable, ...(ENVIRONMENT_ALIASES[environmentVariable] || [])].some(isTrue);
}
function areIndicatorsEnabled() {
    return isIndicatorEnabled("ADD_BACNET_INDICATORS");
}
function arePingIndicatorsEnabled() {
    return isIndicatorEnabled("ADD_PING_INDICATORS");
}
//# sourceMappingURL=indicatorConfiguration.js.map