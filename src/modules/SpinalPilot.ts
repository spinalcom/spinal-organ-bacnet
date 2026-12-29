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

import { SpinalQueue, PILOT_STATES } from "spinal-connector-service";
import { IRequest, SpinalPilotModel } from "spinal-model-bacnet";

import BacnetUtilities from "../utilities/BacnetUtilities";
import { spinalMonitoring } from "./SpinalMonitoring";
import { isPriorityReadRequest, IPriorityReadRequest, isPriorityReleaseRequest, IPriorityReleaseRequest, isReleasablePriority, RELEASE_CAPABILITY } from "../utilities/priorityArray";

/** Une commande part tout de suite : le délai par défaut de SpinalQueue (3 s) sert à regrouper de gros lots. */
const PILOT_DEBOUNCE_MS = 10;

// the write priority is optional and not declared in IRequest
interface IPilotRequest extends IRequest {
	priority?: number | string;
}

/** résultat d'une lecture renvoyé au Studio dans la demande elle-même (attribut « result », JSON) */
function setPilotResult(pilot: SpinalPilotModel, json: string): void {
	const model = pilot as any;
	if (model.result && typeof model.result.set === "function") model.result.set(json);
	else if (typeof model.add_attr === "function") model.add_attr({ result: json });
}

function isReadPilot(pilot: SpinalPilotModel): boolean {
	try {
		const requests = pilot.requests.get();
		return Array.isArray(requests) && requests.some((r) => isPriorityReadRequest(r) || isPriorityReleaseRequest(r));
	} catch {
		return false;
	}
}

class SpinalPilot {
	private queue: SpinalQueue<SpinalPilotModel> = new SpinalQueue(PILOT_DEBOUNCE_MS);
	private isProcessing: boolean = false;
	private static instance: SpinalPilot;

	private constructor() {}

	public static getInstance(): SpinalPilot {
		if (!this.instance) {
			this.instance = new SpinalPilot();
			this.instance.init();
		}
		return this.instance;
	}

	private init() {
		this.queue.on("start", () => {
			console.log("[onCallback] start pilot...");
			this.pilot();
		});
	}

	public async addToPilotList(spinalPilotModel: SpinalPilotModel): Promise<void> {
		this.queue.addToQueue(spinalPilotModel);
	}

	private async pilot(): Promise<void> {
		if (this.isProcessing) return;

		this.isProcessing = true;

		try {
			while (!this.queue.isEmpty()) {
				const pilot = this.queue.dequeue();

				if (!pilot) {
					continue;
				}

				await this._handlePilot(pilot);
			}
		} finally {
			this.isProcessing = false;
		}
	}

	private async _handlePilot(pilot: SpinalPilotModel): Promise<void> {
		const actualState = pilot.state.get();

		// if the pilot is already treated, we remove it from the graph and exit
		if (actualState === PILOT_STATES.error || actualState === PILOT_STATES.success) {
			console.log("[_handlePilot] pilot already treated with state:", actualState);
			await pilot.removeFromGraph();
			return;
		}

		try {
			pilot.changeState(PILOT_STATES.processing);
			const requests = pilot.requests.get() as IPilotRequest[];
			if (!Array.isArray(requests) || requests.length === 0) {
				throw new Error("Pilot request list is empty");
			}

			// lecture du tableau de priorités demandée par le Studio : aucune écriture
			if (requests.every(isPriorityReadRequest)) {
				const results = [];
				for (const { read } of requests as unknown as IPriorityReadRequest[]) results.push(await BacnetUtilities.readPriorityArray(read.address, read.SADR, read.objectId));
				setPilotResult(pilot, JSON.stringify(results));
				pilot.changeState(PILOT_STATES.success);
				return;
			}
			// relâchement d'une priorité : NULL écrit à cette priorité, puis tableau relu pour le Studio
			if (requests.every(isPriorityReleaseRequest)) {
				if (!BacnetUtilities.getServiceInfo().capabilities.includes(RELEASE_CAPABILITY)) {
					throw new Error("service BACnet trop ancien pour relâcher une priorité : mettez-le à jour");
				}
				const results = [];
				for (const { release } of requests as unknown as IPriorityReleaseRequest[]) {
					const priority = Number(release.priority);
					if (!isReleasablePriority(priority)) throw new Error(`priorité ${release.priority} non relâchable`);
					const write = { address: release.address, SADR: release.SADR, deviceId: release.deviceId, objectId: release.objectId, priority, value: 0, release: true };
					await BacnetUtilities.sendPilotRequest(write);
					results.push(await BacnetUtilities.readPriorityArray(release.address, release.SADR, release.objectId));
					void spinalMonitoring.refreshAfterWrite(write as any);
				}
				setPilotResult(pilot, JSON.stringify(results));
				pilot.changeState(PILOT_STATES.success);
				return;
			}
			if (requests.some((r) => isPriorityReadRequest(r) || isPriorityReleaseRequest(r))) throw new Error("Pilot request mixes reads, releases and writes");

			for (const request of requests) {
				await BacnetUtilities.sendPilotRequest(request);
			}

			console.log("[_handlePilot] pilot success");

			pilot.changeState(PILOT_STATES.success);
			// relecture en arrière-plan : elle ne retarde ni la réponse, ni les commandes suivantes
			for (const request of requests) void spinalMonitoring.refreshAfterWrite(request);
		} catch (error: any) {
			console.error(`[_handlePilot] pilot failed due to: "${error.message}"`);
			if (isReadPilot(pilot)) setPilotResult(pilot, JSON.stringify({ error: String(error?.message || error) }));
			pilot.changeState(PILOT_STATES.error);
		} finally {
			await pilot.removeFromGraph();
		}
	}
}

const spinalPilot = SpinalPilot.getInstance();

export default spinalPilot;
export { spinalPilot };
