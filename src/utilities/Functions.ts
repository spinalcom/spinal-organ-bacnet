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

import { SpinalNode } from "spinal-env-viewer-graph-service";
import { objectReadQueue, OBJECT_READ_FEATURES } from "../modules/SpinalObjectReader";
import { COMMISSIONING_FEATURES } from "./commissioningTests";
import { SpinalDiscoverModel, SpinalListenerModel, SpinalOrganConfigModel, SpinalBacnetValueModel, SpinalPilotModel, BACNET_VALUES_STATE } from "spinal-model-bacnet";
import { STATES } from "spinal-connector-service";

import { SpinalNetworkUtilities } from "./SpinalNetworkUtilities";
import { spinalDiscover } from "../modules/SpinalDiscover";
import { spinalMonitoring } from "../modules/SpinalMonitoring";
import { spinalPilot, PILOT_FEATURES } from "../modules/SpinalPilot";

import pm2 from "pm2";

const Q = require("q");

export function bindAllModels(organModel: SpinalOrganConfigModel) {
	const listenerAlreadyBinded = new Set<number>();
	const discoverAlreadyBinded = new Set<number>();

	///////////////// listen discover model to browse bacnet network and get all devices (broadcast or unicast)
	bindDiscoverModel(organModel, discoverAlreadyBinded);

	///////////////// listen pilot model to update bacnet value of devices
	bindPilotModels(organModel);

	///////////////// listen listener model to monitor devices
	bindListenerModels(organModel, listenerAlreadyBinded);

	///////////////// listen allbacnetvalues model to get bacnet values of devices
	bindAllBacnetValues(organModel);

	// annonce à l'assistant du Studio : lecture en lot (parallèle, modes, battement de cœur) disponible
	publishOrganFeatures(organModel, [...OBJECT_READ_FEATURES, ...COMMISSIONING_FEATURES, ...PILOT_FEATURES, "historyDeadband", "eventLog"]);
}

export function publishOrganFeatures(organModel: SpinalOrganConfigModel, features: string[]) {
	const value = features.join(",");
	const model = organModel as any;
	if (!model.bacnetFeatures) model.add_attr({ bacnetFeatures: value });
	else if (model.bacnetFeatures.get() !== value) model.bacnetFeatures.set(value);
}

export const GetPm2Instance = (organName: string): Promise<pm2.ProcessDescription | undefined> => {
	return new Promise((resolve, reject) => {
		pm2.list((err: Error, apps: pm2.ProcessDescription[]) => {
			if (err) {
				return reject(err);
			}
			const instance = apps.find((app) => app.name === organName);

			resolve(instance);
		});
	});
};

/** délai avant de retirer une demande terminée du graphe : laisse le temps à l'interface de lire l'état final */
const FINISHED_VALUE_MODEL_TTL_MS = 60 * 1000;

function bindAllBacnetValues(organModel: SpinalOrganConfigModel) {
	// Demandes déjà prises en charge par cet organ. Auparavant chaque ajout dans la liste faisait retraiter
	// TOUTES les demandes : une demande encore en attente était remise en file (automate relu plusieurs fois)
	// et une demande en cours était passée en erreur puis supprimée alors que sa lecture continuait.
	const handled = new Set<number>();

	organModel.allBacnetValues.modification_date.bind(async () => {
		const allBacnetValuesList = await organModel.getBacnetValuesModelFromGraph();

		if (!allBacnetValuesList) {
			console.error("[bindCallback] no bacnet values model found in graph");
			return;
		}

		for (const spinalBacnetValueModel of Array.from(allBacnetValuesList) as SpinalBacnetValueModel[]) {
			const serverId = spinalBacnetValueModel._server_id;
			if (handled.has(serverId)) continue;
			handled.add(serverId);

			watchValueModelCompletion(spinalBacnetValueModel, () => handled.delete(serverId));
			SpinalBacnetValueModelCallback(spinalBacnetValueModel, organModel);
		}
	}, true);
}

/** Retire la demande du graphe une fois terminée (succès ou erreur), après FINISHED_VALUE_MODEL_TTL_MS. */
function watchValueModelCompletion(model: SpinalBacnetValueModel, onRemoved: () => void) {
	const isFinal = () => [BACNET_VALUES_STATE.success, BACNET_VALUES_STATE.error].includes(model.state.get());
	let scheduled = false;

	const schedule = () => {
		if (scheduled || !isFinal()) return;
		scheduled = true;
		model.state.unbind(binding);
		const timer = setTimeout(async () => {
			try {
				await model.removeFromGraph();
			} catch (error) {
				/* déjà retirée (par l'interface) */
			}
			onRemoved();
		}, FINISHED_VALUE_MODEL_TTL_MS);
		timer.unref?.();
	};

	const binding = model.state.bind(schedule, false);
	schedule();
}

function bindListenerModels(organModel: SpinalOrganConfigModel, listenerAlreadyBinded: Set<number>) {
	organModel.listener.modification_date.bind(async () => {
		const listenerList = await organModel.getListenerModelFromGraph();

		if (!listenerList) {
			console.error("[bindCallback] no listener model found in graph");
			return;
		}

		for (let i = 0; i < listenerList.length; i++) {
			const spinalListenerModel = listenerList[i];

			if (listenerAlreadyBinded.has(spinalListenerModel._server_id)) continue;

			SpinalListenerCallback(spinalListenerModel, organModel);
			listenerAlreadyBinded.add(spinalListenerModel._server_id);
		}
	}, true);
}

function bindPilotModels(organModel: SpinalOrganConfigModel) {
	organModel.pilot.modification_date.bind(async () => {
		const pilotList = await organModel.getPilotModelFromGraph();

		if (!pilotList) {
			console.error("[bindCallback] no pilot model found in graph");
			return;
		}

		for (const spinalPilotModel of pilotList) {
			SpinalPilotCallback(spinalPilotModel, organModel);
		}
	}, true);
}

function bindDiscoverModel(organModel: SpinalOrganConfigModel, discoverAlreadyBinded: Set<number>) {
	organModel.discover.modification_date.bind(async () => {
		const discoverList = await organModel.getDiscoverModelFromGraph();
		if (!discoverList) {
			console.error("[bindCallback] no discover model found in graph");
			return;
		}

		for (const spinalDiscoverModel of discoverList) {
			if (discoverAlreadyBinded.has(spinalDiscoverModel._server_id)) continue;

			SpinalDiscoverCallback(spinalDiscoverModel, organModel);
			discoverAlreadyBinded.add(spinalDiscoverModel._server_id);
		}
	});
}

export function restartProcessById(instanceId: string | number): Promise<boolean> {
	return new Promise((resolve, reject) => {
		pm2.restart(instanceId, (err) => {
			if (err) return resolve(false);
			resolve(true);
		});
	});
}

////////////////////////////////////////////////
////                 CALLBACKS                //
////////////////////////////////////////////////

async function SpinalDiscoverCallback(spinalDiscoverModel: SpinalDiscoverModel, organModel: SpinalOrganConfigModel): Promise<void | boolean> {
	try {
		// await WaitModelReady();
		//// this check is not necessary when not using load_type
		// const itsForThisOrgan = await checkOrgan(spinalDiscoverModel, organModel.id?.get() || '');
		// if (!itsForThisOrgan) return;

		const actualState = spinalDiscoverModel.state.get();

		// if the state is different than initial that means that the discover model was already treated
		if (actualState !== STATES.discovering && actualState !== STATES.initial) {
			spinalDiscoverModel.changeState(STATES.error);
			return spinalDiscoverModel.removeFromGraph();
		}

		spinalDiscover.addToQueue(spinalDiscoverModel);
		// new SpinalDiscover(spinalDiscoverModel);
	} catch (error) {
		spinalDiscoverModel.removeFromGraph();
	}
}

async function SpinalBacnetValueModelCallback(spinalBacnetValueModel: SpinalBacnetValueModel, organModel: SpinalOrganConfigModel): Promise<void | boolean> {
	// await WaitModelReady();

	try {
		//// this check is not necessary when not using load_type
		// const itsForThisOrgan = await checkOrgan(spinalBacnetValueModel, organModel.id?.get() || '');
		// if (!itsForThisOrgan) return;

		const { context, device } = await SpinalNetworkUtilities.initSpinalBacnetValueModel(spinalBacnetValueModel);

		if (spinalBacnetValueModel.state.get() === BACNET_VALUES_STATE.wait) objectReadQueue.add({ device: device.info.get(), node: device, context, model: spinalBacnetValueModel });
		else throw new Error("lost connection with bacnet network");
	} catch (error) {
		// sans ce message, le Studio affichait un échec que rien n'expliquait dans les journaux de l'organ
		console.error(`[object read] demande refusée : ${(error as Error)?.message || error}`);
		await spinalBacnetValueModel.changeState(BACNET_VALUES_STATE.error);
		return spinalBacnetValueModel.removeFromGraph();
	}
}

function SpinalListenerCallback(spinalListenerModel: SpinalListenerModel, organModel: SpinalOrganConfigModel): void {
	// await WaitModelReady();

	//// this check is not necessary when not using load_type
	// const itsForThisOrgan = await checkOrgan(spinalListenerModel, organModel.id?.get() || '');
	// if (itsForThisOrgan) spinalMonitoring.addToMonitoringList(spinalListenerModel);

	spinalMonitoring.addToMonitoringList(spinalListenerModel);
}

function SpinalPilotCallback(spinalPilotModel: SpinalPilotModel, organModel: SpinalOrganConfigModel): void {
	// await WaitModelReady();
	//// this check is not necessary when not using load_type
	// const itsForThisOrgan = await checkOrgan(spinalPilotModel, organModel.id?.get() || '');
	// if (itsForThisOrgan) spinalPilot.addToPilotList(spinalPilotModel);

	spinalPilot.addToPilotList(spinalPilotModel);
}

export function loadPtrValue(ptrModel: spinal.Ptr): Promise<any> {
	return new Promise((resolve) => {
		ptrModel.load((data) => resolve(data));
	});
}

export function decodeBitStringValue(value: { value: number[]; bitsUsed: number }, bitText: string | string[] = []): { id: number; value: boolean; name: string }[] {
	if (!Array.isArray(bitText)) bitText = [bitText];

	const result: { id: number; value: boolean; name: string }[] = [];
	const { value: valueArray, bitsUsed } = value;

	for (let i = 0; i < bitsUsed; i++) {
		const byteIndex = Math.floor(i / 8);
		const bitIndex = i % 8;

		const isActive = (valueArray[byteIndex] & (1 << bitIndex)) !== 0;
		const name = bitText[i] || `Bit ${i}`;

		result.push({ id: i, value: isActive, name });
	}

	return result;
}
