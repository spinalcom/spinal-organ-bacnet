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
exports.startToolkitIfConfigured = startToolkitIfConfigured;
/*
 * Assistant d'intégration BACnet embarqué (optionnel).
 *
 * Si BACNET_TOOLKIT_PORT est défini, l'organ démarre le serveur de spinal-bacnet-toolkit
 * (découverte rapide, inventaire, supervision de test, pilotage, rapport de commissioning).
 * Le Studio l'affiche dans le panneau « Assistant d'intégration BACnet ».
 *
 * Le toolkit ouvre son propre socket UDP sur BACNET_TOOLKIT_LOCAL_PORT (défaut 47809) et
 * envoie vers le port BACnet des automates (BACNET_PORT, défaut 47808) : il cohabite ainsi avec
 * spinal-bacnet-service qui occupe 47808. Les réponses aux services confirmés et les COV
 * reviennent sur le port source ; les I-Am émis en broadcast arrivent, eux, sur 47808 :
 * en cohabitation, préférer la découverte « unicast + ReadProperty ».
 */
const path = __importStar(require("path"));
const os = __importStar(require("os"));
/** Première IPv4 non interne de la machine (pour construire une URL joignable depuis le Studio) */
function firstLanIPv4() {
    for (const list of Object.values(os.networkInterfaces())) {
        for (const i of list || [])
            if (i.family === "IPv4" && !i.internal)
                return i.address;
    }
    return undefined;
}
/**
 * Publie l'adresse de l'assistant dans le modèle de l'organ (attribut `bacnetAssistant`) :
 * le panneau Studio s'y connecte sans configuration. Le jeton n'est JAMAIS publié.
 */
function publishInOrganModel(organModel, info) {
    if (!organModel || typeof organModel.add_attr !== "function")
        return;
    try {
        if (organModel.bacnetAssistant && typeof organModel.mod_attr === "function")
            organModel.mod_attr("bacnetAssistant", info);
        else
            organModel.add_attr("bacnetAssistant", info);
    }
    catch (error) {
        console.error("[toolkit] impossible de publier l'adresse dans le modèle de l'organ", error);
    }
}
function startToolkitIfConfigured(organModel) {
    return __awaiter(this, void 0, void 0, function* () {
        var _a, _b, _c, _d;
        const port = (_a = process.env.BACNET_TOOLKIT_PORT) === null || _a === void 0 ? void 0 : _a.trim();
        if (!port)
            return;
        let toolkit;
        try {
            // eslint-disable-next-line @typescript-eslint/no-var-requires
            toolkit = require("spinal-bacnet-toolkit");
        }
        catch (error) {
            console.error("[toolkit] BACNET_TOOLKIT_PORT défini mais le paquet spinal-bacnet-toolkit est introuvable (npm i <chemin>/spinal-bacnet-toolkit)");
            return;
        }
        const token = (_b = process.env.BACNET_TOOLKIT_TOKEN) === null || _b === void 0 ? void 0 : _b.trim();
        const host = ((_c = process.env.BACNET_TOOLKIT_HOST) === null || _c === void 0 ? void 0 : _c.trim()) || "127.0.0.1";
        if (host !== "127.0.0.1" && !token) {
            console.error("[toolkit] écoute réseau refusée sans BACNET_TOOLKIT_TOKEN");
            return;
        }
        const engine = new toolkit.Engine({
            port: Number(process.env.BACNET_PORT || 47808),
            localPort: Number(process.env.BACNET_TOOLKIT_LOCAL_PORT || 47809),
            interface: process.env.BACNET_INTERFACE || undefined,
            broadcastAddress: process.env.BACNET_BROADCAST_ADDRESS || undefined,
            apduTimeout: Number(process.env.BACNET_APDU_TIMEOUT || 3000),
        }, process.env.BACNET_TOOLKIT_PROJECT || path.resolve(process.cwd(), "bacnet-commissioning.json"));
        yield engine.start();
        const server = toolkit.createServer(engine, {
            port: Number(port),
            host,
            token,
            readOnly: process.env.BACNET_TOOLKIT_READ_ONLY === "1" || process.env.BACNET_TOOLKIT_READ_ONLY === "true",
            corsOrigin: process.env.BACNET_TOOLKIT_CORS || undefined,
        });
        const { port: listening } = yield server.listen();
        console.log(`[toolkit] assistant d'intégration BACnet disponible sur http://${host}:${listening}`);
        // URL vue par le navigateur du Studio : explicite (reverse-proxy, nom DNS) ou déduite de l'écoute
        const publicUrl = ((_d = process.env.BACNET_TOOLKIT_PUBLIC_URL) === null || _d === void 0 ? void 0 : _d.trim().replace(/\/+$/, "")) ||
            (host === "0.0.0.0" ? `http://${firstLanIPv4() || "127.0.0.1"}:${listening}` : `http://${host}:${listening}`);
        const readOnly = process.env.BACNET_TOOLKIT_READ_ONLY === "1" || process.env.BACNET_TOOLKIT_READ_ONLY === "true";
        publishInOrganModel(organModel, { url: publicUrl, tokenRequired: !!token, readOnly, startedAt: Date.now() });
        const stop = () => __awaiter(this, void 0, void 0, function* () {
            publishInOrganModel(organModel, { url: "", tokenRequired: !!token, readOnly, startedAt: 0 });
            yield engine.stop().catch(() => undefined);
            yield server.close().catch(() => undefined);
        });
        process.once("SIGINT", stop);
        process.once("SIGTERM", stop);
    });
}
//# sourceMappingURL=SpinalToolkitBridge.js.map