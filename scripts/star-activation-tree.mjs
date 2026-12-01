import { StandardMerkleTree } from '@openzeppelin/merkle-tree'
import { readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

export function buildStarActivationTree(rows) {
  if (!Array.isArray(rows) || !rows.length) throw new Error('Provide a nonempty array of star_node rows or uint32 IDs')
  const ids = rows.map(row => typeof row === 'number' ? row : row.hip_id ?? row.hipId)
  if (ids.some(id => !Number.isInteger(id) || id <= 0 || id > 0xffffffff)) throw new Error('Every HIP ID must be a positive uint32')
  if (new Set(ids).size !== ids.length) throw new Error('Duplicate HIP IDs are not allowed')
  return StandardMerkleTree.of(ids.sort((a, b) => a - b).map(id => [id]), ['uint32'])
}

export function activationManifest(tree) {
  return { format: 'pentacles-star-activation-v1', root: tree.root, count: tree.length,
    tree: tree.dump(), stars: [...tree.entries()].map(([index, [starId]]) => ({ starId, proof: tree.getProof(index) })) }
}

// The shipped catalog is a JavaScript array of JSON rows. Parse the array as JSON;
// never execute an input file. A live star_node export should be JSON instead.
export function catalogIds(source) {
  const match = source.match(/const STAR_CATALOG = (\[[\s\S]*\]);\s*$/)
  if (!match) throw new Error('Unrecognized shipped star catalog format')
  return JSON.parse(match[1].replace(/,\s*\]$/, ']')).map(row => row[0])
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [input, output, ...extra] = process.argv.slice(2)
  if (!input || !output || extra.length) throw new Error('Usage: node scripts/star-activation-tree.mjs <star-node.json|--catalog> <new-output.json>')
  const rows = input === '--catalog' ? catalogIds(await readFile(new URL('../public/star-catalog.js', import.meta.url), 'utf8')) : JSON.parse(await readFile(input, 'utf8'))
  const manifest = activationManifest(buildStarActivationTree(rows))
  await writeFile(output, JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx' })
  console.log(JSON.stringify({ root: manifest.root, count: manifest.count, output }))
}
