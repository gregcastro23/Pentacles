import { fileURLToPath } from 'node:url'
import { expect } from 'bun:test'
export function runIsolatedSuite(name: string) {
  const path = fileURLToPath(new URL(`../fixtures/${name}.fixture.ts`, import.meta.url))
  const result = Bun.spawnSync([process.execPath, '--no-env-file', 'test', path], { stdout: 'pipe', stderr: 'pipe', timeout: 25_000 })
  if (result.exitCode !== 0) throw new Error(result.stdout.toString() + result.stderr.toString())
  // These are complete child suites, not skipped tests. Keep their counts visible.
  const summary = result.stderr.toString().match(/\d+ pass[\s\S]*?Ran .*?\n/)
  if (summary) console.log(`[${name}] ${summary[0].trim()}`)
  expect(result.exitCode).toBe(0)
}
