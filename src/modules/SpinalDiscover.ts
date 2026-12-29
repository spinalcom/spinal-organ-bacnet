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

import { EventEmitter } from "events";
import { SpinalQueue } from "spinal-connector-service";
import { SpinalGraphService, SpinalNode, SpinalNodeRef } from "spinal-env-viewer-graph-service";
import { SpinalBmsDevice } from "spinal-model-bmsnetwork";
import { SpinalDevice } from "./SpinalDevice";
import { IDevice } from "../Interfaces/IDevice";
import { SpinalDiscoverModel } from "spinal-model-bacnet";
import { STATES } from "spinal-connector-service";
import { SpinalNetworkUtilities } from "../utilities/SpinalNetworkUtilities";
import { PropertyIds } from "../utilities/GlobalVariables";
import BacnetUtilities from "../utilities/BacnetUtilities";
import { getConfig } from "../config";
import { unansweredWatch } from "./UnansweredTargets";

class SpinalDiscover {
	private bindSateProcess: any;
	// private client: bacnet;
	private CONNECTION_TIME_OUT: number;
	private devices: Map<number, SpinalDevice> = new Map();
	private discoverModel: SpinalDiscoverModel;

	constructor(model: SpinalDiscoverModel) {
		this.discoverModel = model;
		this.CONNECTION_TIME_OUT = model.network?.timeout?.get() || 15000;

		// this.init(model)
	}

	public async init(): Promise<void> {
		// this.client = await BacnetUtilities.getClient();
		this._bindState();
	}

	private _bindState(): void {
		this.bindSateProcess = this.discoverModel.state.bind(() => {
			switch (this.discoverModel.state.get()) {
				case STATES.discovering:
					this._discover();
					break;

				case STATES.creating:
					this._createNodes();

				default:
					break;
			}
		});
	}

	private getNetworkInfo(): any {
		const tempNetwork = this.discoverModel.network?.get() || {};

		return {
			mode: tempNetwork.useBroadcast ? "broadcast" : "unicast",
			broadcastAddress: tempNetwork.address || "255.255.255.255",
			port: tempNetwork.port || 47808,
			interface: tempNetwork.interface || "",
			apduTimeout: tempNetwork.apduTimeout || 3000,
			ips: tempNetwork.ips || [],
		};
	}

	private async _discover(): Promise<void> {
		const networkInfo = this.getNetworkInfo();
		try {
			console.log("[_discover] Starting discovery using:", networkInfo.mode);

			// délai proportionnel au nombre de cibles : le service sonde par lots de 8 les adresses muettes
			// (≈ 2 délais APDU par lot), plus l'attente des I-Am
			const targets = Array.isArray(networkInfo.ips) ? networkInfo.ips.length : 0;
			const apduTimeout = Number(networkInfo.apduTimeout) || 3000;
			const timeoutMs = Math.max(5 * 60_000, 60_000 + Math.ceil(targets / 8) * apduTimeout * 3);

			const devices = await BacnetUtilities.discoverDevices(networkInfo, { timeoutMs });
			this._recordUnanswered(networkInfo, devices || []);

			if (devices.length === 0) {
				console.log("[_discover] No device found, timeout !");
				this.discoverModel.changeState(STATES.timeout);
				return;
			}

			this.discoverModel.setTreeDiscovered(devices);
			this.discoverModel.changeState(STATES.discovered);

		} catch (error) {
			console.log("[_discover] No device found, timeout !");
			this._recordUnanswered(networkInfo, []);
			this.discoverModel.changeState(STATES.timeout);
		}
	}

	/** IP unicast restées muettes : mémorisées pour le rapport du Studio et resondées (UnansweredTargets) */
	private _recordUnanswered(networkInfo: any, devices: IDevice[]): void {
		try {
			unansweredWatch.recordDiscovery(networkInfo, devices as any[], this.discoverModel.network?.name?.get?.() || "");
		} catch (error: any) {
			console.warn("[_discover] IP sans réponse non mémorisées :", error?.message || error);
		}
	}

	private async _createNodes(): Promise<void> {
		console.log("[_createNodes] creating nodes in graph...");

		try {
			const queue = await this._getDevicesSelected(this.discoverModel);
			const { context, graph, organ, network } = await SpinalNetworkUtilities.initSpinalDiscoverNetwork(this.discoverModel);
			const devicesObj = await this._getDevicesNodes(network);

			while (!queue.isEmpty()) {
				const device = queue.dequeue();
				if (typeof device === "undefined") continue;

				const deviceId = device.deviceId;

				const deviceAlreadyExist = devicesObj[deviceId];

				let spinalDevice = this.devices.get(deviceId);
				if (!spinalDevice) {
					spinalDevice = new SpinalDevice(device as any);
					await spinalDevice.init();
					this.devices.set(deviceId, spinalDevice);
				}

				if (spinalDevice) await spinalDevice.createDeviceNodeInGraph(graph, context, network, deviceAlreadyExist);

				// if (deviceAlreadyExist) continue;
			}

			this.discoverModel.changeState(STATES.created);
			console.log("[_createNodes] nodes created with success!");
		} catch (error) {
			this.discoverModel.changeState(STATES.error);
			console.error("[_createNodes] Error creating nodes:", (error as Error).message || error);
		} finally {
			const state = this.discoverModel.state.get();
			if (state === STATES.created) {
				this.discoverModel.state.unbind(this.bindSateProcess);
				this.discoverModel.removeFromGraph();
			}
		}
	}

	private async _getDevicesNodes(network: SpinalNode): Promise<{ [key: number]: SpinalNode }> {
		const obj: { [key: number]: SpinalNode } = {};

		const devices = await network.getChildren(SpinalBmsDevice.relationName);

		for (const device of devices) {
			const id = device.info.idNetwork?.get();
			if (typeof id !== "undefined") obj[id] = device;
		}

		return obj;
	}

	private async _getDevicesSelected(discoverModel: SpinalDiscoverModel): Promise<SpinalQueue<spinal.Model>> {
		const queue: SpinalQueue<spinal.Model> = new SpinalQueue();
		const { protocol, host, port } = getConfig()?.spinalConnector;
		const url = `${protocol}://${host}:${port}`;
		console.log("[_getDevicesSelected] ", url);
		const list = await discoverModel.getTreeToCreate(url);
		queue.addToQueue(list);

		return queue;
	}
}

class Discover extends EventEmitter {
	private _discoverQueue: SpinalQueue<SpinalDiscoverModel> = new SpinalQueue();
	private _isProcess: boolean = false;
	private static instance: Discover;

	private constructor() {
		super();
		this._listenEvent();
	}

	public static getInstance(): Discover {
		if (!this.instance) this.instance = new Discover();
		return this.instance;
	}

	public addToQueue(model: SpinalDiscoverModel) {
		this._discoverQueue.addToQueue(model);
	}

	private _listenEvent() {
		this._discoverQueue.on("start", () => {
			if (!this._isProcess) {
				this._isProcess = true;
				this._discoverNext();
			}
		});

		this.on("next", () => {
			this._discoverNext();
		});
	}

	private _discoverNext() {
		if (this._discoverQueue.isEmpty()) {
			this._isProcess = false;
			return;
		}

		const model = this._discoverQueue.dequeue();
		if (!model) {
			this.emit("next");
			return;
		}

		const spinalDiscover = new SpinalDiscover(model);
		spinalDiscover.init();
		let timeout = false;

		let bindSateProcess = model.state.bind(() => {
			const state = model.state.get();

			switch (state) {
				case STATES.discovered:
					model.state.unbind(bindSateProcess);
					if (!timeout) this.emit("next");
					break;

				case STATES.timeout:
					if (!timeout) this.emit("next");
					timeout = true;

				default:
					break;
			}
		});
	}
}

export const spinalDiscover = Discover.getInstance();
export default spinalDiscover;
