const assert = require("node:assert/strict");
const test = require("node:test");
const { areIndicatorsEnabled, arePingIndicatorsEnabled, isIndicatorEnabled } = require("../../dist/indicators/indicatorConfiguration");

test("enables indicators only for true or 1", () => {
	const originalValue = process.env.ADD_BACNET_INDICATORS;
	try {
		delete process.env.ADD_BACNET_INDICATORS;
		assert.equal(areIndicatorsEnabled(), false);
		process.env.ADD_BACNET_INDICATORS = "false";
		assert.equal(areIndicatorsEnabled(), false);
		process.env.ADD_BACNET_INDICATORS = " TRUE ";
		assert.equal(areIndicatorsEnabled(), true);
		process.env.ADD_BACNET_INDICATORS = "1";
		assert.equal(areIndicatorsEnabled(), true);
	} finally {
		if (typeof originalValue === "undefined") delete process.env.ADD_BACNET_INDICATORS;
		else process.env.ADD_BACNET_INDICATORS = originalValue;
	}
});

test("enables communication and ping indicators independently", () => {
	const originalIndicators = process.env.ADD_BACNET_INDICATORS;
	const originalPingIndicators = process.env.ADD_PING_INDICATORS;
	try {
		process.env.ADD_BACNET_INDICATORS = "true";
		delete process.env.ADD_PING_INDICATORS;
		assert.equal(areIndicatorsEnabled(), true);
		assert.equal(arePingIndicatorsEnabled(), false);

		process.env.ADD_BACNET_INDICATORS = "false";
		process.env.ADD_PING_INDICATORS = " 1 ";
		assert.equal(areIndicatorsEnabled(), false);
		assert.equal(arePingIndicatorsEnabled(), true);
		assert.equal(isIndicatorEnabled("ADD_PING_INDICATORS"), true);
	} finally {
		if (typeof originalIndicators === "undefined") delete process.env.ADD_BACNET_INDICATORS;
		else process.env.ADD_BACNET_INDICATORS = originalIndicators;
		if (typeof originalPingIndicators === "undefined") delete process.env.ADD_PING_INDICATORS;
		else process.env.ADD_PING_INDICATORS = originalPingIndicators;
	}
});
