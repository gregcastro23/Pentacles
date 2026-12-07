import { test, expect } from 'bun:test'
// Isolate from UI suites that mock the wallet singleton globally.
test('wallet binding derives the cluster from CAIP-2 and reaches the reducer', () => {
  for (const cluster of ['devnet', 'mainnet-beta']) {
    const source = `
      import wallet from './src/web3/wallet.js';
      import { Keypair } from '@solana/web3.js';
      import nacl from 'tweetnacl';
      import assert from 'node:assert/strict';
      const key = Keypair.generate(); let called = false;
      wallet.solanaAddress = key.publicKey.toBase58();
      wallet.solanaProvider = { signMessage: async m => { assert.ok(new TextDecoder().decode(m).includes('Cluster: ${cluster}')); return nacl.sign.detached(m, key.secretKey) } };
      await wallet._verifySolanaOwnership({ identity: 'abcd', query: async () => [], callReducer: async (name, args) => { assert.equal(name, 'bind_solana_wallet'); assert.equal(args[0], '${cluster}'); called = true; } });
      assert.ok(called);
    `
    const result = Bun.spawnSync([process.execPath, '--no-env-file', '-e', source], { cwd: process.cwd(), env: { ...process.env, VITE_SOLANA_CLUSTER: cluster }, stdout: 'pipe', stderr: 'pipe' })
    expect({ exit: result.exitCode, errors: result.exitCode ? result.stderr.toString() : '' }).toEqual({ exit: 0, errors: '' })
  }
})
