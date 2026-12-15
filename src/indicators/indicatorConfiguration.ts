// Le README et les tests documentent ADD_INDICATORS, le code et `.env copy` utilisaient ADD_BACNET_INDICATORS :
// avec la variable documentée, les indicateurs ne s'activaient jamais. Les deux noms sont désormais acceptés.
const ENVIRONMENT_ALIASES: Record<string, string[]> = {
	ADD_BACNET_INDICATORS: ["ADD_INDICATORS"],
};

function isTrue(environmentVariable: string): boolean {
	const value = process.env[environmentVariable]?.trim().toLowerCase();
	return value === "1" || value === "true";
}

export function isIndicatorEnabled(environmentVariable: string): boolean {
	return [environmentVariable, ...(ENVIRONMENT_ALIASES[environmentVariable] || [])].some(isTrue);
}

export function areIndicatorsEnabled(): boolean {
	return isIndicatorEnabled("ADD_BACNET_INDICATORS");
}

export function arePingIndicatorsEnabled(): boolean {
	return isIndicatorEnabled("ADD_PING_INDICATORS");
}
