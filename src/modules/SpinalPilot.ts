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
import { isPresentValueReadRequest, isWriteCheckRequest, IPresentValueReadRequest, IWriteCheckRequest, readPresentValues, writeCheck, TEST_PRIORITY } from "../utilities/commissioningTests";
import { isPointStatusRequest, IPointStatusRequest, readPointStatus } from "../utilities/pointStatus";
import { collectHealth, isHealthRequest } from "../utilities/organHealth";
import { serviceHosting } from "../utilities/serviceElection";
import { objectReadQueue } from "./SpinalObjectReader";
import { CommandAction, commandLog, CommandMeta, metaOf } from "./commandLog";
import { isTimedWriteRequest, ITimedWriteRequest, targetKey, TimedReleases } from "./TimedReleases";

/** demandes du Studio qui renvoient un résultat (lectures, relâchements, tests de commissioning) */
const isResultRequest = (r: any) => isPointStatusRequest(r) || isHealthRequest(r) || isTimedWriteRequest(r) || isPriorityReadRequest(r) || isPriorityReleaseRequest(r) || isPresentValueReadRequest(r) || isWriteCheckRequest(r);

/** fonctionnalités annoncées au Studio (attribut bacnetFeatures de l'organ) */
export const PILOT_FEATURES = ["pointStatus", "timedWrite", "commandLog", "health", "pointValues"];

const serviceCanRelease = () => BacnetUtilities.getServiceInfo().capabilities.includes(RELEASE_CAPABILITY);

/** commandes temporaires : relâchées par l'organ à l'échéance */
export const timedReleases = new TimedReleases({
	readPriorityArray: (address, sadr, objectId) => BacnetUtilities.readPriorityArray(address, sadr, objectId),
	write: (request) => BacnetUtilities.sendPilotRequest(request),
	canRelease: serviceCanRelease,
	refresh: (request) => void spinalMonitoring.refreshAfterWrite(request),
});

/** exécute une commande et la note au journal, réussie ou non */
async function logged<T>(target: any, details: { action: CommandAction; value?: any; priority?: any; meta: CommandMeta }, action: () => Promise<T>): Promise<T> {
	const { meta, priority, ...rest } = details;
	const entry = { ...rest, ...(Number(priority) ? { priority: Number(priority) } : {}), ...meta };
	try {
		const result = await action();
		commandLog.record(target, { ...entry, ok: true });
		return result;
	} catch (error: any) {
		commandLog.record(target, { ...entry, ok: false, error: error?.message || String(error) });
		throw error;
	}
}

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

			// analyse de commissioning : lecture en direct (aucune écriture)
			if (requests.every(isPresentValueReadRequest)) {
				const results = await readPresentValues(requests as unknown as IPresentValueReadRequest[], {
					readProperty: (address, sadr, objectId, property) => BacnetUtilities.readPropertyRaw(address, sadr, objectId, property),
				});
				setPilotResult(pilot, JSON.stringify(results));
				pilot.changeState(PILOT_STATES.success);
				return;
			}
			// analyse de commissioning : test d'écriture non intrusif (valeur actuelle réécrite en P16, puis relâchée)
			if (requests.every(isWriteCheckRequest)) {
				const canRelease = serviceCanRelease();
				const results = [];
				for (const request of requests as unknown as IWriteCheckRequest[]) {
					const { test } = request;
					const result = await writeCheck(test, {
						canRelease,
						readPriorityArray: (address, sadr, objectId) => BacnetUtilities.readPriorityArray(address, sadr, objectId),
						write: (request) => BacnetUtilities.sendPilotRequest(request),
					});
					if (result.status !== "ok") console.log(`[_handlePilot] test d'écriture ${test.address} ${test.objectId.type}:${test.objectId.instance} : ${result.status} — ${result.reason}`);
					if (result.status !== "skipped") commandLog.record(test, { action: "test", value: result.value, priority: TEST_PRIORITY, ok: result.status === "ok", ...(result.status === "ok" ? {} : { error: result.reason }), ...metaOf(request) });
					results.push(result);
				}
				setPilotResult(pilot, JSON.stringify(results));
				pilot.changeState(PILOT_STATES.success);
				return;
			}
			// état réel des points (alarme, défaut, forcé localement, hors service) et libellés : aucune écriture
			if (requests.every(isPointStatusRequest)) {
				const results = [];
				for (const request of requests as unknown as IPointStatusRequest[]) results.push(await readPointStatus(request, (device, objects, texts, values) => BacnetUtilities.getPointStatus(device, objects, texts, values)));
				setPilotResult(pilot, JSON.stringify(results));
				pilot.changeState(PILOT_STATES.success);
				return;
			}
			// santé de l'organ et du service
			if (requests.every(isHealthRequest)) {
				const health = await collectHealth({
					service: () => BacnetUtilities.getServiceHealth(),
					serviceInfo: () => BacnetUtilities.getServiceInfo(),
					hostsService: () => serviceHosting.here,
					monitoring: () => spinalMonitoring.stats(),
					objectReads: () => objectReadQueue.stats(),
					timedReleases: () => timedReleases.list().length,
				});
				setPilotResult(pilot, JSON.stringify([health]));
				pilot.changeState(PILOT_STATES.success);
				return;
			}
			// commande temporaire : écrite puis relâchée par l'organ à l'échéance
			if (requests.every(isTimedWriteRequest)) {
				const results = [];
				for (const request of requests as unknown as ITimedWriteRequest[]) {
					const { timed } = request;
					const meta = metaOf(request);
					const until = Date.now() + Number(timed.durationS) * 1000;
					results.push(await logged(timed, { action: "timed", value: timed.value, priority: timed.priority, meta, ...(Number.isFinite(until) && { until }) }, () => timedReleases.write(request, meta)));
					void spinalMonitoring.refreshAfterWrite(timed as any);
				}
				setPilotResult(pilot, JSON.stringify(results));
				pilot.changeState(PILOT_STATES.success);
				return;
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
				if (!serviceCanRelease()) {
					throw new Error("service BACnet trop ancien pour relâcher une priorité : mettez-le à jour");
				}
				const results = [];
				for (const request of requests as unknown as IPriorityReleaseRequest[]) {
					const { release } = request;
					const priority = Number(release.priority);
					if (!isReleasablePriority(priority)) throw new Error(`priorité ${release.priority} non relâchable`);
					const write = { address: release.address, SADR: release.SADR, deviceId: release.deviceId, objectId: release.objectId, priority, value: 0, release: true };
					await timedReleases.lock.run(targetKey(write), () =>
						logged(write, { action: "release", priority, meta: metaOf(request) }, async () => {
							await BacnetUtilities.sendPilotRequest(write);
							timedReleases.cancel(write);
						}),
					);
					results.push(await BacnetUtilities.readPriorityArray(release.address, release.SADR, release.objectId));
					void spinalMonitoring.refreshAfterWrite(write as any);
				}
				setPilotResult(pilot, JSON.stringify(results));
				pilot.changeState(PILOT_STATES.success);
				return;
			}
			if (requests.some(isResultRequest)) throw new Error("Pilot request mixes reads, releases, tests and writes");

			for (const request of requests) {
				const { meta, ...write } = request as any;
				const released = write.release === true || write.value === null;
				await timedReleases.lock.run(targetKey(write), () =>
					logged(write, { action: released ? "release" : "write", ...(released ? {} : { value: write.value }), priority: write.priority, meta: metaOf(request) }, async () => {
						await BacnetUtilities.sendPilotRequest(write);
						timedReleases.cancel(write);
					}),
				);
			}

			console.log("[_handlePilot] pilot success");

			pilot.changeState(PILOT_STATES.success);
			// relecture en arrière-plan : elle ne retarde ni la réponse, ni les commandes suivantes
			for (const request of requests) void spinalMonitoring.refreshAfterWrite(request);
		} catch (error: any) {
			console.error(`[_handlePilot] pilot failed due to: "${error.message}"`);
			// raison du refus rendue au Studio, pour une écriture aussi (objet en lecture seule, automate injoignable…)
			setPilotResult(pilot, JSON.stringify({ error: String(error?.message || error) }));
			pilot.changeState(PILOT_STATES.error);
		} finally {
			await pilot.removeFromGraph();
		}
	}
}

const spinalPilot = SpinalPilot.getInstance();

export default spinalPilot;
export { spinalPilot };
