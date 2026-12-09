"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const bacstack_1 = __importDefault(require("bacstack"));
// Create BACnet client
const client = new bacstack_1.default({
    port: 47808, // Your local port (can be any unused UDP port)
});
// Target device information
const targetIp = "10.10.126.13";
// Read the 'objectName' property of the Device object
client.readProperty(targetIp, null, { type: 2, instance: 1208 }, 85, (err, value) => {
    if (err) {
        console.error("[readPropertyCallback] Error reading property:", err.message);
        return;
    }
    console.log("[readPropertyCallback] ", JSON.stringify(value, null, 2));
    const result = value?.values?.[0]?.value;
});
//# sourceMappingURL=test.js.map