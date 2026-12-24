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

import bacnet from "bacstack";
import { PropertyNames, ObjectTypesCode } from "./GlobalVariables";
import { IDevice, IObjectId } from "../Interfaces";
import { EventPayload, SpinalCov } from "../modules/SpinalCov";
import { v4 as uuid } from "uuid";
import ipc from "node-ipc";
import { SERVICE_NAME, COV_EVENT_NAME, MESSAGE_EVENT_NAME, RESPONSE_EVENT_NAME, BACNET_COV_EVENT_NAME, CLIENT_RESET_EVENT } from "spinal-bacnet-service";
import { isReadOnly, READ_ONLY_MESSAGE } from "./readOnly";
import type { BacnetReadOutcome } from "../Interfaces/IDeviceCommunicationIndicators";

class BacnetUtilitiesClass {
	private static readonly REQUEST_TIMEOUT_MS = 300 * 1000;
	private static instance: BacnetUtilitiesClass;
	private _client: bacnet = null;
	private _ipcClient: any = null;
	private _clientId: string = "";
	private _serverServiceName: string = "";
	private _reconnectPromise: Promise<void> | null = null;
	private _reconnectTimer: ReturnType<typeof setTimeout> | null = null;

	private constructor() {}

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
		this._attachIpcClientHandlers(this._ipcClient, port);
		console.log("[initAndConnect] connected to bacnet service using port", port);
	}

	private _attachIpcClientHandlers(client: any, port: number): void {
		client.on("disconnect", () => {
			if (this._ipcClient !== client) return;
			void this._reconnectToServer(port);
		});

		client.on(BACNET_COV_EVENT_NAME, (result: any) => {
			SpinalCov.getInstance().emit(result.eventName, result);
		});
	}

	private _reconnectToServer(port: number): Promise<void> {
		if (this._reconnectPromise) return this._reconnectPromise;

		this._reconnectPromise = this._connectToServer(port)
			.then((client) => {
				if (this._reconnectTimer) {
					clearTimeout(this._reconnectTimer);
					this._reconnectTimer = null;
				}
				this._attachIpcClientHandlers(client, port);
				console.log("[thenCallback] reconnected to BACnet service using port", port);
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

	private _connectToServer(port: number) {
		return new Promise((resolve, reject) => {
			const serverServiceName = this._serverServiceName || SERVICE_NAME;
			const clientServiceName = this._clientId;

			ipc.config.id = clientServiceName; // Set the IPC client ID to the organ name or a default value
			ipc.config.retry = 5000; // Retry every 5 seconds if connection to server is lost
			ipc.config.silent = true; // Disable IPC debug logs

			const ipcServerPort = port;
			let settled = false;
			let lastError: any = null;

			const settleReject = (error: unknown) => {
				if (settled) return;
				settled = true;
				clearTimeout(connectionTimeout);
				reject(error instanceof Error ? error : new Error(String(error)));
			};

			const settleResolve = (client: any) => {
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

				const client = ipc.of[serverServiceName] as any;
				if (!client) {
					settleReject(new Error(`IPC client '${serverServiceName}' is unavailable after connection`));
					return;
				}

				const onConnect = () => {
					if (typeof client.off === "function") client.off("error", onError);
					settleResolve(client);
				};

				const onError = (error: any) => {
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

	public async _getDeviceObjectList(device: IDevice, SENSOR_TYPES: Array<number>, getListUsingFragment: boolean = false): Promise<IObjectId[]> {
		return this._sendDataToBacnetServer("_getDeviceObjectList", [device, SENSOR_TYPES, getListUsingFragment]);
	}

	public discoverDevices(networkInfo: any): Promise<IDevice[]> {
		return this._sendDataToBacnetServer("discoverDevices", [networkInfo]);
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

	public async _getObjectDetail(device: IDevice, objects: Array<IObjectId>): Promise<{ [key: string]: string | boolean | number }[]> {
		return this._sendDataToBacnetServer("_getObjectDetail", [device, objects]);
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

	public async _getPropertyValue(address: string, sadr: any, objectId: IObjectId, propertyId: number | string): Promise<any> {
		return this._sendDataToBacnetServer("_getPropertyValue", [address, sadr, objectId, propertyId]);
	}

	public async getDeviceId(address: string, sadr: any): Promise<number> {
		return this._sendDataToBacnetServer("getDeviceId", [address, sadr]);
	}

	public sendPilotRequest(request: any): Promise<any> {
		// the only call that writes to a device
		if (isReadOnly()) return Promise.reject(new Error(READ_ONLY_MESSAGE));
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

	private _sendDataToBacnetServer(functionName: string, parameters: any[] = []): Promise<any> {
		return new Promise((resolve, reject) => {
			const client = this._ipcClient;

			if (!client) {
				reject(new Error("BACnet IPC client is not connected"));
				return;
			}

			const params = {
				name: functionName,
				id: uuid(),
				parameters: parameters,
				_clientId: this._clientId,
				timestamp: Date.now(),
			};

			const responseEvent = `${RESPONSE_EVENT_NAME}_${params.id}`;
			let timeout: ReturnType<typeof setTimeout>;
			const cleanup = () => {
				clearTimeout(timeout);
				client.off(responseEvent, onResponse);
			};
			const onResponse = (response: any) => {
				cleanup();
				if (response.status === "error") {
					return reject(new Error(response.error));
				}

				resolve(response.data);
			};
			timeout = setTimeout(() => {
				client.off(responseEvent, onResponse);
				reject(new Error(`[${functionName}] BACnet service response timed out after ${BacnetUtilitiesClass.REQUEST_TIMEOUT_MS}ms`));
			}, BacnetUtilitiesClass.REQUEST_TIMEOUT_MS);
			client.once(responseEvent, onResponse);

			try {
				client.emit(MESSAGE_EVENT_NAME, params);
			} catch (error) {
				cleanup();
				reject(error);
			}
		});
	}
}

const BacnetUtilities = BacnetUtilitiesClass.getInstance();
export default BacnetUtilities;
export { BacnetUtilities };
