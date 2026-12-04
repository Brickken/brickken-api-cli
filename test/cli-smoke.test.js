const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs/promises');
const { spawn } = require('node:child_process');
const { Wallet } = require('ethers');

const CLI_PATH = path.resolve(__dirname, '..', 'dist', 'index.js');
const core = require(path.resolve(__dirname, '..', 'dist', 'internal', 'core'));
const TEST_WALLET = Wallet.createRandom();
const TEST_PRIVATE_KEY = TEST_WALLET.privateKey;
const ALT_WALLET = Wallet.createRandom();
const ALT_PRIVATE_KEY = ALT_WALLET.privateKey;
const ERC20_TRANSFER_TOPIC = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const ZERO_ADDRESS_TOPIC = '0x0000000000000000000000000000000000000000000000000000000000000000';

test('Forge resolves from BRICKKEN_FORGE_BASE_URL and errors clearly when unset', () => {
	const previous = process.env.BRICKKEN_FORGE_BASE_URL;
	try {
		delete process.env.BRICKKEN_FORGE_BASE_URL;
		assert.throws(
			() => core.getBaseUrlForEnvironment('forge'),
			/BRICKKEN_FORGE_BASE_URL/
		);

		process.env.BRICKKEN_FORGE_BASE_URL = 'https://forge.example.com/api';
		assert.equal(core.getBaseUrlForEnvironment('forge'), 'https://forge.example.com/api');
	} finally {
		if (previous === undefined) {
			delete process.env.BRICKKEN_FORGE_BASE_URL;
		} else {
			process.env.BRICKKEN_FORGE_BASE_URL = previous;
		}
	}
});

function buildTransaction({ nonce, from = TEST_WALLET.address }) {
	return {
		from,
		to: '0x000000000000000000000000000000000000dead',
		value: '0x00',
		nonce,
		chainId: 11155111,
		data: '0x1234',
		type: 2,
		maxPriorityFeePerGas: '0x3b9aca00',
		maxFeePerGas: '0x77359400',
		gasLimit: '0x5208'
	};
}

async function createTempWorkspace() {
	return fs.mkdtemp(path.join(os.tmpdir(), 'brickken-cli-test-'));
}

async function writeJsonFile(workspace, fileName, content) {
	const filePath = path.join(workspace, fileName);
	await fs.writeFile(filePath, JSON.stringify(content, null, 2));
	return filePath;
}

async function writeEnvFile(workspace, content = '') {
	const filePath = path.join(workspace, '.env.test');
	await fs.writeFile(filePath, content);
	return filePath;
}

async function fileExists(filePath) {
	try {
		await fs.access(filePath);
		return true;
	} catch {
		return false;
	}
}

function runCli(args, { cwd, env }) {
	return new Promise((resolve, reject) => {
		const child = spawn(process.execPath, [CLI_PATH, '--json', ...args], {
			cwd,
			env: {
				...process.env,
				BRICKKEN_API_KEY: '',
				BKN_API_KEY: '',
				BRICKKEN_PRIVATE_KEY: '',
				BKN_PRIVATE_KEY: '',
				BRICKKEN_RPC_URL: '',
				BKN_RPC_URL: '',
				...env
			},
			stdio: ['ignore', 'pipe', 'pipe']
		});

		let stdout = '';
		let stderr = '';

		child.stdout.on('data', (chunk) => {
			stdout += chunk.toString('utf8');
		});

		child.stderr.on('data', (chunk) => {
			stderr += chunk.toString('utf8');
		});

		child.on('error', reject);
		child.on('close', (status, signal) => {
			resolve({
				status,
				signal,
				stdout,
				stderr
			});
		});
	});
}

async function startMockServer({
	preparedResponse,
	preparedStatus = 200,
	sendResponse,
	sendStatus = 200,
	statusResponse
}) {
	const requests = [];

	const server = http.createServer((req, res) => {
		const chunks = [];

		req.on('data', (chunk) => chunks.push(chunk));
		req.on('end', () => {
			const rawBody = Buffer.concat(chunks).toString('utf8');
			const parsedBody = rawBody ? JSON.parse(rawBody) : undefined;
			const url = new URL(req.url, 'http://127.0.0.1');

			requests.push({
				method: req.method,
				url: req.url,
				pathname: url.pathname,
				query: Object.fromEntries(url.searchParams.entries()),
				headers: req.headers,
				body: parsedBody
			});

			if (req.method === 'POST' && url.pathname === '/prepare-transactions') {
				res.writeHead(preparedStatus, { 'Content-Type': 'application/json' });
				res.end(JSON.stringify(preparedResponse));
				return;
			}

			if (req.method === 'POST' && url.pathname === '/send-transactions') {
				res.writeHead(sendStatus, { 'Content-Type': 'application/json' });
				res.end(JSON.stringify(sendResponse));
				return;
			}

			if (req.method === 'GET' && url.pathname === '/get-transaction-status' && statusResponse !== undefined) {
				res.writeHead(200, { 'Content-Type': 'application/json' });
				res.end(JSON.stringify(statusResponse));
				return;
			}

			res.writeHead(404, { 'Content-Type': 'application/json' });
			res.end(JSON.stringify({ error: 'not found' }));
		});
	});

	await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
	const address = server.address();

	return {
		requests,
		baseUrl: `http://127.0.0.1:${address.port}`,
		async close() {
			await new Promise((resolve, reject) => {
				server.close((error) => (error ? reject(error) : resolve()));
			});
		}
	};
}

async function startRpcMockServer(receiptsByHash, broadcastHash) {
	const requests = [];

	const server = http.createServer((req, res) => {
		const chunks = [];

		req.on('data', (chunk) => chunks.push(chunk));
		req.on('end', () => {
			const rawBody = Buffer.concat(chunks).toString('utf8');
			const parsedBody = rawBody ? JSON.parse(rawBody) : undefined;
			requests.push(parsedBody);

			if (req.method === 'POST' && parsedBody?.method === 'eth_getTransactionReceipt') {
				const txHash = parsedBody.params?.[0];
				res.writeHead(200, { 'Content-Type': 'application/json' });
				res.end(
					JSON.stringify({
						jsonrpc: '2.0',
						id: parsedBody.id,
						result: receiptsByHash[txHash] || null
					})
				);
				return;
			}

			if (req.method === 'POST' && parsedBody?.method === 'eth_sendRawTransaction' && broadcastHash) {
				res.writeHead(200, { 'Content-Type': 'application/json' });
				res.end(
					JSON.stringify({
						jsonrpc: '2.0',
						id: parsedBody.id,
						result: broadcastHash
					})
				);
				return;
			}

			res.writeHead(404, { 'Content-Type': 'application/json' });
			res.end(JSON.stringify({ error: 'not found' }));
		});
	});

	await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
	const address = server.address();

	return {
		requests,
		baseUrl: `http://127.0.0.1:${address.port}`,
		async close() {
			await new Promise((resolve, reject) => {
				server.close((error) => (error ? reject(error) : resolve()));
			});
		}
	};
}

test('mapAgentTransferOwnershipInput produces an agentTransferOwnership prepare body', () => {
	const body = core.mapAgentTransferOwnershipInput({
		chain: '11155111',
		signerAddress: TEST_WALLET.address,
		agentUuid: 'agent-uuid-99',
		newOwner: ALT_WALLET.address,
		gasLimit: '500000'
	});

	assert.equal(body.method, 'agentTransferOwnership');
	assert.equal(body.agentUuid, 'agent-uuid-99');
	assert.equal(body.newOwner, ALT_WALLET.address);
	assert.equal(body.chainId, '11155111');
	assert.equal(body.signerAddress, TEST_WALLET.address);
	assert.equal(body.gasLimit, '500000');
	// It must not invent fields that belong to set-wallet.
	assert.equal(body.newWallet, undefined);
	assert.equal(body.deadline, undefined);
	assert.equal(body.signature, undefined);
	// executionMode is only present when provided.
	assert.equal('executionMode' in body, false);
});

test('mapAgentTransferOwnershipInput threads executionMode when provided', () => {
	const body = core.mapAgentTransferOwnershipInput({
		chain: '84532',
		agentUuid: 'agent-uuid-100',
		newOwner: ALT_WALLET.address,
		executionMode: 'brickken-relayed'
	});

	assert.equal(body.method, 'agentTransferOwnership');
	assert.equal(body.executionMode, 'brickken-relayed');
	assert.equal(body.chainId, '84532');
});

test('normalizeChainId emits canonical decimal chain IDs from decimal, 0x-hex, and legacy bare hex', () => {
	assert.equal(core.normalizeChainId('11155111'), '11155111');
	assert.equal(core.normalizeChainId('0xaa36a7'), '11155111');
	assert.equal(core.normalizeChainId('aa36a7'), '11155111');
	assert.equal(core.normalizeChainId('84532'), '84532');
	assert.equal(core.normalizeChainId('0x14a34'), '84532');
	assert.equal(core.normalizeChainId('14a34'), '84532');
	assert.equal(core.normalizeChainId('8453'), '8453');
	assert.equal(core.normalizeChainId('0x2105'), '8453');
	assert.equal(core.normalizeChainId('2105'), '8453');
	assert.equal(core.normalizeChainId('137'), '137');
	assert.equal(core.normalizeChainId('0x89'), '137');
	assert.equal(core.normalizeChainId('89'), '137');
	assert.equal(core.normalizeChainId('80002'), '80002');
	assert.equal(core.normalizeChainId('0x13882'), '80002');
	assert.equal(core.normalizeChainId('13882'), '80002');
	assert.equal(core.normalizeChainId('56'), '56');
	assert.equal(core.normalizeChainId('0x38'), '56');
	assert.equal(core.normalizeChainId('38'), '56');
	assert.equal(core.normalizeChainId('1'), '1');
	assert.equal(core.normalizeChainId('0x1'), '1');
	assert.equal(core.normalizeChainId('43114'), '43114');
	assert.equal(core.normalizeChainId('0xa86a'), '43114');
	assert.equal(core.normalizeChainId('a86a'), '43114');
});

test('resolveReceiptRpcUrl resolves default Sepolia RPC for both decimal 11155111 and legacy aa36a7', () => {
	assert.match(core.resolveReceiptRpcUrl({}, '11155111'), /^https:\/\//);
	assert.match(core.resolveReceiptRpcUrl({}, 'aa36a7'), /^https:\/\//);
	assert.match(core.resolveReceiptRpcUrl({}, '0xaa36a7'), /^https:\/\//);
	assert.equal(core.resolveReceiptRpcUrl({}, '84532'), undefined);
});

test('tx prepare --execution-mode brickken-relayed --execute sends a relayed send body', async () => {
	const workspace = await createTempWorkspace();
	const envFile = await writeEnvFile(workspace);
	const inputFile = await writeJsonFile(workspace, 'relayed.json', {
		agentUuid: 'agent-uuid-relayed',
		newOwner: ALT_WALLET.address
	});
	const preparedTransaction = {
		to: '0x000000000000000000000000000000000000dead',
		data: '0xfeedface',
		value: '0x0',
		from: TEST_WALLET.address,
		nonce: 7,
		chainId: 84532,
		type: 2,
		gasLimit: '0x5208'
	};
	const server = await startMockServer({
		preparedResponse: {
			txId: '0xrelayed-tx',
			transactions: preparedTransaction
		},
		sendResponse: {
			success: true,
			totalTransactions: 1,
			successfulTransactions: 1,
			failedTransactions: 0
		}
	});

	try {
		const result = await runCli(
			[
				'tx',
				'prepare',
				'--method',
				'agentTransferOwnership',
				'--chain',
				'84532',
				'--execution-mode',
				'brickken-relayed',
				'--file',
				inputFile,
				'--env-file',
				envFile,
				'--base-url',
				server.baseUrl,
				'--execute'
			],
			{
				cwd: workspace,
				env: { BRICKKEN_PRIVATE_KEY: TEST_PRIVATE_KEY }
			}
		);

		assert.equal(result.status, 0, result.stderr);
		assert.deepEqual(
			server.requests.map((entry) => entry.url),
			['/prepare-transactions', '/send-transactions']
		);

		// Relayed prepare body: includes executionMode, omits no required field, scalar method.
		const prepareBody = server.requests[0].body;
		assert.equal(prepareBody.method, 'agentTransferOwnership');
		assert.equal(prepareBody.executionMode, 'brickken-relayed');
		assert.equal(prepareBody.chainId, '84532');
		assert.equal(prepareBody.newOwner, ALT_WALLET.address);
		assert.equal(prepareBody.agentUuid, 'agent-uuid-relayed');

		// Relayed send body: scalar txId, single transaction, value forced to 0x0,
		// to/data copied verbatim from the prepared transaction, and NO signedTransactions.
		const sendBody = server.requests[1].body;
		assert.equal(sendBody.txId, '0xrelayed-tx');
		assert.equal(Array.isArray(sendBody.txId), false);
		assert.equal(Array.isArray(sendBody.transactions), true);
		assert.equal(sendBody.transactions.length, 1);
		assert.equal(sendBody.transactions[0].to, preparedTransaction.to);
		assert.equal(sendBody.transactions[0].data, preparedTransaction.data);
		assert.equal(sendBody.transactions[0].value, '0x0');
		assert.equal(sendBody.signedTransactions, undefined);

		const output = JSON.parse(result.stdout);
		assert.equal(output.prepared.txId, '0xrelayed-tx');
		assert.equal(output.sent.success, true);
		// Relayed mode does not sign blockchain transactions locally.
		assert.equal(output.signedTransactions, undefined);
		assert.equal(output.signerAddress, undefined);
	} finally {
		await server.close();
		await fs.rm(workspace, { recursive: true, force: true });
	}
});

test('top-level create-token prepares agentCreateToken with the configured API key', async () => {
	const workspace = await createTempWorkspace();
	const envFile = await writeEnvFile(workspace, 'BRICKKEN_API_KEY=from-env-file\nBKN_API_KEY=also-ignored\n');
	const server = await startMockServer({
		preparedResponse: {
			txId: '0xcreate-token',
			transactions: buildTransaction({ nonce: 10 })
		},
		sendResponse: { success: true }
	});

	try {
		const result = await runCli(
			[
				'create-token',
				'--chain',
				'11155111',
				'--owner-email',
				'owner@example.com',
				'--signer-address',
				TEST_WALLET.address,
				'--name',
				'Research Agent Token',
				'--symbol',
				'RAGT',
				'--agent-wallet',
				TEST_WALLET.address,
				'--premint',
				'1000',
				'--env-file',
				envFile,
				'--base-url',
				server.baseUrl
			],
			{
				cwd: workspace,
				env: {
					BRICKKEN_API_KEY: 'from-process-env',
					BKN_API_KEY: 'also-from-process-env'
				}
			}
		);

		assert.equal(result.status, 0, result.stderr);
		assert.equal(server.requests.length, 1);
		assert.equal(server.requests[0].url, '/prepare-transactions');
		assert.equal(server.requests[0].headers['x-api-key'], 'from-process-env');
		assert.equal(server.requests[0].body.method, 'agentCreateToken');
		assert.equal(server.requests[0].body.chainId, '11155111');
		assert.equal(server.requests[0].body.ownerEmail, 'owner@example.com');
		assert.equal(server.requests[0].body.symbol, 'RAGT');
	} finally {
		await server.close();
		await fs.rm(workspace, { recursive: true, force: true });
	}
});

test('tx prepares and sends a legacy Dapp method with the configured API key', async () => {
	const workspace = await createTempWorkspace();
	const envFile = await writeEnvFile(workspace);
	const inputFile = await writeJsonFile(workspace, 'new-tokenization.json', {
		chainId: '11155111',
		tokenizerEmail: 'issuer@example.com',
		signerAddress: TEST_WALLET.address,
		name: 'Example Asset',
		tokenSymbol: 'EXMPL',
		tokenType: 'RWA_TOKEN',
		supplyCap: '1000000',
		url: 'https://example.com/token-docs'
	});
	const server = await startMockServer({
		preparedResponse: {
			txId: '0xlegacy-dapp',
			transactions: buildTransaction({ nonce: 11 })
		},
		sendResponse: { success: true, totalTransactions: 1, successfulTransactions: 1, failedTransactions: 0 }
	});

	try {
		const result = await runCli(
			[
				'tx',
				'prepare',
				'--method',
				'newTokenization',
				'--file',
				inputFile,
				'--env-file',
				envFile,
				'--base-url',
				server.baseUrl,
				'--api-key',
				'dapp-key',
				'--private-key',
				TEST_PRIVATE_KEY,
				'--execute'
			],
			{ cwd: workspace, env: {} }
		);

		assert.equal(result.status, 0, result.stderr);
		assert.equal(server.requests.length, 2);
		assert.equal(server.requests[0].headers['x-api-key'], 'dapp-key');
		assert.equal(server.requests[1].headers['x-api-key'], 'dapp-key');
		assert.equal(server.requests[0].headers['x-payment'], undefined);
		assert.equal(server.requests[1].headers['x-payment'], undefined);
		assert.equal(server.requests[0].body.method, 'newTokenization');
		assert.equal(server.requests[0].body.chainId, '11155111');
		assert.equal(server.requests[0].body.tokenizerEmail, 'issuer@example.com');
	} finally {
		await server.close();
		await fs.rm(workspace, { recursive: true, force: true });
	}
});

test('skill path prints the bundled Brickken skill path', async () => {
	const workspace = await createTempWorkspace();

	try {
		const result = await runCli(['skill', 'path'], { cwd: workspace, env: {} });
		assert.equal(result.status, 0, result.stderr);

		const output = JSON.parse(result.stdout);
		assert.equal(output.skill, 'brickken');
		assert.match(output.path, /skills[\\/]brickken$/);

		const skillFile = path.join(output.path, 'SKILL.md');
		assert.equal(await fileExists(skillFile), true);
	} finally {
		await fs.rm(workspace, { recursive: true, force: true });
	}
});

test('skill install copies the bundled Brickken skill to the target directory', async () => {
	const workspace = await createTempWorkspace();
	const skillsDirectory = path.join(workspace, 'skills');

	try {
		const result = await runCli(
			['skill', 'install', '--path', skillsDirectory],
			{ cwd: workspace, env: {} }
		);
		assert.equal(result.status, 0, result.stderr);

		const output = JSON.parse(result.stdout);
		assert.equal(output.skill, 'brickken');
		assert.equal(output.targetPath, path.join(skillsDirectory, 'brickken'));
		assert.equal(await fileExists(path.join(output.targetPath, 'SKILL.md')), true);
		assert.equal(await fileExists(path.join(output.targetPath, 'references', 'cli.md')), true);
	} finally {
		await fs.rm(workspace, { recursive: true, force: true });
	}
});

test('top-level create-token --execute waits for receipt and prints tokenAddress from transfer log', async () => {
	const workspace = await createTempWorkspace();
	const envFile = await writeEnvFile(workspace);
	const txHash = `0x${'a'.repeat(64)}`;
	const tokenAddress = '0x000000000000000000000000000000000000c0fe';
	const server = await startMockServer({
		preparedResponse: {
			txId: '0xcreate-token-execute',
			transactions: buildTransaction({ nonce: 12 })
		},
		sendResponse: {
			success: true,
			totalTransactions: 1,
			successfulTransactions: 1,
			failedTransactions: 0,
			results: [
				{
					txId: '0xcreate-token-execute',
					success: true,
					result: {
						txResponses: [{ hash: txHash }]
					}
				}
			]
		}
	});
	const rpc = await startRpcMockServer({
		[txHash]: {
			transactionHash: txHash,
			blockHash: `0x${'b'.repeat(64)}`,
			blockNumber: '0x2a',
			status: '0x1',
			contractAddress: null,
			logs: [
				{
					address: tokenAddress,
					topics: [ERC20_TRANSFER_TOPIC, ZERO_ADDRESS_TOPIC]
				}
			]
		}
	});

	try {
		const result = await runCli(
			[
				'create-token',
				'--chain',
				'11155111',
				'--owner-email',
				'owner@example.com',
				'--signer-address',
				TEST_WALLET.address,
				'--name',
				'Research Agent Token',
				'--symbol',
				'RAGT',
				'--agent-wallet',
				TEST_WALLET.address,
				'--premint',
				'1000',
				'--decimals',
				'18',
				'--env-file',
				envFile,
				'--base-url',
				server.baseUrl,
				'--rpc-url',
				rpc.baseUrl,
				'--execute'
			],
			{
				cwd: workspace,
				env: { BRICKKEN_PRIVATE_KEY: TEST_PRIVATE_KEY }
			}
		);

		assert.equal(result.status, 0, result.stderr);
		assert.equal(server.requests.length, 2);
		assert.equal(rpc.requests.length, 1);

		const output = JSON.parse(result.stdout);
		assert.equal(output.tokenAddress, tokenAddress);
		assert.equal(output.tokenTxHash, txHash);
		assert.equal(output.tokenReceipt.transactionHash, txHash);
	} finally {
		await rpc.close();
		await server.close();
		await fs.rm(workspace, { recursive: true, force: true });
	}
});

test('top-level create-token --execute falls back to receipt contractAddress', async () => {
	const workspace = await createTempWorkspace();
	const envFile = await writeEnvFile(workspace);
	const txHash = `0x${'c'.repeat(64)}`;
	const tokenAddress = '0x000000000000000000000000000000000000babe';
	const server = await startMockServer({
		preparedResponse: {
			txId: '0xcreate-token-contract-address',
			transactions: buildTransaction({ nonce: 13 })
		},
		sendResponse: {
			success: true,
			totalTransactions: 1,
			successfulTransactions: 1,
			failedTransactions: 0,
			txHash
		}
	});
	const rpc = await startRpcMockServer({
		[txHash]: {
			transactionHash: txHash,
			blockHash: `0x${'d'.repeat(64)}`,
			blockNumber: '0x2b',
			status: '0x1',
			contractAddress: tokenAddress,
			logs: []
		}
	});

	try {
		const result = await runCli(
			[
				'create-token',
				'--chain',
				'11155111',
				'--owner-email',
				'owner@example.com',
				'--signer-address',
				TEST_WALLET.address,
				'--name',
				'Research Agent Token',
				'--symbol',
				'RAGT',
				'--agent-wallet',
				TEST_WALLET.address,
				'--env-file',
				envFile,
				'--base-url',
				server.baseUrl,
				'--rpc-url',
				rpc.baseUrl,
				'--execute'
			],
			{
				cwd: workspace,
				env: { BRICKKEN_PRIVATE_KEY: TEST_PRIVATE_KEY }
			}
		);

		assert.equal(result.status, 0, result.stderr);

		const output = JSON.parse(result.stdout);
		assert.equal(output.tokenAddress, tokenAddress);
		assert.equal(output.tokenTxHash, txHash);
	} finally {
		await rpc.close();
		await server.close();
		await fs.rm(workspace, { recursive: true, force: true });
	}
});

test('top-level create-token --execute succeeds with diagnostic when no RPC is configured for chain', async () => {
	const workspace = await createTempWorkspace();
	const envFile = await writeEnvFile(workspace);
	const txHash = `0x${'e'.repeat(64)}`;
	const server = await startMockServer({
		preparedResponse: {
			txId: '0xcreate-token-no-rpc',
			transactions: buildTransaction({ nonce: 14 })
		},
		sendResponse: {
			success: true,
			totalTransactions: 1,
			successfulTransactions: 1,
			failedTransactions: 0,
			results: [
				{
					txId: '0xcreate-token-no-rpc',
					success: true,
					txHash
				}
			]
		}
	});

	try {
		const result = await runCli(
			[
				'create-token',
				'--chain',
				'999999',
				'--owner-email',
				'owner@example.com',
				'--signer-address',
				TEST_WALLET.address,
				'--name',
				'Research Agent Token',
				'--symbol',
				'RAGT',
				'--agent-wallet',
				TEST_WALLET.address,
				'--env-file',
				envFile,
				'--base-url',
				server.baseUrl,
				'--execute'
			],
			{
				cwd: workspace,
				env: { BRICKKEN_PRIVATE_KEY: TEST_PRIVATE_KEY }
			}
		);

		assert.equal(result.status, 0, result.stderr);

		const output = JSON.parse(result.stdout);
		assert.equal(output.tokenAddress, undefined);
		assert.equal(output.tokenAddressLookup.status, 'skipped');
		assert.equal(output.tokenAddressLookup.txHashes[0], txHash);
		assert.match(output.tokenAddressLookup.message, /No RPC URL is configured/);
	} finally {
		await server.close();
		await fs.rm(workspace, { recursive: true, force: true });
	}
});

test('top-level mint prepares agentMintToken', async () => {
	const workspace = await createTempWorkspace();
	const envFile = await writeEnvFile(workspace);
	const server = await startMockServer({
		preparedResponse: {
			txId: '0xmint-token',
			transactions: buildTransaction({ nonce: 11 })
		},
		sendResponse: { success: true }
	});

	try {
		const result = await runCli(
			[
				'mint',
				'--chain',
				'11155111',
				'--owner-email',
				'owner@example.com',
				'--signer-address',
				TEST_WALLET.address,
				'--token-address',
				'0x000000000000000000000000000000000000beef',
				'--to',
				TEST_WALLET.address,
				'--amount',
				'100',
				'--env-file',
				envFile,
				'--base-url',
				server.baseUrl
			],
			{ cwd: workspace, env: {} }
		);

		assert.equal(result.status, 0, result.stderr);
		assert.equal(server.requests.length, 1);
		assert.equal(server.requests[0].body.method, 'agentMintToken');
		assert.equal(server.requests[0].body.to, TEST_WALLET.address);
		assert.equal(server.requests[0].body.amount, '100');
	} finally {
		await server.close();
		await fs.rm(workspace, { recursive: true, force: true });
	}
});

test('top-level burn prepares agentBurnToken', async () => {
	const workspace = await createTempWorkspace();
	const envFile = await writeEnvFile(workspace);
	const server = await startMockServer({
		preparedResponse: {
			txId: '0xburn-token',
			transactions: buildTransaction({ nonce: 12 })
		},
		sendResponse: { success: true }
	});

	try {
		const result = await runCli(
			[
				'burn',
				'--chain',
				'11155111',
				'--owner-email',
				'owner@example.com',
				'--signer-address',
				TEST_WALLET.address,
				'--token-address',
				'0x000000000000000000000000000000000000beef',
				'--from',
				TEST_WALLET.address,
				'--amount',
				'25',
				'--env-file',
				envFile,
				'--base-url',
				server.baseUrl
			],
			{ cwd: workspace, env: {} }
		);

		assert.equal(result.status, 0, result.stderr);
		assert.equal(server.requests.length, 1);
		assert.equal(server.requests[0].body.method, 'agentBurnToken');
		assert.equal(server.requests[0].body.from, TEST_WALLET.address);
		assert.equal(server.requests[0].body.amount, '25');
	} finally {
		await server.close();
		await fs.rm(workspace, { recursive: true, force: true });
	}
});

test('top-level transfer prepares agentTransferToken', async () => {
	const workspace = await createTempWorkspace();
	const envFile = await writeEnvFile(workspace);
	const server = await startMockServer({
		preparedResponse: {
			txId: '0xtransfer-token',
			transactions: buildTransaction({ nonce: 15 })
		},
		sendResponse: { success: true }
	});

	try {
		const result = await runCli(
			[
				'transfer',
				'--chain',
				'11155111',
				'--signer-address',
				TEST_WALLET.address,
				'--token-address',
				'0x000000000000000000000000000000000000beef',
				'--recipient-address',
				ALT_WALLET.address,
				'--amount',
				'10',
				'--decimals',
				'18',
				'--env-file',
				envFile,
				'--base-url',
				server.baseUrl
			],
			{ cwd: workspace, env: {} }
		);

		assert.equal(result.status, 0, result.stderr);
		assert.equal(server.requests.length, 1);
		assert.equal(server.requests[0].body.method, 'agentTransferToken');
		assert.equal(server.requests[0].body.to, ALT_WALLET.address);
		assert.equal(server.requests[0].body.amount, '10');
		assert.equal(server.requests[0].body.decimals, '18');
	} finally {
		await server.close();
		await fs.rm(workspace, { recursive: true, force: true });
	}
});

test('top-level transfer-from prepares agentTransferFromToken', async () => {
	const workspace = await createTempWorkspace();
	const envFile = await writeEnvFile(workspace);
	const server = await startMockServer({
		preparedResponse: {
			txId: '0xtransfer-from-token',
			transactions: buildTransaction({ nonce: 16 })
		},
		sendResponse: { success: true }
	});

	try {
		const result = await runCli(
			[
				'transfer-from',
				'--chain',
				'11155111',
				'--signer-address',
				TEST_WALLET.address,
				'--token-address',
				'0x000000000000000000000000000000000000beef',
				'--from',
				TEST_WALLET.address,
				'--to',
				ALT_WALLET.address,
				'--amount',
				'12',
				'--decimals',
				'18',
				'--env-file',
				envFile,
				'--base-url',
				server.baseUrl
			],
			{ cwd: workspace, env: {} }
		);

		assert.equal(result.status, 0, result.stderr);
		assert.equal(server.requests.length, 1);
		assert.equal(server.requests[0].body.method, 'agentTransferFromToken');
		assert.equal(server.requests[0].body.from, TEST_WALLET.address);
		assert.equal(server.requests[0].body.to, ALT_WALLET.address);
		assert.equal(server.requests[0].body.amount, '12');
	} finally {
		await server.close();
		await fs.rm(workspace, { recursive: true, force: true });
	}
});

test('top-level approve prepares agentApproveToken', async () => {
	const workspace = await createTempWorkspace();
	const envFile = await writeEnvFile(workspace);
	const server = await startMockServer({
		preparedResponse: {
			txId: '0xapprove-token',
			transactions: buildTransaction({ nonce: 17 })
		},
		sendResponse: { success: true }
	});

	try {
		const result = await runCli(
			[
				'approve',
				'--chain',
				'11155111',
				'--signer-address',
				TEST_WALLET.address,
				'--token-address',
				'0x000000000000000000000000000000000000beef',
				'--spender',
				ALT_WALLET.address,
				'--amount',
				'40',
				'--decimals',
				'18',
				'--env-file',
				envFile,
				'--base-url',
				server.baseUrl
			],
			{ cwd: workspace, env: {} }
		);

		assert.equal(result.status, 0, result.stderr);
		assert.equal(server.requests.length, 1);
		assert.equal(server.requests[0].body.method, 'agentApproveToken');
		assert.equal(server.requests[0].body.spenderAddress, ALT_WALLET.address);
		assert.equal(server.requests[0].body.amount, '40');
	} finally {
		await server.close();
		await fs.rm(workspace, { recursive: true, force: true });
	}
});

test('legacy command groups and old agent economics aliases are unavailable', async () => {
	const workspace = await createTempWorkspace();

	try {
		for (const commandName of ['tokenization', 'sto', 'token', 'info']) {
			const result = await runCli([commandName, 'removed'], { cwd: workspace, env: {} });
			assert.notEqual(result.status, 0, commandName);
			assert.match(result.stderr, /unknown command/i);
		}

		const oldAgentCommand = await runCli(['agent', 'create-token'], {
			cwd: workspace,
			env: {}
		});
		assert.notEqual(oldAgentCommand.status, 0);
		assert.match(oldAgentCommand.stderr, /unknown command/i);
	} finally {
		await fs.rm(workspace, { recursive: true, force: true });
	}
});

test('tx prepare without --execute only prepares the transaction', async () => {
	const workspace = await createTempWorkspace();
	const envFile = await writeEnvFile(workspace);
	const inputFile = await writeJsonFile(workspace, 'prepare.json', {
		chainId: '11155111',
		signerAddress: TEST_WALLET.address,
		ownerEmail: 'owner@example.com',
		name: 'Research Agent',
		description: 'Agent for testing',
		image: 'https://example.com/agent.png',
		services: [{ name: 'forge', endpoint: 'https://example.com' }]
	});
	const server = await startMockServer({
		preparedResponse: {
			txId: '0xprepare-only',
			transactions: buildTransaction({ nonce: 1 }),
			info: { agentUuid: 'agent-uuid-1' }
		},
		sendResponse: { success: true }
	});

	try {
		const result = await runCli(
			[
				'tx',
				'prepare',
				'--method',
				'erc8004RegisterAgent',
				'--file',
				inputFile,
				'--env-file',
				envFile,
				'--base-url',
				server.baseUrl
			],
			{ cwd: workspace, env: {} }
		);

		assert.equal(result.status, 0, result.stderr);
		assert.equal(server.requests.length, 1);
		assert.equal(server.requests[0].url, '/prepare-transactions');
		assert.equal(server.requests[0].body.method, 'erc8004RegisterAgent');

		const output = JSON.parse(result.stdout);
		assert.equal(output.txId, '0xprepare-only');
		assert.equal(output.info.agentUuid, 'agent-uuid-1');
	} finally {
		await server.close();
		await fs.rm(workspace, { recursive: true, force: true });
	}
});

test('tx prepare remaps agentApprove alias to agentApproveToken payload', async () => {
	const workspace = await createTempWorkspace();
	const envFile = await writeEnvFile(workspace);
	const inputFile = await writeJsonFile(workspace, 'approve.json', {
		chainId: '11155111',
		signerAddress: TEST_WALLET.address,
		tokenAddress: '0x000000000000000000000000000000000000beef',
		spenderAddress: ALT_WALLET.address,
		amount: '50',
		decimals: 18
	});
	const server = await startMockServer({
		preparedResponse: {
			txId: '0xapprove-prepare',
			transactions: buildTransaction({ nonce: 18 }),
			info: { method: 'agentApproveToken' }
		},
		sendResponse: { success: true }
	});

	try {
		const result = await runCli(
			[
				'tx',
				'prepare',
				'--method',
				'agentApprove',
				'--file',
				inputFile,
				'--env-file',
				envFile,
				'--base-url',
				server.baseUrl
			],
			{ cwd: workspace, env: {} }
		);

		assert.equal(result.status, 0, result.stderr);
		assert.equal(server.requests.length, 1);
		assert.equal(server.requests[0].body.method, 'agentApproveToken');
		assert.equal(server.requests[0].body.spenderAddress, ALT_WALLET.address);

		const output = JSON.parse(result.stdout);
		assert.equal(output.txId, '0xapprove-prepare');
	} finally {
		await server.close();
		await fs.rm(workspace, { recursive: true, force: true });
	}
});

test('tx prepare --execute prepares, signs, and sends a single transaction object', async () => {
	const workspace = await createTempWorkspace();
	const envFile = await writeEnvFile(workspace);
	const inputFile = await writeJsonFile(workspace, 'execute-single.json', {
		chainId: '11155111',
		signerAddress: TEST_WALLET.address,
		ownerEmail: 'owner@example.com',
		name: 'Research Agent',
		description: 'Agent for testing',
		image: 'https://example.com/agent.png',
		services: [{ name: 'forge', endpoint: 'https://example.com' }]
	});
	const preparedTransaction = buildTransaction({ nonce: 2 });
	const server = await startMockServer({
		preparedResponse: {
			txId: '0xsingle-execute',
			transactions: preparedTransaction,
			info: { agentUuid: 'agent-uuid-2' }
		},
		sendResponse: {
			success: true,
			totalTransactions: 1,
			successfulTransactions: 1,
			failedTransactions: 0,
			results: [
				{
					txId: '0xsingle-execute',
					success: true,
					result: {
						txResponses: [{ hash: '0xabc123' }]
					}
				}
			]
		}
	});

	try {
		const result = await runCli(
			[
				'tx',
				'prepare',
				'--method',
				'erc8004RegisterAgent',
				'--file',
				inputFile,
				'--env-file',
				envFile,
				'--base-url',
				server.baseUrl,
				'--execute'
			],
			{
				cwd: workspace,
				env: { BRICKKEN_PRIVATE_KEY: TEST_PRIVATE_KEY }
			}
		);

		assert.equal(result.status, 0, result.stderr);
		assert.deepEqual(
			server.requests.map((entry) => entry.url),
			['/prepare-transactions', '/send-transactions']
		);
		assert.equal(server.requests[1].body.txId, '0xsingle-execute');
		assert.equal(typeof server.requests[1].body.signedTransactions, 'string');
		assert.ok(server.requests[1].body.signedTransactions.startsWith('0x'));

		const output = JSON.parse(result.stdout);
		assert.equal(output.prepared.txId, '0xsingle-execute');
		assert.equal(output.signerAddress, TEST_WALLET.address);
		assert.equal(output.sent.results[0].result.txResponses[0].hash, '0xabc123');
		assert.equal(output.signedTransactions.length, 1);
	} finally {
		await server.close();
		await fs.rm(workspace, { recursive: true, force: true });
	}
});

test('tx prepare --execute handles transactions returned as an array', async () => {
	const workspace = await createTempWorkspace();
	const envFile = await writeEnvFile(workspace);
	const inputFile = await writeJsonFile(workspace, 'execute-array.json', {
		chainId: '11155111',
		signerAddress: TEST_WALLET.address,
		tokenAddress: '0x000000000000000000000000000000000000beef',
		ownerEmail: 'owner@example.com',
		to: TEST_WALLET.address,
		amount: '1000',
		decimals: 18
	});
	const server = await startMockServer({
		preparedResponse: {
			txId: ['0xarray-1', '0xarray-2'],
			transactions: [buildTransaction({ nonce: 3 }), buildTransaction({ nonce: 4 })]
		},
		sendResponse: {
			success: true,
			totalTransactions: 2,
			successfulTransactions: 2,
			failedTransactions: 0,
			results: [
				{ txId: '0xarray-1', success: true },
				{ txId: '0xarray-2', success: true }
			]
		}
	});

	try {
		const result = await runCli(
			[
				'tx',
				'prepare',
				'--method',
				'mintToken',
				'--file',
				inputFile,
				'--env-file',
				envFile,
				'--base-url',
				server.baseUrl,
				'--execute'
			],
			{
				cwd: workspace,
				env: { BRICKKEN_PRIVATE_KEY: TEST_PRIVATE_KEY }
			}
		);

		assert.equal(result.status, 0, result.stderr);
		assert.equal(server.requests.length, 2);
		assert.deepEqual(server.requests[1].body.txId, ['0xarray-1', '0xarray-2']);
		assert.equal(Array.isArray(server.requests[1].body.signedTransactions), true);
		assert.equal(server.requests[1].body.signedTransactions.length, 2);

		const output = JSON.parse(result.stdout);
		assert.equal(output.prepared.transactions.length, 2);
		assert.equal(output.signedTransactions.length, 2);
		assert.equal(output.sent.totalTransactions, 2);
	} finally {
		await server.close();
		await fs.rm(workspace, { recursive: true, force: true });
	}
});

test('tx prepare --execute fails when no private key is configured', async () => {
	const workspace = await createTempWorkspace();
	const envFile = await writeEnvFile(workspace);
	const inputFile = await writeJsonFile(workspace, 'missing-key.json', {
		chainId: '11155111',
		signerAddress: TEST_WALLET.address,
		ownerEmail: 'owner@example.com',
		name: 'Research Agent',
		description: 'Agent for testing',
		image: 'https://example.com/agent.png',
		services: [{ name: 'forge', endpoint: 'https://example.com' }]
	});
	const server = await startMockServer({
		preparedResponse: {
			txId: '0xmissing-key',
			transactions: buildTransaction({ nonce: 5 })
		},
		sendResponse: { success: true }
	});

	try {
		const result = await runCli(
			[
				'tx',
				'prepare',
				'--method',
				'erc8004RegisterAgent',
				'--file',
				inputFile,
				'--env-file',
				envFile,
				'--base-url',
				server.baseUrl,
				'--execute'
			],
			{ cwd: workspace, env: {} }
		);

		assert.notEqual(result.status, 0);
		assert.equal(server.requests.length, 1);
		assert.match(result.stderr, /private key is required to execute/i);
	} finally {
		await server.close();
		await fs.rm(workspace, { recursive: true, force: true });
	}
});

test('tx prepare --execute fails when the configured private key does not match signerAddress', async () => {
	const workspace = await createTempWorkspace();
	const envFile = await writeEnvFile(workspace);
	const inputFile = await writeJsonFile(workspace, 'signer-mismatch.json', {
		chainId: '11155111',
		signerAddress: ALT_WALLET.address,
		ownerEmail: 'owner@example.com',
		name: 'Research Agent',
		description: 'Agent for testing',
		image: 'https://example.com/agent.png',
		services: [{ name: 'forge', endpoint: 'https://example.com' }]
	});
	const server = await startMockServer({
		preparedResponse: {
			txId: '0xmismatch',
			transactions: buildTransaction({ nonce: 6, from: ALT_WALLET.address })
		},
		sendResponse: { success: true }
	});

	try {
		const result = await runCli(
			[
				'tx',
				'prepare',
				'--method',
				'erc8004RegisterAgent',
				'--file',
				inputFile,
				'--env-file',
				envFile,
				'--base-url',
				server.baseUrl,
				'--execute'
			],
			{
				cwd: workspace,
				env: { BRICKKEN_PRIVATE_KEY: TEST_PRIVATE_KEY }
			}
		);

		assert.notEqual(result.status, 0);
		assert.equal(server.requests.length, 1);
		assert.match(result.stderr, /does not match expected signer/i);
	} finally {
		await server.close();
		await fs.rm(workspace, { recursive: true, force: true });
	}
});

test('prepareBodyForMethod preserves Dapp mintToken, burnToken, and transferFrom without rewriting', () => {
	const mintBody = core.prepareBodyForMethod('mintToken', {
		chainId: '11155111',
		signerAddress: TEST_WALLET.address,
		tokenSymbol: 'EXMPL',
		userToMint: ALT_WALLET.address,
		investorEmail: 'investor@example.com',
		amount: '250'
	});
	assert.equal(mintBody.method, 'mintToken');
	assert.equal(mintBody.chainId, '11155111');
	assert.equal(mintBody.tokenSymbol, 'EXMPL');
	assert.equal(mintBody.userToMint, ALT_WALLET.address);
	assert.equal(mintBody.investorEmail, 'investor@example.com');
	assert.equal(mintBody.amount, '250');

	const burnBody = core.prepareBodyForMethod('burnToken', {
		chainId: '0xaa36a7',
		signerAddress: TEST_WALLET.address,
		tokenSymbol: 'EXMPL',
		userToBurn: ALT_WALLET.address,
		amount: '50'
	});
	assert.equal(burnBody.method, 'burnToken');
	assert.equal(burnBody.chainId, '11155111');
	assert.equal(burnBody.tokenSymbol, 'EXMPL');
	assert.equal(burnBody.userToBurn, ALT_WALLET.address);
	assert.equal(burnBody.amount, '50');

	const transferFromBody = core.prepareBodyForMethod('transferFrom', {
		chainId: '84532',
		signerAddress: TEST_WALLET.address,
		tokenSymbol: 'EXMPL',
		from: TEST_WALLET.address,
		to: ALT_WALLET.address,
		amount: '10'
	});
	assert.equal(transferFromBody.method, 'transferFrom');
	assert.equal(transferFromBody.chainId, '84532');
	assert.equal(transferFromBody.from, TEST_WALLET.address);
	assert.equal(transferFromBody.to, ALT_WALLET.address);
});

test('tx prepare --method mintToken and burnToken forward Dapp payloads cleanly', async () => {
	const workspace = await createTempWorkspace();
	const envFile = await writeEnvFile(workspace);
	const mintFile = await writeJsonFile(workspace, 'dapp-mint.json', {
		chainId: '11155111',
		signerAddress: TEST_WALLET.address,
		tokenSymbol: 'EXMPL',
		userToMint: ALT_WALLET.address,
		investorEmail: 'investor@example.com',
		amount: '100'
	});
	const burnFile = await writeJsonFile(workspace, 'dapp-burn.json', {
		chainId: '11155111',
		signerAddress: TEST_WALLET.address,
		tokenSymbol: 'EXMPL',
		userToBurn: ALT_WALLET.address,
		amount: '25'
	});
	const server = await startMockServer({
		preparedResponse: {
			txId: '0xdapp-tx',
			transactions: buildTransaction({ nonce: 20 })
		},
		sendResponse: { success: true }
	});

	try {
		const mintResult = await runCli(
			[
				'tx', 'prepare',
				'--method', 'mintToken',
				'--file', mintFile,
				'--env-file', envFile,
				'--base-url', server.baseUrl,
				'--api-key', 'dapp-key'
			],
			{ cwd: workspace, env: {} }
		);
		assert.equal(mintResult.status, 0, mintResult.stderr);
		assert.equal(server.requests[0].body.method, 'mintToken');
		assert.equal(server.requests[0].body.userToMint, ALT_WALLET.address);
		assert.equal(server.requests[0].body.investorEmail, 'investor@example.com');
		assert.equal(server.requests[0].body.tokenSymbol, 'EXMPL');

		const burnResult = await runCli(
			[
				'tx', 'prepare',
				'--method', 'burnToken',
				'--file', burnFile,
				'--env-file', envFile,
				'--base-url', server.baseUrl,
				'--api-key', 'dapp-key'
			],
			{ cwd: workspace, env: {} }
		);
		assert.equal(burnResult.status, 0, burnResult.stderr);
		assert.equal(server.requests[1].body.method, 'burnToken');
		assert.equal(server.requests[1].body.userToBurn, ALT_WALLET.address);
		assert.equal(server.requests[1].body.tokenSymbol, 'EXMPL');
	} finally {
		await server.close();
		await fs.rm(workspace, { recursive: true, force: true });
	}
});

test('tx sign signs a single-object prepared.transactions payload (V2 newTokenization shape)', async () => {
	const workspace = await createTempWorkspace();
	const envFile = await writeEnvFile(workspace);
	const preparedFile = await writeJsonFile(workspace, 'prepared-single.json', {
		txId: '0xv2-new-tokenization',
		transactions: buildTransaction({ nonce: 21 })
	});

	try {
		const result = await runCli(
			['tx', 'sign', '--file', preparedFile, '--env-file', envFile],
			{
				cwd: workspace,
				env: { BRICKKEN_PRIVATE_KEY: TEST_PRIVATE_KEY }
			}
		);
		assert.equal(result.status, 0, result.stderr);
		const output = JSON.parse(result.stdout);
		assert.equal(output.signerAddress, TEST_WALLET.address);
		assert.equal(typeof output.signedTransaction, 'string');
		assert.ok(output.signedTransaction.startsWith('0x'));
	} finally {
		await fs.rm(workspace, { recursive: true, force: true });
	}
});

test('tx send supports client-broadcast reconciliation via --tx-hash and via --file', async () => {
	const workspace = await createTempWorkspace();
	const envFile = await writeEnvFile(workspace);
	const broadcastHash = `0x${'f'.repeat(64)}`;
	const reconcileFile = await writeJsonFile(workspace, 'reconcile.json', {
		txId: '0xreconcile-file-id',
		txHash: broadcastHash
	});
	const server = await startMockServer({
		preparedResponse: {},
		sendResponse: {
			success: true,
			totalTransactions: 1,
			successfulTransactions: 1,
			failedTransactions: 0
		}
	});

	try {
		const flagResult = await runCli(
			[
				'tx', 'send',
				'--tx-id', '0xreconcile-flag-id',
				'--tx-hash', broadcastHash,
				'--env-file', envFile,
				'--base-url', server.baseUrl,
				'--api-key', 'dapp-key'
			],
			{ cwd: workspace, env: {} }
		);
		assert.equal(flagResult.status, 0, flagResult.stderr);
		assert.deepEqual(server.requests[0].body, {
			txId: '0xreconcile-flag-id',
			txHash: broadcastHash
		});
		assert.equal(server.requests[0].headers['x-api-key'], 'dapp-key');

		const fileResult = await runCli(
			[
				'tx', 'send',
				'--file', reconcileFile,
				'--env-file', envFile,
				'--base-url', server.baseUrl,
				'--api-key', 'dapp-key'
			],
			{ cwd: workspace, env: {} }
		);
		assert.equal(fileResult.status, 0, fileResult.stderr);
		assert.deepEqual(server.requests[1].body, {
			txId: '0xreconcile-file-id',
			txHash: broadcastHash
		});
	} finally {
		await server.close();
		await fs.rm(workspace, { recursive: true, force: true });
	}
});

test('tx prepare --execution-mode client-broadcast --execute signs and broadcasts via RPC or returns reconciliation guidance', async () => {
	const workspace = await createTempWorkspace();
	const envFile = await writeEnvFile(workspace);
	const inputFile = await writeJsonFile(workspace, 'client-broadcast.json', {
		chainId: '11155111',
		signerAddress: TEST_WALLET.address,
		tokenSymbol: 'EXMPL'
	});
	const broadcastHash = `0x${'9'.repeat(64)}`;
	const server = await startMockServer({
		preparedResponse: {
			txId: '0xclient-broadcast-id',
			transactions: buildTransaction({ nonce: 22 })
		},
		sendResponse: {
			success: true,
			totalTransactions: 1,
			successfulTransactions: 1,
			failedTransactions: 0
		}
	});
	const rpc = await startRpcMockServer({}, broadcastHash);

	try {
		// Without --rpc-url: signs locally and returns guidance without calling /send-transactions.
		const guidanceResult = await runCli(
			[
				'tx', 'prepare',
				'--method', 'newTokenization',
				'--execution-mode', 'client-broadcast',
				'--file', inputFile,
				'--env-file', envFile,
				'--base-url', server.baseUrl,
				'--api-key', 'dapp-key',
				'--execute'
			],
			{
				cwd: workspace,
				env: { BRICKKEN_PRIVATE_KEY: TEST_PRIVATE_KEY }
			}
		);
		assert.equal(guidanceResult.status, 0, guidanceResult.stderr);
		assert.equal(server.requests.length, 1);
		const guidanceOutput = JSON.parse(guidanceResult.stdout);
		assert.equal(guidanceOutput.nextAction, 'broadcast-and-reconcile');
		assert.equal(guidanceOutput.signedTransactions.length, 1);
		assert.match(guidanceOutput.message, /tx send --tx-id 0xclient-broadcast-id --tx-hash/);

		// With --rpc-url: signs, broadcasts via eth_sendRawTransaction, and reconciles { txId, txHash }.
		const broadcastResult = await runCli(
			[
				'tx', 'prepare',
				'--method', 'newTokenization',
				'--execution-mode', 'client-broadcast',
				'--file', inputFile,
				'--env-file', envFile,
				'--base-url', server.baseUrl,
				'--api-key', 'dapp-key',
				'--rpc-url', rpc.baseUrl,
				'--execute'
			],
			{
				cwd: workspace,
				env: { BRICKKEN_PRIVATE_KEY: TEST_PRIVATE_KEY }
			}
		);
		assert.equal(broadcastResult.status, 0, broadcastResult.stderr);
		assert.equal(rpc.requests.length, 1);
		assert.equal(rpc.requests[0].method, 'eth_sendRawTransaction');
		assert.equal(server.requests.length, 3);
		assert.deepEqual(server.requests[2].body, {
			txId: '0xclient-broadcast-id',
			txHash: broadcastHash
		});
		const broadcastOutput = JSON.parse(broadcastResult.stdout);
		assert.equal(broadcastOutput.txHash, broadcastHash);
		assert.equal(broadcastOutput.sent.success, true);
	} finally {
		await rpc.close();
		await server.close();
		await fs.rm(workspace, { recursive: true, force: true });
	}
});

test('tx status supports --tx-id and --hash', async () => {
	const workspace = await createTempWorkspace();
	const envFile = await writeEnvFile(workspace);
	const server = await startMockServer({
		preparedResponse: {},
		sendResponse: {},
		statusResponse: { status: 'confirmed' }
	});

	try {
		const byTxId = await runCli(
			[
				'tx', 'status',
				'--tx-id', '0xstatus-tx-id',
				'--env-file', envFile,
				'--base-url', server.baseUrl,
				'--api-key', 'dapp-key'
			],
			{ cwd: workspace, env: {} }
		);
		assert.equal(byTxId.status, 0, byTxId.stderr);
		assert.deepEqual(server.requests[0].query, { txId: '0xstatus-tx-id' });

		const byHash = await runCli(
			[
				'tx', 'status',
				'--hash', `0x${'1'.repeat(64)}`,
				'--env-file', envFile,
				'--base-url', server.baseUrl,
				'--api-key', 'dapp-key'
			],
			{ cwd: workspace, env: {} }
		);
		assert.equal(byHash.status, 0, byHash.stderr);
		assert.deepEqual(server.requests[1].query, { hash: `0x${'1'.repeat(64)}` });

		const missingBoth = await runCli(
			['tx', 'status', '--env-file', envFile, '--base-url', server.baseUrl],
			{ cwd: workspace, env: {} }
		);
		assert.notEqual(missingBoth.status, 0);
		assert.match(missingBoth.stderr, /--tx-id/);
	} finally {
		await server.close();
		await fs.rm(workspace, { recursive: true, force: true });
	}
});

test('tx prepare --execute handles HTTP 202 wait-and-retry cleanly on prepare and send', async () => {
	const workspace = await createTempWorkspace();
	const envFile = await writeEnvFile(workspace);
	const inputFile = await writeJsonFile(workspace, 'new-sto.json', {
		chainId: '11155111',
		signerAddress: TEST_WALLET.address,
		tokenSymbol: 'EXMPL'
	});

	// Case 1: 202 wait-and-retry returned from /prepare-transactions
	const prepareWaitServer = await startMockServer({
		preparedStatus: 202,
		preparedResponse: {
			status: 'pending',
			stage: 'tokenSetup',
			nextAction: 'wait-and-retry',
			message: 'Token setup transaction is still indexing; retry newSto shortly.'
		},
		sendResponse: {}
	});

	// Case 2: 202 wait-and-retry returned from /send-transactions
	const sendWaitServer = await startMockServer({
		preparedResponse: {
			txId: '0xsto-setup-tx',
			stage: 'tokenSetup',
			transactions: buildTransaction({ nonce: 23 })
		},
		sendStatus: 202,
		sendResponse: {
			status: 'pending',
			stage: 'tokenSetup',
			nextAction: 'wait-and-retry'
		}
	});

	try {
		const prepareWaitResult = await runCli(
			[
				'tx', 'prepare',
				'--method', 'newSto',
				'--file', inputFile,
				'--env-file', envFile,
				'--base-url', prepareWaitServer.baseUrl,
				'--api-key', 'dapp-key',
				'--execute'
			],
			{ cwd: workspace, env: {} }
		);
		assert.equal(prepareWaitResult.status, 0, prepareWaitResult.stderr);
		assert.equal(prepareWaitServer.requests.length, 1);
		const prepareWaitOutput = JSON.parse(prepareWaitResult.stdout);
		assert.equal(prepareWaitOutput.nextAction, 'wait-and-retry');
		assert.equal(prepareWaitOutput.prepared.stage, 'tokenSetup');

		const sendWaitResult = await runCli(
			[
				'tx', 'prepare',
				'--method', 'newSto',
				'--file', inputFile,
				'--env-file', envFile,
				'--base-url', sendWaitServer.baseUrl,
				'--api-key', 'dapp-key',
				'--execute'
			],
			{
				cwd: workspace,
				env: { BRICKKEN_PRIVATE_KEY: TEST_PRIVATE_KEY }
			}
		);
		assert.equal(sendWaitResult.status, 0, sendWaitResult.stderr);
		assert.equal(sendWaitServer.requests.length, 2);
		const sendWaitOutput = JSON.parse(sendWaitResult.stdout);
		assert.equal(sendWaitOutput.nextAction, 'wait-and-retry');
		assert.equal(sendWaitOutput.sent.nextAction, 'wait-and-retry');
	} finally {
		await prepareWaitServer.close();
		await sendWaitServer.close();
		await fs.rm(workspace, { recursive: true, force: true });
	}
});
