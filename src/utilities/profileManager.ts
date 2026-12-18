import { SpinalContext, SpinalNode } from "spinal-model-graph";
import { DeviceProfileUtilities } from "spinal-env-viewer-plugin-network-tree-service";
import { SpinalGraphService, SpinalNodeRef } from "spinal-env-viewer-graph-service";
import { serviceDocumentation } from "spinal-env-viewer-plugin-documentation-service";
import { BacnetEnum } from "./bacnetEnum";
import { IObjectId } from "../Interfaces";
import EventEmitter = require("node:events");

export type IProfileData = {
	monitoring?: string;
	interval?: number;
	children?: IObjectId[];
};

type IMonitoData = {
	monitoring: {
		Monitoring: string;
		IntervalTime: number;
	};
	children: IObjectId[];
};

export default class ProfileManager extends EventEmitter {
	private static instance: ProfileManager;
	private _profiles: Map<string, IProfileData[]>;
	private _isProcessingQueue: boolean = false;
	private _boundProfiles: Set<string> = new Set();
	private _changeTimers: Map<string, ReturnType<typeof setTimeout>> = new Map();
	private _refreshing: Set<string> = new Set();
	private _refreshPending: Set<string> = new Set();

	/**
	 * Délai de regroupement des modifications d'un profil (ms). Plusieurs écritures rapprochées (réglages
	 * successifs depuis le Studio, action groupée en plusieurs étapes) ne déclenchent qu'une relecture
	 * et un seul « changed ». BACNET_PROFILE_CHANGE_DELAY_MS, 3000 par défaut.
	 */
	public static changeDelayMs = Math.max(0, Number(process.env.BACNET_PROFILE_CHANGE_DELAY_MS ?? 3000) || 0);

	private constructor() {
		super();
		this._profiles = new Map();
	}

	public static getInstance(): ProfileManager {
		if (!ProfileManager.instance) {
			ProfileManager.instance = new ProfileManager();
		}
		return ProfileManager.instance;
	}

	public async getProfileData(profileSpinalNode: SpinalNode): Promise<IProfileData[]> {
		// Wait if another process is currently processing the queue
		// This ensures that we don't have multiple processes trying to access the same profile data at the same time
		await this._waitIfProcessing();

		const profileId = profileSpinalNode.getId().get();
		const profileData = this._profiles.get(profileId);

		if (profileData) return profileData;

		this._bindProfileNode(profileSpinalNode);
		this._isProcessingQueue = true;
		try {
			const data = await this._fetchProfileData(profileSpinalNode);
			this._profiles.set(profileId, data);
			return data;
		} finally {
			this._isProcessingQueue = false;
		}
	}

	private _bindProfileNode(profileSpinalNode: SpinalNode): void {
		const profileId = profileSpinalNode.getId().get();
		if (this._boundProfiles.has(profileId)) return;
		this._boundProfiles.add(profileId);
		profileSpinalNode.info.directModificationDate.bind(() => this.scheduleRefresh(profileSpinalNode), false);
	}

	/** relit le profil après un délai de calme : les modifications rapprochées sont regroupées */
	public scheduleRefresh(profileSpinalNode: SpinalNode): void {
		const profileId = profileSpinalNode.getId().get();
		const previous = this._changeTimers.get(profileId);
		if (previous) clearTimeout(previous);
		const timer = setTimeout(() => {
			this._changeTimers.delete(profileId);
			void this.refreshProfile(profileSpinalNode);
		}, ProfileManager.changeDelayMs);
		this._changeTimers.set(profileId, timer);
	}

	/** relit le profil et émet « changed » ; une modification arrivée pendant la relecture en relance une */
	public async refreshProfile(profileSpinalNode: SpinalNode): Promise<void> {
		const profileId = profileSpinalNode.getId().get();
		if (this._refreshing.has(profileId)) {
			this._refreshPending.add(profileId);
			return;
		}
		this._refreshing.add(profileId);
		try {
			do {
				this._refreshPending.delete(profileId);
				try {
					const data = await this._fetchProfileData(profileSpinalNode);
					this._profiles.set(profileId, data);
					const points = data.reduce((sum, el) => sum + (el.children?.length || 0), 0);
					console.log(`[bindCallback] Profile "${profileSpinalNode.getName?.().get?.() ?? profileId}" updated: ${points} point(s) in ${data.length} interval(s)`);
					this.emit("changed", { profileId, data });
				} catch (error) {
					console.error("[bindCallback] Failed to refresh profile data", error);
				}
			} while (this._refreshPending.has(profileId));
		} finally {
			this._refreshing.delete(profileId);
		}
	}

	private async _waitIfProcessing(): Promise<void> {
		while (this._isProcessingQueue) {
			await new Promise((resolve) => setTimeout(resolve, 500));
		}
	}

	private async _fetchProfileData(profileNode: SpinalNode): Promise<IProfileData[]> {
		SpinalGraphService._addNode(profileNode);
		const contextNode = await this._getProfileContext(profileNode);
		if (!contextNode) throw new Error("Profile context not found");
		SpinalGraphService._addNode(contextNode);

		const profileId = profileNode.getId().get();
		const contextId = contextNode.getId().get();

		const intervalsNodes = await DeviceProfileUtilities.getIntervalNodes(profileId, contextId);
		const promises = intervalsNodes.map((intervalNode) => this._getIntervalInfo(intervalNode));

		return Promise.all(promises).then((result) => this._filterIntervals(result));
	}

	private async _getProfileContext(profileNode: SpinalNode): Promise<SpinalContext> {
		const parents = await profileNode.getParents("hasParts");
		const parent = parents[0];
		const contexts = await parent.getParents("hasDevice");
		return contexts[0];
	}

	private async _filterIntervals(monitors: IMonitoData[]) {
		const res: IProfileData[] = [];

		for (const monitor of monitors) {
			if (!monitor || monitor.monitoring.IntervalTime <= 0 || monitor.children.length <= 0) continue;
			const { monitoring, children } = monitor;

			res.push({
				interval: monitoring.IntervalTime,
				monitoring: monitoring.Monitoring,
				children,
			});
		}

		return res;
	}

	private async _getIntervalInfo(intervalNodeRef: SpinalNodeRef): Promise<IMonitoData> {
		return Promise.all([this._getSharedAttributes(intervalNodeRef), this._getEndpointsObjectIds(intervalNodeRef)]).then(([monitoring, children]) => {
			return { monitoring, children };
		});
	}

	private async _getSharedAttributes(intervalNode: SpinalNodeRef): Promise<{ Monitoring: string; IntervalTime: number }> {
		const attributeCategory = "Supervision";

		const realNode = SpinalGraphService.getRealNode(intervalNode.id.get());
		const attributes = await serviceDocumentation.getAttributesByCategory(realNode, attributeCategory);

		return attributes.reduce(
			(obj: { Monitoring: string; IntervalTime: number }, attribute) => {
				const label: string = attribute.label.get();
				const value: string = attribute.value.get();

				if (label === "Monitoring") obj.Monitoring = value;
				else if (label === "IntervalTime") obj.IntervalTime = Number(value);

				return obj;
			},
			{ Monitoring: "", IntervalTime: 0 },
		);
	}

	private async _getEndpointsObjectIds(intervalNode: SpinalNodeRef): Promise<IObjectId[]> {
		const intervalRealNode = SpinalGraphService.getRealNode(intervalNode.id.get());
		const profileItems = await intervalRealNode.getChildren(["hasIntervalTime"]);

		const promises = profileItems.map(async (item) => {
			const { instance, savetimeseries } = await this._getInstanceAnPriority(item);

			return { instance, savetimeseries, type: this._getBacnetObjectType(item) };
		});

		return Promise.all(promises).then((result) => {
			return result.filter((item) => item.instance !== undefined) as unknown as IObjectId[];
		});
	}

	private async _getInstanceAnPriority(item: SpinalNode): Promise<{ instance: number | undefined; savetimeseries: spinal.Model | undefined }> {
		const attributes = await serviceDocumentation.getAttributesByCategory(item, "default");
		const result: { instance: number | undefined; savetimeseries: spinal.Model | undefined } = { instance: undefined, savetimeseries: undefined };

		for (const attr of attributes) {
			const label = attr.label.get();
			const value = attr.value;

			if (label === "IDX") result.instance = parseInt(value.get()) + 1;
			else if (label.toLowerCase() === "savetimeseries") result.savetimeseries = value;
		}

		return result;
	}

	private _getBacnetObjectType(item: SpinalNode): number {
		let type = item.getType().get();
		if (type.toLowerCase() == "loopvalue") type = "loop";

		const typeToKebabCase = type.replace(/[A-Z]/g, (match) => `_${match.toLowerCase()}`); // convert camelCase to kebab-case

		const objectName = `object_${typeToKebabCase}`.toUpperCase(); // convert to uppercase
		return BacnetEnum.ObjectTypes[objectName]; // convert type to bacnet object type enum
	}
}

export { ProfileManager };
