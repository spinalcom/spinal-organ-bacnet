export function isIndicatorEnabled(environmentVariable: string): boolean {
	const value = process.env[environmentVariable]?.trim().toLowerCase();
	return value === "1" || value === "true";
}

export function areIndicatorsEnabled(): boolean {
	return isIndicatorEnabled("ADD_BACNET_INDICATORS");
}

export function arePingIndicatorsEnabled(): boolean {
	return isIndicatorEnabled("ADD_PING_INDICATORS");
}
