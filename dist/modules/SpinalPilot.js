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
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.spinalPilot = void 0;
const spinal_connector_service_1 = require("spinal-connector-service");
const BacnetUtilities_1 = __importDefault(require("../utilities/BacnetUtilities"));
class SpinalPilot {
    queue = new spinal_connector_service_1.SpinalQueue();
    isProcessing = false;
    static instance;
    constructor() { }
    static getInstance() {
        if (!this.instance) {
            this.instance = new SpinalPilot();
            this.instance.init();
        }
        return this.instance;
    }
    init() {
        this.queue.on("start", () => {
            console.log("[onCallback] start pilot...");
            this.pilot();
        });
    }
    async addToPilotList(spinalPilotModel) {
        this.queue.addToQueue(spinalPilotModel);
    }
    async pilot() {
        if (this.isProcessing)
            return;
        this.isProcessing = true;
        try {
            while (!this.queue.isEmpty()) {
                const pilot = this.queue.dequeue();
                if (!pilot) {
                    continue;
                }
                await this._handlePilot(pilot);
            }
        }
        finally {
            this.isProcessing = false;
        }
    }
    async _handlePilot(pilot) {
        const actualState = pilot.state.get();
        // if the pilot is already treated, we remove it from the graph and exit
        if (actualState === spinal_connector_service_1.PILOT_STATES.error || actualState === spinal_connector_service_1.PILOT_STATES.success) {
            console.log("[_handlePilot] pilot already treated with state:", actualState);
            await pilot.removeFromGraph();
            return;
        }
        try {
            pilot.changeState(spinal_connector_service_1.PILOT_STATES.processing);
            const requests = pilot.requests.get();
            if (!Array.isArray(requests) || requests.length === 0) {
                throw new Error("Pilot request list is empty");
            }
            for (const request of requests) {
                await BacnetUtilities_1.default.sendPilotRequest(request);
            }
            console.log("[_handlePilot] pilot success");
            pilot.changeState(spinal_connector_service_1.PILOT_STATES.success);
        }
        catch (error) {
            console.error(`[_handlePilot] pilot failed due to: "${error.message}"`);
            pilot.changeState(spinal_connector_service_1.PILOT_STATES.error);
        }
        finally {
            await pilot.removeFromGraph();
        }
    }
}
const spinalPilot = SpinalPilot.getInstance();
exports.spinalPilot = spinalPilot;
exports.default = spinalPilot;
//# sourceMappingURL=SpinalPilot.js.map