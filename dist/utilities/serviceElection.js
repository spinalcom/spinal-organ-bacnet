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
exports.serviceHosting = void 0;
exports.serviceModeOf = serviceModeOf;
exports.takeoverDelayOf = takeoverDelayOf;
exports.portIsListening = portIsListening;
exports.tryHostService = tryHostService;
exports.ensureServiceAvailable = ensureServiceAvailable;
/*
 * Un seul service BACnet par machine, sans installation à part (mode « auto ») :
 * le premier organ qui démarre héberge le service ; les suivants s'y connectent.
 *
 * Le verrou est le port IPC du service (TCP, 127.0.0.1:47810 par défaut) : un port TCP n'est ouvert que par
 * un seul programme, le système départage deux organs qui démarrent en même temps. Un service installé à part
 * reste prioritaire : il tient déjà le port. Si l'organ hôte s'arrête, les autres perdent la connexion,
 * et l'un d'eux reprend le service (relève).
 */
const net = __importStar(require("net"));
/** cet organ héberge-t-il le service BACnet en ce moment ? (arrêt propre, page de santé) */
exports.serviceHosting = { here: false };
/**
 * `LAUNCH_OWN_BACNET_SERVICE` : `false` / `0` / `client` = toujours se connecter à un service existant ;
 * vide, `auto`, `true` ou `1` = mode « auto » (héberger le service si aucun n'écoute).
 */
function serviceModeOf(value) {
    const v = String(value !== null && value !== void 0 ? value : "").trim().toLowerCase();
    return ["0", "false", "no", "non", "client", "off"].includes(v) ? "client" : "auto";
}
/** délai avant de reprendre le service d'un organ hôte disparu (ms) ; laisse un service installé à part redémarrer */
function takeoverDelayOf(value) {
    const n = Number.parseInt(String(value !== null && value !== void 0 ? value : ""), 10);
    return Number.isInteger(n) && n >= 0 ? n : 5000;
}
/** un programme écoute-t-il sur ce port TCP local ? */
function portIsListening(port, host = "127.0.0.1", timeoutMs = 1000) {
    return new Promise((resolve) => {
        const socket = net.connect({ port, host });
        const done = (listening) => {
            clearTimeout(timer);
            socket.removeAllListeners();
            socket.destroy();
            resolve(listening);
        };
        const timer = setTimeout(() => done(false), timeoutMs);
        socket.once("connect", () => done(true));
        socket.once("error", () => done(false));
    });
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
/**
 * Tente d'héberger le service. « taken » si un autre programme tient déjà le port, ou a gagné la course :
 * le lancement échoue, ou (ancien service qui ne signale pas l'échec) ne se termine pas dans le délai.
 */
function tryHostService(port_1, launch_1) {
    return __awaiter(this, arguments, void 0, function* (port, launch, launchTimeoutMs = 10000) {
        if (yield portIsListening(port))
            return "taken";
        let timer;
        try {
            yield Promise.race([
                Promise.resolve().then(() => launch(port)),
                new Promise((_, reject) => (timer = setTimeout(() => reject(new Error("launch timeout")), launchTimeoutMs))),
            ]);
            return "hosted";
        }
        catch (error) {
            return "taken";
        }
        finally {
            clearTimeout(timer);
        }
    });
}
/**
 * Attend qu'un service écoute sur le port, ou l'héberge : immédiatement au démarrage (délai 0),
 * après `takeoverDelayMs` lors d'une coupure. Renvoie le rôle de cet organ.
 */
function ensureServiceAvailable(port_1, launch_1) {
    return __awaiter(this, arguments, void 0, function* (port, launch, options = {}) {
        const { since = Date.now(), takeoverDelayMs = 0, pollMs = 1000, launchTimeoutMs = 10000, log = () => undefined } = options;
        let warned = false;
        for (;;) {
            if (yield portIsListening(port))
                return "external";
            if (Date.now() - since >= takeoverDelayMs) {
                if ((yield tryHostService(port, launch, launchTimeoutMs)) === "hosted")
                    return "hosted";
                if (yield portIsListening(port))
                    return "external"; // un autre organ a gagné
                if (!warned)
                    log(`[bacnet service] impossible d'héberger le service sur le port ${port}, nouvel essai…`);
                warned = true;
            }
            yield sleep(pollMs);
        }
    });
}
//# sourceMappingURL=serviceElection.js.map