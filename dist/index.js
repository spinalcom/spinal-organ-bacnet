"use strict";
/*
 * Copyright 2022 SpinalCom - www.spinalcom.com
 *
 * This file is part of SpinalCore.
 *
 * Please read all of the following terms and conditions
 * of the Free Software license Agreement ("Agreement")
 * carefully.
 *
 * This Agreement is a legally binding contract between
 * the Licensee (as defined below) and SpinalCom that
 * sets forth the terms and conditions that govern your
 * use of the Program. By installing and/or using the
 * Program, you agree to abide by all the terms and
 * conditions stated or referenced herein.
 *
 * If you do not agree to abide by these terms and
 * conditions, do not demonstrate your acceptance and do
 * not install or use the Program.
 * You should have received a copy of the license along
 * with this file. If not, see
 * <http://resources.spinalcom.com/licenses.pdf>.
 */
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
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
require("json5/lib/register");
const debugLog_1 = require("./utilities/debugLog");
const spinal_core_connectorjs_type_1 = require("spinal-core-connectorjs_type");
const spinal_model_bacnet_1 = require("spinal-model-bacnet");
const spinal_connector_service_1 = require("spinal-connector-service");
const Functions_1 = require("./utilities/Functions");
const spinal_lib_organ_monitoring_1 = __importDefault(require("spinal-lib-organ-monitoring"));
const nodePath = __importStar(require("path"));
const BacnetUtilities_1 = __importDefault(require("./utilities/BacnetUtilities"));
const spinal_bacnet_service_1 = require("spinal-bacnet-service");
const clearOrgan_1 = require("./utilities/clearOrgan");
const config_1 = require("./config");
(0, debugLog_1.configureLogging)();
// const { protocol, host, port, userId, password, path, name } = config.spinalConnector;
//// Load environment variables for the organ configuration
const { protocol, host, port, userId, password, path, name } = (0, config_1.getConfig)()?.spinalConnector;
const url = `${protocol}://${userId}:${password}@${host}:${port}/`;
const connect = spinal_core_connectorjs_type_1.spinalCore.connect(url);
const organInfo = {
    name: name,
    type: spinal_model_bacnet_1.BACNET_ORGAN_TYPE,
    path: nodePath.normalize(`${path}/${name}`),
    model: new spinal_model_bacnet_1.SpinalOrganConfigModel(name, spinal_model_bacnet_1.BACNET_ORGAN_TYPE),
};
const spinalConnectorService = spinal_connector_service_1.SpinalConnectorService.getInstance();
spinalConnectorService
    .initialize(connect, organInfo)
    .then(async ({ alreadyExists, node: organModel }) => {
    await organModel.initializeModelsList(); // initialize the list of models in the organ
    const message = alreadyExists ? "organ found !" : "organ not found, creating new organ !";
    console.log("[thenCallback] ", message);
    if (alreadyExists) {
        const { valid, message } = await organModel.checkOrganDataValidity();
        if (!valid) {
            const clear = process.env.CLEAR_ORGAN_IF_NOT_COMPATIBLE == "1" || process.env.CLEAR_ORGAN_IF_NOT_COMPATIBLE == "true";
            // if the organ is not compatible and the clear flag is not set, throw an error
            if (!clear)
                throw new Error(message);
            await (0, clearOrgan_1.clearOrgan)(organModel);
        }
    }
    const bacnetServicePort = process.env.BACNET_SERVICE_PORT?.trim() || "47810";
    const launchItOwnService = process.env.LAUNCH_OWN_BACNET_SERVICE?.trim() == "1" || process.env.LAUNCH_OWN_BACNET_SERVICE?.trim() == "true";
    let serverServiceName = spinal_bacnet_service_1.SERVICE_NAME;
    if (launchItOwnService) {
        serverServiceName = `spinal-bacnet-service_${Date.now()}`;
        await (0, spinal_bacnet_service_1.launchBacnetService)(Number(bacnetServicePort), serverServiceName);
        console.log(`[thenCallback] Own BACnet service launched with name ${serverServiceName}`);
    } // launch the bacnet servicee
    const clientServiceName = process.env.ORGAN_NAME || `spinal-organ-bacnet_${Date.now()}`;
    await BacnetUtilities_1.default.initAndConnect(clientServiceName, serverServiceName, Number(bacnetServicePort)); // initialize and connect to the bacnet server
    await spinal_lib_organ_monitoring_1.default.init(connect, name, host, protocol, Number(port)); // API health
    const pm2_instance = await (0, Functions_1.GetPm2Instance)(name);
    const pm2_id = pm2_instance ? pm2_instance.pm_id : null;
    // if it is running by pm2, bind the restart function to restart the process
    if (pm2_id) {
        organModel.restart?.set(false);
        organModel.restart.bind(() => {
            if (!organModel.restart?.get())
                return;
            (0, Functions_1.restartProcessById)(pm2_id);
        });
    }
    (0, Functions_1.bindAllModels)(organModel);
})
    .catch((err) => {
    console.error("[catchCallback] Error", err);
});
//# sourceMappingURL=index.js.map