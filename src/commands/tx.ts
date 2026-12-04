import { Command } from 'commander';
import { prepareBodyForMethod } from '../internal/core';
import {
	collectValues,
	runDirectJsonCommand,
	runInfoCommand,
	runLocalSigningCommand,
	runPrepareCommand,
	withExecuteOption,
	withExecutionModeOption,
	withFileOption
} from './shared';

export function registerTxCommands(program: Command): void {
	const tx = program.command('tx').description('Access raw Brickken API transaction flows with API key or x402');

	withExecuteOption(
		withExecutionModeOption(
			withFileOption(
				tx.command('prepare')
					.description('Prepare raw Brickken transactions, or execute them with --execute')
					.requiredOption('--method <method>', 'Brickken transaction method')
					.option('--chain <chain>', 'Chain identifier')
					.option('--signer-address <address>', 'Signer wallet address')
			)
		)
	).action(async (options, command) => {
		await runPrepareCommand({
			command,
			options,
			label: 'Transaction prepare',
			mapInput: (input) => prepareBodyForMethod(options.method, input)
		});
	});

	withFileOption(
		tx.command('sign')
			.description('Sign a transaction locally with the configured private key')
	).action(async (options, command) => {
		await runLocalSigningCommand({
			command,
			options,
			label: 'Transaction sign'
		});
	});

	withFileOption(
		tx.command('send')
			.description('Send signed transactions or reconcile client-broadcast tx hashes with Brickken API')
			.option('--tx-id <value>', 'Prepared transaction ID', collectValues, [])
			.option('--signed-tx <value>', 'Signed transaction hex', collectValues, [])
			.option('--tx-hash <hash>', 'Already-broadcast blockchain transaction hash for client-broadcast reconciliation')
	).action(async (options, command) => {
		await runDirectJsonCommand({
			command,
			options,
			label: 'Transaction send',
			path: '/send-transactions',
			resolveAuth: data => ({
				// Signed and client-broadcast transactions use an API key when configured;
				// relayed calls carry unsigned call data and must use x402 instead.
				apiKeyOrX402Auth: !data.transactions
			}),
			mapInput: (input) => {
				const txIds = input.txId;
				const signedTransactions = input.signedTx || input.signedTransactions;
				const txHash = input.txHash || input.hash;

				if (input.transactions) {
					return {
						txId: Array.isArray(input.txId) ? input.txId[0] : input.txId,
						transactions: input.transactions
					};
				}

				if (txHash !== undefined) {
					if (signedTransactions !== undefined) {
						throw new Error('Provide either --tx-hash (client-broadcast) or --signed-tx (client-signed), not both');
					}

					return {
						txId: Array.isArray(txIds) && txIds.length === 1 ? txIds[0] : txIds,
						txHash
					};
				}

				if (Array.isArray(txIds) && txIds.length === 1 && Array.isArray(signedTransactions) && signedTransactions.length === 1) {
					return {
						txId: txIds[0],
						signedTransactions: signedTransactions[0]
					};
				}

				return {
					txId: txIds,
					signedTransactions
				};
			}
		});
	});

	tx.command('status')
		.description('Get transaction status')
		.option('--hash <hash>', 'Actual blockchain transaction hash')
		.option('--tx-hash <hash>', 'Alias for --hash')
		.option('--tx-id <txId>', 'Prepared transaction ID')
		.action(async (options, command) => {
			if (!options.hash && !options.txHash && !options.txId) {
				throw new Error('At least one of --hash, --tx-hash, or --tx-id is required for tx status');
			}

			await runInfoCommand({
				command,
				options,
				label: 'Transaction status',
				path: '/get-transaction-status',
				supportsX402: true,
				buildQuery: (input) => ({
					hash: input.hash || input.txHash,
					txId: input.txId
				})
			});
		});

}
