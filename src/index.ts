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

require("json5/lib/register");
// first: with BACNET_READ_ONLY, the BACnet client refuses what changes a device, before anything loads it
import "./utilities/readOnlyGuard";

import { configureLogging } from "./utilities/debugLog";
import { FileSystem, spinalCore } from "spinal-core-connectorjs_type";
import { graphReady } from "spinal-model-graph";
import { BACNET_ORGAN_TYPE, SpinalOrganConfigModel } from "spinal-model-bacnet";
import { SpinalConnectorService } from "spinal-connector-service";
import { GetPm2Instance, bindAllModels, restartProcessById } from "./utilities/Functions";

import ConfigFile from "spinal-lib-organ-monitoring";
import * as nodePath from "path";
import BacnetUtilities from "./utilities/BacnetUtilities";
import { launchBacnetService, SERVICE_NAME } from "spinal-bacnet-service";
import { clearOrgan } from "./utilities/clearOrgan";

import { isReadOnly } from "./utilities/readOnly";
import { pollFactor } from "./utilities/pollFactor";
import { getConfig } from "./config";

configureLogging();

// const { protocol, host, port, userId, password, path, name } = config.spinalConnector;

//// Load environment variables for the organ configuration
const { protocol, host, port, userId, password, path, name } = getConfig()?.spinalConnector;

if (isReadOnly()) console.log("[read-only] BACNET_READ_ONLY is set: this organ never writes to a device, command requests are refused");
if (pollFactor() !== 1) console.log(`[poll-factor] BACNET_POLL_FACTOR is set: every polling interval is multiplied by ${pollFactor()}`);

const url = `${protocol}://${userId}:${password}@${host}:${port}/`;
const connect = spinalCore.connect(url);

const organInfo = {
	name: name,
	type: BACNET_ORGAN_TYPE,
	path: nodePath.normalize(`${path as string}/${name}`),
	model: new SpinalOrganConfigModel(name, BACNET_ORGAN_TYPE),
};

const spinalConnectorService = SpinalConnectorService.getInstance();

// what the hub keeps (a hub converted to graph-native nodes, or not) is known before anything is loaded or made
graphReady(connect)
	.catch((e) => console.error("graphReady:", e?.message || e))
	.then(() => spinalConnectorService.initialize(connect, organInfo))
	.then(async ({ alreadyExists, node: organModel }) => {
		await organModel.initializeModelsList(); // initialize the list of models in the organ

		const message = alreadyExists ? "organ found !" : "organ not found, creating new organ !";
		console.log("[thenCallback] ", message);

		if (alreadyExists) {
			const { valid, message } = await organModel.checkOrganDataValidity();
			if (!valid) {
				const clear = process.env.CLEAR_ORGAN_IF_NOT_COMPATIBLE == "1" || process.env.CLEAR_ORGAN_IF_NOT_COMPATIBLE == "true";

				// if the organ is not compatible and the clear flag is not set, throw an error
				if (!clear) throw new Error(message);

				await clearOrgan(organModel as SpinalOrganConfigModel);
			}
		}

		const bacnetServicePort = process.env.BACNET_SERVICE_PORT?.trim() || "47810";
		const launchItOwnService = process.env.LAUNCH_OWN_BACNET_SERVICE?.trim() == "1" || process.env.LAUNCH_OWN_BACNET_SERVICE?.trim() == "true";

		let serverServiceName = SERVICE_NAME;

		if (launchItOwnService) {
			serverServiceName = `spinal-bacnet-service_${Date.now()}`;
			await launchBacnetService(Number(bacnetServicePort), serverServiceName);
			console.log(`[thenCallback] Own BACnet service launched with name ${serverServiceName}`);
		} // launch the bacnet servicee

		const clientServiceName = process.env.ORGAN_NAME || `spinal-organ-bacnet_${Date.now()}`;
		await BacnetUtilities.initAndConnect(clientServiceName, serverServiceName, Number(bacnetServicePort)); // initialize and connect to the bacnet server
		await ConfigFile.init(connect, name, host, protocol, Number(port)); // API health

		const pm2_instance = await GetPm2Instance(name);
		const pm2_id = pm2_instance ? (pm2_instance as any).pm_id : null;

		// if it is running by pm2, bind the restart function to restart the process
		if (pm2_id) {
			organModel.restart?.set(false);

			organModel.restart.bind(() => {
				if (!organModel.restart?.get()) return;
				restartProcessById(pm2_id);
			});
		}

		bindAllModels(organModel as SpinalOrganConfigModel);
	})
	.catch((err) => {
		console.error("[catchCallback] Error", err);
	});
