import { expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { StandardMerkleTree } from '@openzeppelin/merkle-tree'
import { ASOL_PROGRAM_ID } from '../src/web3/chains.js'
import { buildStarActivationTree, activationManifest, catalogIds } from '../scripts/star-activation-tree.mjs'
import { decodeAsolConfig, inspectSolanaReadiness } from '../scripts/inspect-solana-readiness.mjs'

test('standard uint32 leaf matches the Rust pin and proves every star deterministically', () => {
  expect(buildStarActivationTree([677]).root).toBe('0x3faa6d4015e2c725ac8e804470bee904ec1855a333dafaf3fbf6e06fdf3e94a2')
  const tree = buildStarActivationTree([32349, 677, 11767])
  expect(tree.root).toBe(buildStarActivationTree([11767, 32349, 677]).root)
  const manifest = activationManifest(tree)
  expect(manifest.count).toBe(3)
  for (const star of manifest.stars) {
    expect(StandardMerkleTree.verify(manifest.root, ['uint32'], [star.starId], star.proof)).toBe(true)
    expect(StandardMerkleTree.verify(manifest.root, ['uint32'], [star.starId + 1], star.proof)).toBe(false)
  }
  expect(StandardMerkleTree.load(manifest.tree).root).toBe(manifest.root)
})
test('activation set rejects ambiguous and out-of-range IDs', () => {
  for (const rows of [[], [1, 1], [-1], [0], [1.1], [2 ** 32], ['677'], [{ hip_id: null }]]) {
    expect(() => buildStarActivationTree(rows)).toThrow()
  }
  expect(buildStarActivationTree([{ hip_id: 677 }]).root).toBe(buildStarActivationTree([677]).root)
})
test('shipped catalog builds unique proofs without evaluating JavaScript', () => {
  const ids = catalogIds(readFileSync(new URL('../public/star-catalog.js', import.meta.url), 'utf8'))
  expect(ids.length).toBeGreaterThan(8000)
  const manifest = activationManifest(buildStarActivationTree(ids))
  expect(manifest.stars.length).toBe(ids.length)
  for (const star of manifest.stars) expect(StandardMerkleTree.verify(manifest.root, ['uint32'], [star.starId], star.proof)).toBe(true)
  expect(() => catalogIds('throw new Error("must not execute")')).toThrow()
}, 30_000)
test('config reader validates owner, discriminator, version and cluster before decoding', async () => {
  const data = Buffer.alloc(140)
  createHash('sha256').update('account:ProgramConfig').digest().copy(data, 0, 0, 8)
  data[8] = 1; data.fill(7, 105, 137); data[138] = 1
  const account = { owner: ASOL_PROGRAM_ID, data }
  expect(decodeAsolConfig(account).clusterDomain).toBe('07'.repeat(32))
  expect(decodeAsolConfig(account).pauseRedemptions).toBe(true)
  expect(() => decodeAsolConfig({ ...account, data: data.subarray(0, 139) })).toThrow()
  const bad = Buffer.from(data); bad[8] = 2
  expect(() => decodeAsolConfig({ ...account, data: bad })).toThrow()
  expect(() => decodeAsolConfig({ ...account, owner: { equals: () => false } })).toThrow()
  let reads = 0
  await expect(inspectSolanaReadiness({ getGenesisHash: async () => 'wrong', getMultipleAccountsInfo: async () => { reads++; return [] } }, 'solana:devnet')).rejects.toThrow('genesis')
  expect(reads).toBe(0)
})
