"use strict";
var __awaiter = (this && this.__awaiter) || function (thisArg, _arguments, P, generator) {
    function adopt(value) { return value instanceof P ? value : new P(function (resolve) { resolve(value); }); }
    return new (P || (P = Promise))(function (resolve, reject) {
        function fulfilled(value) { try { step(generator.next(value)); } catch (e) { reject(e); } }
        function rejected(value) { try { step(generator["throw"](value)); } catch (e) { reject(e); } }
        function step(result) { result.done ? resolve(result.value) : adopt(result.value).then(fulfilled, rejected); }
        step((generator = generator.apply(thisArg, _arguments || [])).next());
    });
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.createShutdown = createShutdown;
function createShutdown(steps) {
    let stopping = false;
    return (signal) => __awaiter(this, void 0, void 0, function* () {
        var _a;
        if (stopping)
            return;
        stopping = true;
        console.log(`[shutdown] arrêt de l'organ (${signal})`);
        for (const step of steps.before) {
            try {
                step();
            }
            catch (error) {
                console.error("[shutdown]", error);
            }
        }
        const hub = new Promise((resolve) => { var _a; return setTimeout(resolve, (_a = steps.hubDelayMs) !== null && _a !== void 0 ? _a : 700); });
        try {
            const result = yield steps.stopService((_a = steps.serviceTimeoutMs) !== null && _a !== void 0 ? _a : 1000);
            if (result === null || result === void 0 ? void 0 : result.total)
                console.log(`[shutdown] ${result.cancelled}/${result.total} abonnement(s) COV annulé(s)`);
        }
        catch (error) {
            console.error("[shutdown] arrêt du service BACnet", error);
        }
        yield hub;
        (steps.exit || process.exit)(0);
    });
}
//# sourceMappingURL=shutdown.js.map