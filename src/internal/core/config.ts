import { BrickkenEnvironment, ResolvedConfig } from './types';

export const SANDBOX_BASE_URL = 'https://api.sandbox.brickken.com';
export const PRODUCTION_BASE_URL = 'https://api.brickken.com';
export const FORGE_BASE_URL = process.env.BRICKKEN_FORGE_BASE_URL || '';

export function getBaseUrlForEnvironment(env: BrickkenEnvironment): string {
	switch (env) {
		case 'forge': {
			const forgeBaseUrl = process.env.BRICKKEN_FORGE_BASE_URL || FORGE_BASE_URL;
			if (!forgeBaseUrl) {
				throw new Error(
					'BRICKKEN_FORGE_BASE_URL must be set (or pass --base-url) when using --env forge.'
				);
			}
			return forgeBaseUrl;
		}
		case 'production':
			return PRODUCTION_BASE_URL;
		default:
			return SANDBOX_BASE_URL;
	}
}

const LEGACY_BARE_HEX_CHAIN_IDS: Record<string, string> = {
	'38': '56',
	'89': '137',
	'2105': '8453',
	'13882': '80002',
	'14a34': '84532',
	'a86a': '43114',
	'aa36a7': '11155111'
};

export function normalizeChainId(chainId?: string | number): string | undefined {
	if (chainId === undefined || chainId === null || chainId === '') {
		return undefined;
	}

	const raw = String(chainId).trim().toLowerCase();
	if (!raw) {
		return undefined;
	}

	if (raw.startsWith('0x')) {
		if (!/^0x[0-9a-f]+$/i.test(raw)) {
			throw new Error(`Invalid chain value "${chainId}"`);
		}
		return BigInt(raw).toString(10);
	}

	if (LEGACY_BARE_HEX_CHAIN_IDS[raw]) {
		return LEGACY_BARE_HEX_CHAIN_IDS[raw];
	}

	if (/^[0-9a-f]+$/i.test(raw) && /[a-f]/i.test(raw)) {
		return BigInt(`0x${raw}`).toString(10);
	}

	if (/^[0-9]+$/.test(raw)) {
		return BigInt(raw).toString(10);
	}

	throw new Error(`Invalid chain value "${chainId}"`);
}

export function resolveConfigFromEnv(): ResolvedConfig {
	const env = (process.env.BRICKKEN_ENV || 'sandbox') as BrickkenEnvironment;
	const baseUrl =
		process.env.BRICKKEN_BASE_URL ||
		process.env.BKN_BASE_URL ||
		getBaseUrlForEnvironment(env);

	return {
		env,
		baseUrl,
		privateKey: process.env.BRICKKEN_PRIVATE_KEY || process.env.BKN_PRIVATE_KEY,
		rpcUrl: process.env.BRICKKEN_RPC_URL || process.env.BKN_RPC_URL
	};
}
