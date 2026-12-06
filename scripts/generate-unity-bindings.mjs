import { execFileSync } from 'node:child_process';
import { join } from 'node:path';

const cli = Bun.which('spacetime');
if (!cli) throw new Error('Install SpacetimeDB CLI 2.10.0 to generate Unity bindings.');

const targetDir = process.env.CARGO_TARGET_DIR || 'server/target';
const target = 'wasm32-unknown-unknown';
execFileSync('cargo', [
  'build', '--locked', '--release', '--manifest-path', 'server/Cargo.toml',
  '--target', target, '--target-dir', targetDir,
], { stdio: 'inherit' });

// CLI 2.10 runs dotnet format when available. Only isolate the generator's
// tool search after compilation so SDK installations cannot change the output.
// Not PATH='': an empty entry searches the working directory, so ./dotnet would run.
execFileSync(cli, [
  'generate', '--lang', 'csharp', '--no-config', '-y',
  '--bin-path', join(targetDir, target, 'release', 'pentacles_server.wasm'),
  '--out-dir', 'unity/Assets/Autogen',
], { stdio: 'inherit', env: { ...process.env, PATH: '/nonexistent-spacetime-codegen-path' } });
