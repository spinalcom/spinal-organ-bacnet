/*
 * Copyright 2021 SpinalCom - www.spinalcom.com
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

import { isServiceOutdated, MIN_SERVICE_VERSION } from "./versions";
import { POINT_STATUS_CAPABILITY, POINT_VALUES_CAPABILITY, PointStatus } from "./pointStatus";
import { formatPriorityArray, PriorityArrayResult, PROP_PRIORITY_ARRAY, PROP_RELINQUISH_DEFAULT } from "./priorityArray";
import bacnet from "bacstack";
import { PropertyNames, ObjectTypesCode } from "./GlobalVariables";
import { IDevice, IObjectId } from "../Interfaces";
import { EventPayload, SpinalCov } from "../modules/SpinalCov";
import { v4 as uuid } from "uuid";
import ipc from "node-ipc";
import * as bacnetService from "spinal-bacnet-service";
import type { BacnetReadOutcome } from "../Interfaces/IDeviceCommunicationIndicators";

const { SERVICE_NAME, COV_EVENT_NAME, MESSAGE_EVENT_NAME, RESPONSE_EVENT_NAME, BACNET_COV_EVENT_NAME, CLIENT_RESET_EVENT } = bacnetService;
// protocole 2 : constantes absentes des anciennes versions du service, d'où les valeurs de repli
const PROGRESS_EVENT_NAME: string = (bacnetService as any).PROGRESS_EVENT_NAME || "bacnet_progress";
const CANCEL_EVENT_NAME: string = (bacnetService as any).CANCEL_EVENT_NAME || "bacnet_cancel";
const HELLO_REQUEST: string = (bacnetService as any).HELLO_REQUEST || "__hello";
const HEALTH_REQUEST: string = (bacnetService as any).HEALTH_REQUEST || "__health";

/** client node-ipc connecté au service BACnet (sous-ensemble utilisé ici) */
type IpcListener = (...args: any[]) => void;
interface IpcClient {
	on(event: string, listener: IpcListener): unknown;
	off?(event: string, listener: IpcListener): unknown;
	emit(event: string, data?: unknown): unknown;
	socket?: { readyState?: string };
}

/** adresse MS/TP (SADR) telle que stockée sur l'automate ; transmise telle quelle au service */
export type BacnetSadr = IDevice["SADR"] | { net?: number; adr?: number[] } | null | undefined;

/** réponse brute du service à une requête */
interface BacnetServiceResponse {
	status?: string;
	error?: string;
	code?: string;
	data?: unknown;
}

export interface BacnetProgress {
	state?: "queued" | "running";
	stage: string;
	done?: number;
	total?: number;
	position?: number;
	message?: string;
}

export interface BacnetRequestOptions {
	/** durée maximale d'exécution côté service (ms) ; par défaut selon la méthode */
	timeoutMs?: number;
	onProgress?: (progress: BacnetProgress) => void;
}

/**
 * Politique par méthode : durée d'exécution maximale et possibilité de renvoyer la requête après une
 * reconnexion (lectures sans effet de bord uniquement ; jamais une écriture ni une découverte).
 */
const METHOD_POLICIES: Record<string, { timeoutMs: number; idempotent: boolean }> = {
	discoverDevices: { timeoutMs: 5 * 60_000, idempotent: false },
	_getDeviceObjectList: { timeoutMs: 15 * 60_000, idempotent: true },
	getItemListByFragment: { timeoutMs: 15 * 60_000, idempotent: true },
	_getObjectDetail: { timeoutMs: 15 * 60_000, idempotent: true },
	_getObjectDetailWithReadPropertyMultiple: { timeoutMs: 2 * 60_000, idempotent: true },
	_getObjectDetailWithReadProperty: { timeoutMs: 2 * 60_000, idempotent: true },
	_getChildrenNewValue: { timeoutMs: 2 * 60_000, idempotent: true },
	_getChildrenNewValueWithMetrics: { timeoutMs: 2 * 60_000, idempotent: true },
	_getPropertyValue: { timeoutMs: 60_000, idempotent: true },
	readProperty: { timeoutMs: 60_000, idempotent: true },
	getPointStatus: { timeoutMs: 2 * 60_000, idempotent: true },
	getDeviceId: { timeoutMs: 60_000, idempotent: true },
	pingDevice: { timeoutMs: 15_000, idempotent: true },
	writeProperty: { timeoutMs: 30_000, idempotent: false },
	[CLIENT_RESET_EVENT]: { timeoutMs: 30_000, idempotent: false },
	[HELLO_REQUEST]: { timeoutMs: 10_000, idempotent: true },
	[HEALTH_REQUEST]: { timeoutMs: 10_000, idempotent: true },
};
const DEFAULT_POLICY = { timeoutMs: 2 * 60_000, idempotent: false };

interface PendingRequest {
	id: string;
	name: string;
	parameters: any[];
	timeoutMs: number;
	idempotent: boolean;
	attempts: number;
	onProgress?: (progress: BacnetProgress) => void;
	resolve: (value: any) => void;
	reject: (error: Error) => void;
	client?: IpcClient;
	detach?: () => void;
	timers: ReturnType<typeof setTimeout>[];
	stallTimer?: ReturnType<typeof setTimeout>;
	/** dernier état annoncé par le service : "queued" ou "running" */
	lastState?: string;
	/** délai global en cours (attente en file, puis exécution une fois la requête démarrée côté service) */
	totalTimer?: ReturnType<typeof setTimeout>;
	/** le service a démarré la requête : le délai global ne compte plus l'attente en file */
	runPhase?: boolean;
	/** lecture interrompue par une coupure, à renvoyer après la reconnexion */
	awaitingReconnect?: boolean;
}

export interface BacnetServiceInfo {
	protocol: number;
	version: string;
	capabilities: string[];
}

class BacnetUtilitiesClass {
	/** service de protocole 1 (sans échéance ni battement de cœur) : délai fixe comme auparavant */
	private static readonly LEGACY_REQUEST_TIMEOUT_MS = 300 * 1000;
	/** sans aucun signe de vie du service (progression ou battement de cœur, ~10 s) pendant ce délai, la requête est abandonnée */
	private static readonly STALL_TIMEOUT_MS = Number(process.env.BACNET_SERVICE_STALL_TIMEOUT_MS) || 60 * 1000;
	/** attente maximale en file côté service (doit rester >= BACNET_SERVICE_QUEUE_TIMEOUT_MS du service) */
	private static readonly QUEUE_TIMEOUT_MS = Number(process.env.BACNET_SERVICE_QUEUE_TIMEOUT_MS) || 5 * 60 * 1000;
	/** attente maximale en file des lectures lourdes côté service (doit rester >= BACNET_SERVICE_BULK_QUEUE_TIMEOUT_MS du service) */
	private static readonly BULK_QUEUE_TIMEOUT_MS = Number(process.env.BACNET_SERVICE_BULK_QUEUE_TIMEOUT_MS) || 60 * 60 * 1000;
	/**
	 * durée maximale d'une requête qui progresse encore (doit rester >= BACNET_SERVICE_MAX_RUN_MS du service) :
	 * le service repousse l'échéance d'une lecture qui avance, l'organ ne doit pas la couper avant lui
	 */
	private static readonly MAX_RUN_MS = Number(process.env.BACNET_SERVICE_MAX_RUN_MS) || 2 * 60 * 60 * 1000;
	/** délai pour renvoyer une lecture après une coupure avec le service */
	private static readonly RECONNECT_GRACE_MS = 30 * 1000;
	private static instance: BacnetUtilitiesClass;
	private _client: bacnet = null;
	private _ipcClient: IpcClient | null = null;
	private _clientId: string = "";
	private _serverServiceName: string = "";
	private _reconnectPromise: Promise<void> | null = null;
	private _reconnectTimer: ReturnType<typeof setTimeout> | null = null;
	/** début de la coupure en cours (0 = connecté) */
	private _disconnectedAt = 0;
	/** avant chaque tentative de reconnexion (mode « auto » : reprendre le service si plus personne ne l'héberge) */
	private _beforeReconnect: ((disconnectedAt: number) => Promise<void>) | null = null;
	private _reconnectedListeners: Array<() => void> = [];
	private readonly _pending = new Map<string, PendingRequest>();
	private _connected = false;
	/** arrêt de l'organ en cours : ne plus se reconnecter (ni reprendre le service) */
	private _closing = false;
	private _serviceInfo: BacnetServiceInfo = { protocol: 1, version: "unknown", capabilities: [] };

	private constructor() {}

	/** Protocole et version du service BACnet connecté (connu après la poignée de main). */
	public getServiceInfo(): BacnetServiceInfo {
		return this._serviceInfo;
	}

	/** État des files du service (protocole 2). */
	public getServiceHealth(): Promise<any> {
		return this._sendDataToBacnetServer(HEALTH_REQUEST, []);
	}

	private clientState = {
		consecutiveFailures: 0,
	};

	public static getInstance(): BacnetUtilitiesClass {
		if (!this.instance) this.instance = new BacnetUtilitiesClass();
		return this.instance;
	}

	public async initAndConnect(clientServiceName: string, serverServiceName: string, port: number) {
		this._clientId = clientServiceName;
		this._serverServiceName = serverServiceName;

		this._ipcClient = await this._connectToServer(port);
		await this._authenticate(this._ipcClient, port);
		this._connected = true;
		this._attachIpcClientHandlers(this._ipcClient, port);
		console.log("[initAndConnect] connected to bacnet service using port", port);
		await this._handshake();
	}

	/**
	 * Preuve mutuelle de la clé partagée (voir serviceAuth du service). Refus : connexion fermée et erreur levée
	 * (l'organ s'arrête au démarrage, ou réessaie toutes les 5 s après une coupure).
	 */
	private async _authenticate(client: IpcClient, port: number): Promise<void> {
		try {
			const authenticated = await bacnetService.authenticateToService(client, { port, clientId: this._clientId });
			if (authenticated) console.log("[service auth] clé partagée vérifiée des deux côtés");
		} catch (error) {
			ipc.disconnect(this._serverServiceName || SERVICE_NAME);
			throw error;
		}
	}

	/**
	 * Poignée de main : détecte la version du protocole du service. Un service ancien (protocole 1)
	 * reste utilisable, mais sans échéance côté service, progression ni annulation.
	 */
	private async _handshake(): Promise<void> {
		try {
			const info = await this._sendDataToBacnetServer(HELLO_REQUEST, []);
			this._serviceInfo = {
				protocol: Number(info?.protocol) || 1,
				version: String(info?.version || "unknown"),
				capabilities: Array.isArray(info?.capabilities) ? info.capabilities : [],
			};
			console.log(`[handshake] BACnet service v${this._serviceInfo.version}, protocol ${this._serviceInfo.protocol} (${this._serviceInfo.capabilities.join(", ")})`);
			if (isServiceOutdated(this._serviceInfo.version)) console.warn(`[handshake] service BACnet v${this._serviceInfo.version} plus ancien que la version attendue par cet organ (v${MIN_SERVICE_VERSION}) : mettez à jour spinal-bacnet-service.`);
		} catch (error) {
			this._serviceInfo = { protocol: 1, version: "unknown", capabilities: [] };
			console.warn(
				"[handshake] BACnet service is outdated (protocol 1): no per-request deadline, progress or cancellation. " +
					"Update and restart spinal-bacnet-service to avoid stuck requests.",
			);
		}
	}

	private get _isProtocol2(): boolean {
		return this._serviceInfo.protocol >= 2;
	}

	/** à l'arrêt de l'organ : la coupure avec le service est voulue */
	public prepareShutdown(): void {
		this._closing = true;
		if (this._reconnectTimer) clearTimeout(this._reconnectTimer);
		this._reconnectTimer = null;
	}

	public setBeforeReconnect(hook: ((disconnectedAt: number) => Promise<void>) | null): void {
		this._beforeReconnect = hook;
	}

	/** après chaque reconnexion au service (qui a pu redémarrer, ou changer d'organ hôte) */
	public onReconnected(listener: () => void): void {
		this._reconnectedListeners.push(listener);
	}

	private _attachIpcClientHandlers(client: IpcClient, port: number): void {
		client.on("disconnect", () => {
			if (this._ipcClient !== client) return;
			this._connected = false;
			if (!this._disconnectedAt) this._disconnectedAt = Date.now();
			this._onServiceDisconnected(client);
			void this._reconnectToServer(port);
		});

		client.on(BACNET_COV_EVENT_NAME, (result: any) => {
			SpinalCov.getInstance().emit(result.eventName, result);
		});
	}

	private _reconnectToServer(port: number): Promise<void> {
		if (this._closing) return Promise.resolve();
		if (this._reconnectPromise) return this._reconnectPromise;

		const before = this._beforeReconnect ? this._beforeReconnect(this._disconnectedAt || Date.now()) : Promise.resolve();
		this._reconnectPromise = before
			.then(() => this._connectToServer(port))
			.then(async (client) => {
				await this._authenticate(client, port); // avant toute requête, y compris celles en attente
				if (this._reconnectTimer) {
					clearTimeout(this._reconnectTimer);
					this._reconnectTimer = null;
				}
				this._connected = true;
				this._attachIpcClientHandlers(client, port);
				console.log("[thenCallback] reconnected to BACnet service using port", port);
				this._disconnectedAt = 0;
				// le service a pu être redémarré (et mis à jour) : on refait la poignée de main puis on renvoie les lectures en attente
				return this._handshake().then(() => {
					this._resendAfterReconnect();
					for (const listener of this._reconnectedListeners) {
						try {
							listener();
						} catch (error) {
							console.error("[reconnect] listener failed", error);
						}
					}
				});
			})
			.catch((error: unknown) => {
				console.error("[catchCallback] Failed to reconnect to BACnet service", error);
				if (!this._reconnectTimer) {
					this._reconnectTimer = setTimeout(() => {
						this._reconnectTimer = null;
						void this._reconnectToServer(port);
					}, 5000);
				}
			})
			.finally(() => {
				this._reconnectPromise = null;
			});

		return this._reconnectPromise;
	}

	private _connectToServer(port: number): Promise<IpcClient> {
		return new Promise((resolve, reject) => {
			const serverServiceName = this._serverServiceName || SERVICE_NAME;
			const clientServiceName = this._clientId;

			ipc.config.id = clientServiceName; // Set the IPC client ID to the organ name or a default value
			ipc.config.retry = 5000; // Retry every 5 seconds if connection to server is lost
			ipc.config.silent = true; // Disable IPC debug logs

			const ipcServerPort = port;
			let settled = false;
			let lastError: Error | null = null;

			const settleReject = (error: unknown) => {
				if (settled) return;
				settled = true;
				clearTimeout(connectionTimeout);
				reject(error instanceof Error ? error : new Error(String(error)));
			};

			const settleResolve = (client: IpcClient) => {
				if (settled) return;
				settled = true;
				clearTimeout(connectionTimeout);
				this._ipcClient = client;
				resolve(client);
			};

			const connectionTimeout = setTimeout(() => {
				const reason = lastError?.message ? ` Last error: ${lastError.message}` : "";
				settleReject(new Error(`Failed to connect to IPC server '${serverServiceName}' on port ${ipcServerPort}: timeout.${reason}`));
			}, 15000);

			ipc.connectToNet(serverServiceName, "127.0.0.1", ipcServerPort, () => {
				if (settled) return;

				const client = ipc.of[serverServiceName] as unknown as IpcClient | undefined;
				if (!client) {
					settleReject(new Error(`IPC client '${serverServiceName}' is unavailable after connection`));
					return;
				}

				const onConnect = () => {
					if (typeof client.off === "function") client.off("error", onError);
					settleResolve(client);
				};

				const onError = (error: Error) => {
					lastError = error;
				};

				client.on("connect", onConnect);
				client.on("error", onError);

				if (client.socket?.readyState === "open") {
					onConnect();
				}
			});
		});
	}

	public createNewBacnetClient(): bacnet {
		const client = new bacnet({ adpuTimeout: 10000 });

		return client;
	}

	public getClient(): Promise<bacnet> {
		return new Promise((resolve) => {
			if (!this._client) this._client = this.createNewBacnetClient();

			return resolve(this._client);
		});
	}

	public sendCovRequest(data: EventPayload) {
		data._clientId = this._clientId;
		data.timestamp = Date.now();

		if (this._ipcClient) this._ipcClient.emit(COV_EVENT_NAME, data);
	}

	////////////////////////////////////////////////////////////////
	////                  GET ALL BACNET OBJECT LIST              //
	////////////////////////////////////////////////////////////////

	public async _getDeviceObjectList(device: IDevice, SENSOR_TYPES: Array<number>, getListUsingFragment: boolean = false, options: BacnetRequestOptions = {}): Promise<IObjectId[]> {
		return this._sendDataToBacnetServer("_getDeviceObjectList", [device, SENSOR_TYPES, getListUsingFragment], options);
	}

	public discoverDevices(networkInfo: any, options: BacnetRequestOptions = {}): Promise<IDevice[]> {
		return this._sendDataToBacnetServer("discoverDevices", [networkInfo], options);
	}

	public async getItemListByFragment(device: IDevice, objectId: IObjectId): Promise<IObjectId[]> {
		return this._sendDataToBacnetServer("getItemListByFragment", [device, objectId]);
	}

	public async resetClient() {
		return this._sendDataToBacnetServer(CLIENT_RESET_EVENT, []);
	}

	public pingDevice(host: string): Promise<{ reachable: boolean; responseTimeMs: number | null }> {
		return this._sendDataToBacnetServer("pingDevice", [host]);
	}

	////////////////////////////////////////////////////////////////
	////                  GET OBJECT DETAIL                       //
	////////////////////////////////////////////////////////////////

	public async _getObjectDetail(device: IDevice, objects: Array<IObjectId>, options: BacnetRequestOptions = {}): Promise<{ [key: string]: string | boolean | number }[]> {
		return this._sendDataToBacnetServer("_getObjectDetail", [device, objects], options);
	}

	public async _getObjectDetailWithReadPropertyMultiple(device: IDevice, objects: IObjectId[]): Promise<any[]> {
		return this._sendDataToBacnetServer("_getObjectDetailWithReadPropertyMultiple", [device, objects]);
	}

	public async _getObjectDetailWithReadProperty(device: IDevice, objectId: IObjectId): Promise<any> {
		return this._sendDataToBacnetServer("_getObjectDetailWithReadProperty", [device, objectId]);
	}

	public async _getChildrenNewValue(device: IDevice, children: Array<IObjectId>): Promise<Array<{ id: string | number; type: string | number; currentValue: any }> | undefined> {
		return this._sendDataToBacnetServer("_getChildrenNewValue", [device, children]);
	}

	public async _getChildrenNewValueWithMetrics(device: IDevice, children: Array<IObjectId>): Promise<BacnetReadOutcome> {
		return this._sendDataToBacnetServer("_getChildrenNewValueWithMetrics", [device, children]);
	}

	//////////////////////////////////////////////////////////////////////
	////                             OTHER UTILITIES                  ////
	//////////////////////////////////////////////////////////////////////

	public async _getPropertyValue(address: string, sadr: BacnetSadr, objectId: IObjectId, propertyId: number | string): Promise<any> {
		return this._sendDataToBacnetServer("_getPropertyValue", [address, sadr, objectId, propertyId]);
	}

	public async getDeviceId(address: string, sadr: BacnetSadr): Promise<number> {
		return this._sendDataToBacnetServer("getDeviceId", [address, sadr]);
	}

	/** Tableau de priorités (87) et valeur de repli (104) d'un objet commandable ; lecture seule. */
	public async readPriorityArray(address: string, sadr: BacnetSadr, objectId: IObjectId): Promise<PriorityArrayResult> {
		const raw = await this._sendDataToBacnetServer("readProperty", [address, sadr, objectId, PROP_PRIORITY_ARRAY]);
		const relinquish = await this._sendDataToBacnetServer("readProperty", [address, sadr, objectId, PROP_RELINQUISH_DEFAULT]).catch(() => undefined);
		return formatPriorityArray(raw, relinquish);
	}

	/** ReadProperty brut (bacstack : { values: [{ type, value }] }) */
	public readPropertyRaw(address: string, sadr: BacnetSadr, objectId: IObjectId, property: number): Promise<any> {
		return this._sendDataToBacnetServer("readProperty", [address, sadr, objectId, property]);
	}

	/** État réel (Status_Flags, Reliability), libellés et valeur (`values`) des objets ; lecture seule. */
	public async getPointStatus(device: IDevice, objects: { type: number; instance: number }[], texts: boolean = false, values: boolean = false): Promise<PointStatus[]> {
		if (!this._serviceInfo.capabilities.includes(POINT_STATUS_CAPABILITY)) throw new Error("service BACnet trop ancien pour lire l'état des points : mettez-le à jour");
		if (values && !this._serviceInfo.capabilities.includes(POINT_VALUES_CAPABILITY)) throw new Error("service BACnet trop ancien pour relire les alarmes : mettez-le à jour");
		return this._sendDataToBacnetServer("getPointStatus", [device, objects, { texts, values }]);
	}

	public sendPilotRequest(request: any): Promise<any> {
		return this._sendDataToBacnetServer("writeProperty", [request]);
	}

	/////////////////////////////////////////////////////////
	//                         UTILS                      //
	////////////////////////////////////////////////////////

	public _getObjValue(value: any): boolean | string | number {
		if (typeof value !== "object") return value;

		let temp_value = Array.isArray(value) ? value[0]?.value : value.value;
		return typeof temp_value === "object" ? "" : temp_value;
	}

	public _getPropertyNameByCode(type: number): string | undefined {
		const property = PropertyNames[type];
		if (property) return property.toLocaleLowerCase().replace("prop_", "");
		return;
	}

	public _getObjectTypeByCode(typeCode: number | string): string | undefined {
		const property = ObjectTypesCode[typeCode];
		if (property) return property.toLocaleLowerCase().replace("object_", "");
		return;
	}

	////////////////////////////////////////////////////////////////
	////             COMMUNICATION AVEC LE SERVICE (IPC)          //
	////////////////////////////////////////////////////////////////

	/**
	 * Envoie une requête au service BACnet et attend sa réponse.
	 *
	 * Protocole 2 : l'échéance d'exécution est transmise au service (qui abandonne la requête au-delà),
	 * le service renvoie progression et battements de cœur ; sans signe de vie pendant STALL_TIMEOUT_MS
	 * la requête est annulée des deux côtés. Une coupure avec le service fait échouer immédiatement
	 * les requêtes en cours, sauf les lectures, renvoyées une fois après la reconnexion.
	 * Protocole 1 (ancien service) : délai fixe de 5 min, comme auparavant.
	 */
	private _sendDataToBacnetServer(functionName: string, parameters: any[] = [], options: BacnetRequestOptions = {}): Promise<any> {
		const policy = METHOD_POLICIES[functionName] || DEFAULT_POLICY;

		return new Promise((resolve, reject) => {
			const request: PendingRequest = {
				id: uuid(),
				name: functionName,
				parameters,
				timeoutMs: options.timeoutMs || policy.timeoutMs,
				idempotent: policy.idempotent,
				attempts: 0,
				onProgress: options.onProgress,
				resolve,
				reject,
				timers: [],
			};
			this._pending.set(request.id, request);
			this._dispatch(request);
		});
	}

	private _dispatch(request: PendingRequest): void {
		const client = this._ipcClient;
		if (!client) {
			this._settle(request, new Error("BACnet IPC client is not connected"));
			return;
		}

		if (!this._connected) {
			// service en cours de reconnexion : une lecture attend (puis part à la reconnexion), le reste échoue tout de suite
			if (request.idempotent && request.attempts < 2) this._parkUntilReconnect(request);
			else this._settle(request, Object.assign(new Error(`[${request.name}] BACnet service disconnected`), { code: "disconnected" }));
			return;
		}

		request.attempts++;
		request.lastState = undefined;
		request.runPhase = false;
		request.client = client;
		this._clearTimers(request);

		const responseEvent = `${RESPONSE_EVENT_NAME}_${request.id}`;
		const progressEvent = `${PROGRESS_EVENT_NAME}_${request.id}`;

		const onResponse = (response: BacnetServiceResponse) => {
			if (response?.status === "error") {
				const error = new Error(response.error);
				if (response.code) Object.assign(error, { code: response.code });
				return this._settle(request, error);
			}
			this._settle(request, undefined, response?.data);
		};

		const onProgress = (progress: BacnetProgress) => {
			this._armStallTimer(request);
			request.lastState = progress?.state;
			if (progress?.state === "running" && !request.runPhase && this._isProtocol2) {
				// démarrée côté service : le délai global repart pour la seule exécution
				request.runPhase = true;
				this._armTotalTimer(request, Math.max(request.timeoutMs, BacnetUtilitiesClass.MAX_RUN_MS) + 15_000);
			}
			if (!request.onProgress || !progress) return;
			try {
				request.onProgress(progress);
			} catch (error) {
				/* le rappel de progression ne doit pas casser la requête */
			}
		};

		client.on(responseEvent, onResponse);
		client.on(progressEvent, onProgress);
		request.detach = () => {
			client.off(responseEvent, onResponse);
			client.off(progressEvent, onProgress);
		};

		// délai global, filet de sécurité : le service répond lui-même à l'échéance (glissante tant que la requête
		// progresse). Protocole 2 : d'abord l'attente en file (la plus longue, celle des lectures lourdes), puis,
		// dès que le service annonce le démarrage, la durée maximale d'exécution ; ancien service : délai fixe historique.
		const total = this._isProtocol2
			? Math.max(BacnetUtilitiesClass.QUEUE_TIMEOUT_MS, BacnetUtilitiesClass.BULK_QUEUE_TIMEOUT_MS) + 15_000
			: Math.max(request.timeoutMs + 30_000, BacnetUtilitiesClass.LEGACY_REQUEST_TIMEOUT_MS);
		this._armTotalTimer(request, total);
		this._armStallTimer(request);

		try {
			client.emit(MESSAGE_EVENT_NAME, {
				name: request.name,
				id: request.id,
				parameters: request.parameters,
				_clientId: this._clientId,
				timestamp: Date.now(),
				timeoutMs: request.timeoutMs,
			});
		} catch (error) {
			this._settle(request, error instanceof Error ? error : new Error(String(error)));
		}
	}

	private _armTotalTimer(request: PendingRequest, total: number): void {
		if (request.totalTimer) clearTimeout(request.totalTimer);
		const timer = setTimeout(() => {
			this._cancelOnService(request);
			const phase = request.runPhase ? "running" : "waiting in the service queue";
			this._settle(request, Object.assign(new Error(`[${request.name}] BACnet service response timed out after ${total}ms (${phase})`), { code: "timeout" }));
		}, total);
		request.totalTimer = timer;
		request.timers.push(timer);
	}

	/** Surveillance d'activité : réarmée à chaque progression / battement de cœur (protocole 2 uniquement). */
	private _armStallTimer(request: PendingRequest): void {
		if (!this._isProtocol2 || request.name === HELLO_REQUEST) return;
		if (request.stallTimer) clearTimeout(request.stallTimer);
		const timer = setTimeout(() => {
			// en file côté service : un service récent envoie des signaux pendant l'attente, un ancien non ;
			// l'attente est de toute façon bornée par le service (BACNET_SERVICE_QUEUE_TIMEOUT_MS) et le délai global
			if (request.lastState === "queued") return this._armStallTimer(request);
			this._cancelOnService(request);
			this._settle(request, Object.assign(new Error(`[${request.name}] no sign of life from the BACnet service for ${BacnetUtilitiesClass.STALL_TIMEOUT_MS}ms`), { code: "stalled" }));
		}, BacnetUtilitiesClass.STALL_TIMEOUT_MS);
		request.stallTimer = timer;
		request.timers.push(timer);
	}

	private _cancelOnService(request: PendingRequest): void {
		if (!this._isProtocol2) return;
		try {
			request.client?.emit(CANCEL_EVENT_NAME, { id: request.id });
		} catch (error) {
			/* service injoignable : il annulera la requête à la déconnexion */
		}
	}

	private _clearTimers(request: PendingRequest): void {
		request.timers.forEach((timer) => clearTimeout(timer));
		request.timers = [];
		request.stallTimer = undefined;
		request.totalTimer = undefined;
		request.detach?.();
		request.detach = undefined;
	}

	private _settle(request: PendingRequest, error?: Error, data?: any): void {
		if (!this._pending.has(request.id)) return;
		this._pending.delete(request.id);
		this._clearTimers(request);
		if (error) request.reject(error);
		else request.resolve(data);
	}

	/** Coupure : échec immédiat (au lieu d'attendre 5 min), sauf les lectures gardées pour être renvoyées. */
	private _onServiceDisconnected(client: IpcClient): void {
		for (const request of Array.from(this._pending.values())) {
			if (request.client !== client) continue;
			this._clearTimers(request);

			if (request.idempotent && request.attempts < 2) {
				this._parkUntilReconnect(request);
				continue;
			}
			this._settle(request, Object.assign(new Error(`[${request.name}] BACnet service disconnected`), { code: "disconnected" }));
		}
	}

	private _parkUntilReconnect(request: PendingRequest): void {
		this._clearTimers(request);
		request.awaitingReconnect = true;
		request.timers.push(
			setTimeout(() => this._settle(request, Object.assign(new Error(`[${request.name}] BACnet service disconnected`), { code: "disconnected" })), BacnetUtilitiesClass.RECONNECT_GRACE_MS),
		);
	}

	private _resendAfterReconnect(): void {
		for (const request of Array.from(this._pending.values())) {
			if (!request.awaitingReconnect) continue;
			request.awaitingReconnect = false;
			console.log(`[reconnect] resending "${request.name}" after BACnet service reconnection`);
			this._dispatch(request);
		}
	}
}

const BacnetUtilities = BacnetUtilitiesClass.getInstance();
export default BacnetUtilities;
export { BacnetUtilities };
