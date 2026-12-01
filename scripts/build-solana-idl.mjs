// Generate with Anchor's maintained library on stable Rust. The Anchor 0.30 CLI
// forces a removed nightly SourceFile API; no registry patches are needed here.
import { spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
const root = fileURLToPath(new URL('../', import.meta.url))
const output = new URL('../src/idl/pentacles_solana.json', import.meta.url)
if (process.argv.slice(2).some(arg => arg !== '--check')) throw new Error('Usage: node scripts/build-solana-idl.mjs [--check]')
const result = spawnSync('cargo', ['run', '--locked', '--quiet', '--manifest-path', 'tools/solana-idl/Cargo.toml', '--', 'programs/pentacles-solana'], {
  cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], maxBuffer: 8 * 1024 * 1024,
})
if (result.error) throw result.error
if (result.status !== 0) process.exit(result.status || 1)
const idl = JSON.parse(result.stdout)
if (idl.address !== '7MPHZUmxFcLQiqmhnfvgVtTsMRu7jHdmGzjZbKbECE5R') throw new Error('Unexpected IDL program address')
const text = JSON.stringify(idl, null, 2) + '\n'
if (process.argv.includes('--check')) {
  if (readFileSync(output, 'utf8') !== text) throw new Error('Solana IDL drift; run bun run gen:solana')
  console.log('Solana IDL matches the compiled program')
} else {
  writeFileSync(output, text)
  console.log('Generated src/idl/pentacles_solana.json')
}
