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
exports.isHealthRequest = isHealthRequest;
exports.collectHealth = collectHealth;
/*
 * Santé de l'organ, lue à la demande du Studio (onglet Organ) : versions, mémoire, files d'attente, service BACnet.
 */
const v8 = __importStar(require("node:v8"));
const versions_1 = require("./versions");
function isHealthRequest(request) {
    return !!request && typeof request === "object" && !!request.read && request.read.kind === "health";
}
const mb = (bytes) => Math.round(bytes / (1024 * 1024));
function collectHealth(sources) {
    return __awaiter(this, void 0, void 0, function* () {
        const memory = process.memoryUsage();
        const info = sources.serviceInfo();
        let service = { version: info.version, protocol: info.protocol, capabilities: info.capabilities, hostedHere: sources.hostsService() };
        const t0 = Date.now();
        try {
            service = Object.assign(Object.assign(Object.assign({}, service), (yield sources.service())), { ok: true, responseMs: Date.now() - t0 });
        }
        catch (error) {
            service = Object.assign(Object.assign({}, service), { ok: false, error: String((error === null || error === void 0 ? void 0 : error.message) || error) });
        }
        // l'organ suit une branche du service : la version attendue signale une installation incomplète
        service.expectedVersion = versions_1.MIN_SERVICE_VERSION;
        service.outdated = (0, versions_1.isServiceOutdated)(service.version);
        return {
            readAt: Date.now(),
            organ: {
                version: versions_1.ORGAN_VERSION,
                node: process.version,
                uptimeS: Math.round(process.uptime()),
                memory: { rssMB: mb(memory.rss), heapMB: mb(memory.heapUsed), heapLimitMB: mb(v8.getHeapStatistics().heap_size_limit) },
            },
            service,
            monitoring: sources.monitoring(),
            objectReads: sources.objectReads(),
            timedReleases: sources.timedReleases(),
        };
    });
}
//# sourceMappingURL=organHealth.js.map