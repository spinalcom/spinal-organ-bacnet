"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.MIN_SERVICE_VERSION = exports.ORGAN_VERSION = void 0;
exports.isServiceOutdated = isServiceOutdated;
/*
 * Versions de l'organ et du service BACnet. `minBacnetServiceVersion` (package.json de l'organ) est la version du
 * service avec laquelle cet organ a été livré : un service plus ancien fonctionne, mais sans les nouveautés.
 */
const path = __importStar(require("node:path"));
const organPackage = (() => {
    try {
        return require(path.resolve(__dirname, "../../package.json"));
    }
    catch (_a) {
        return {};
    }
})();
exports.ORGAN_VERSION = organPackage.version || "inconnue";
exports.MIN_SERVICE_VERSION = organPackage.minBacnetServiceVersion || "";
const parts = (version) => { var _a; return (_a = /^(\d+)\.(\d+)\.(\d+)/.exec(String(version || ""))) === null || _a === void 0 ? void 0 : _a.slice(1).map(Number); };
/** service plus ancien que la version attendue ; une version illisible (service d'avant la poignée de main) l'est aussi */
function isServiceOutdated(version, expected = exports.MIN_SERVICE_VERSION) {
    const min = parts(expected);
    if (!min)
        return false;
    const current = parts(version);
    if (!current)
        return true;
    for (let i = 0; i < 3; i++)
        if (current[i] !== min[i])
            return current[i] < min[i];
    return false;
}
//# sourceMappingURL=versions.js.map