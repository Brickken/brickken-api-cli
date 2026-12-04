import axios from 'axios';
import { ethers } from 'ethers';
import { requestJson } from './http';
import { ResolvedConfig } from './types';

export function normalizeTransactions(transactions: any): any[] {
	if (!transactions) {
		return [];
	}

	return Array.isArray(transactions) ? transactions : [transactions];
}

export function getExpectedSignerAddress(payload: Record<string, any>): string | undefined {
	return payload.signerAddress || payload.investorAddress || payload.tokenizerAddress;
}

export async function signTransactionsLocally(
	transactions: any[],
	privateKey: string,
	expectedSigner?: string
): Promise<{ signerAddress: string; signedTransactions: string[] }> {
	const wallet = new ethers.Wallet(privateKey);

	if (
		expectedSigner &&
		wallet.address.toLowerCase() !== String(expectedSigner).toLowerCase()
	) {
		throw new Error(`Configured private key does not match expected signer ${expectedSigner}`);
	}

	const signedTransactions = [];
	for (const transaction of transactions) {
		signedTransactions.push(await wallet.signTransaction(transaction));
	}

	return {
		signerAddress: wallet.address,
		signedTransactions
	};
}

async function broadcastRawTransaction(rpcUrl: string, signedTransaction: string): Promise<string> {
	const response = await axios.post<{
		jsonrpc?: string;
		id?: number;
		result?: string;
		error?: { message?: string };
	}>(
		rpcUrl,
		{
			jsonrpc: '2.0',
			id: 1,
			method: 'eth_sendRawTransaction',
			params: [signedTransaction]
		},
		{
			headers: {
				'Content-Type': 'application/json'
			},
			validateStatus: () => true
		}
	);

	if (response.status < 200 || response.status >= 300) {
		throw new Error(`RPC broadcast failed with status ${response.status}`);
	}

	if (response.data?.error) {
		throw new Error(response.data.error.message || 'RPC broadcast failed');
	}

	if (!response.data?.result) {
		throw new Error('RPC broadcast did not return a transaction hash');
	}

	return response.data.result;
}

export async function executePreparedResponse(
	config: ResolvedConfig,
	preparedBody: Record<string, any>,
	preparedResponse: any
): Promise<any> {
	if (preparedResponse?.nextAction === 'wait-and-retry') {
		return {
			prepared: preparedResponse,
			nextAction: preparedResponse.nextAction
		};
	}

	const transactions = normalizeTransactions(preparedResponse?.transactions);
	if (transactions.length === 0 || !preparedResponse?.txId) {
		return {
			prepared: preparedResponse,
			...(preparedResponse?.nextAction ? { nextAction: preparedResponse.nextAction } : {})
		};
	}

	const executionMode = preparedBody.executionMode || preparedResponse?.executionMode;
	const txIds = Array.isArray(preparedResponse.txId)
		? preparedResponse.txId
		: transactions.length === 1
			? preparedResponse.txId
			: new Array(transactions.length).fill(preparedResponse.txId);

	if (executionMode === 'client-broadcast') {
		if (preparedBody.txHash) {
			const sent = await requestJson<any>(config, {
				method: 'POST',
				path: '/send-transactions',
				apiKeyOrX402Auth: true,
				data: {
					txId: txIds,
					txHash: preparedBody.txHash
				}
			});
			return {
				prepared: preparedResponse,
				txHash: preparedBody.txHash,
				sent,
				...(sent?.nextAction ? { nextAction: sent.nextAction } : {})
			};
		}

		if (!config.privateKey) {
			throw new Error(
				'A private key is required to execute. Set BKN_PRIVATE_KEY or BRICKKEN_PRIVATE_KEY.'
			);
		}

		const { signerAddress, signedTransactions } = await signTransactionsLocally(
			transactions,
			config.privateKey,
			getExpectedSignerAddress(preparedBody)
		);

		if (config.rpcUrl) {
			const txHashes: string[] = [];
			for (const signedTx of signedTransactions) {
				txHashes.push(await broadcastRawTransaction(config.rpcUrl, signedTx));
			}

			const txHashPayload = transactions.length === 1 ? txHashes[0] : txHashes;
			const sent = await requestJson<any>(config, {
				method: 'POST',
				path: '/send-transactions',
				apiKeyOrX402Auth: true,
				data: {
					txId: txIds,
					txHash: txHashPayload
				}
			});

			return {
				prepared: preparedResponse,
				signerAddress,
				signedTransactions,
				...(transactions.length === 1 ? { txHash: txHashes[0] } : { txHashes }),
				sent,
				...(sent?.nextAction ? { nextAction: sent.nextAction } : {})
			};
		}

		const txIdDisplay = Array.isArray(txIds) ? txIds[0] : txIds;
		return {
			prepared: preparedResponse,
			signerAddress,
			signedTransactions,
			nextAction: 'broadcast-and-reconcile',
			message: `Signed locally for client-broadcast mode. Broadcast the signed transaction via your RPC node, then reconcile with: brickken tx send --tx-id ${txIdDisplay} --tx-hash <txHash>`
		};
	}

	if (!config.privateKey) {
		throw new Error(
			'A private key is required to execute. Set BKN_PRIVATE_KEY or BRICKKEN_PRIVATE_KEY.'
		);
	}

	if (executionMode === 'brickken-relayed') {
		const relayedTransactions = transactions.map((tx: any) => ({
			to: tx.to,
			data: tx.data,
			value: '0x0'
		}));
		const sent = await requestJson<any>(config, {
			method: 'POST',
			path: '/send-transactions',
			data: { txId: preparedResponse.txId, transactions: relayedTransactions }
		});
		return {
			prepared: preparedResponse,
			sent,
			...(sent?.nextAction ? { nextAction: sent.nextAction } : {})
		};
	}

	const { signerAddress, signedTransactions } = await signTransactionsLocally(
		transactions,
		config.privateKey,
		getExpectedSignerAddress(preparedBody)
	);

	const sendBody =
		transactions.length === 1
			? {
					txId: txIds,
					signedTransactions: signedTransactions[0]
			  }
			: {
					txId: txIds,
					signedTransactions
			  };

	const sent = await requestJson<any>(config, {
		method: 'POST',
		path: '/send-transactions',
		apiKeyOrX402Auth: true,
		data: sendBody
	});

	return {
		prepared: preparedResponse,
		signerAddress,
		signedTransactions,
		sent,
		...(sent?.nextAction ? { nextAction: sent.nextAction } : {})
	};
}
