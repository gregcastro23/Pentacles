#!/usr/bin/env node
// Add metadata only for new assets. Existing GUIDs always survive codegen/moves.
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, extname, resolve, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const root = resolve(repo, 'unity/Assets');
const write = process.argv.includes('--write');
const guids = new Map();
const errors = [];
let assets = 0;

function walk(directory) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const file = resolve(directory, entry.name);
    if (entry.name.endsWith('.meta')) {
      if (!existsSync(file.slice(0, -5))) errors.push(`Orphan metadata: ${relative(repo, file)}`);
      continue;
    }
    if (entry.name.startsWith('.')) continue;
    assets++;
    const meta = `${file}.meta`;
    if (!existsSync(meta) && write) {
      const guid = createHash('sha256').update(`pentacles:${relative(repo, file)}`).digest('hex').slice(0, 32);
      const extension = extname(file);
      const importer = entry.isDirectory() ? 'DefaultImporter' : ({
        '.cs': 'MonoImporter', '.shader': 'ShaderImporter', '.mat': 'NativeFormatImporter',
        '.asset': 'NativeFormatImporter', '.asmdef': 'AssemblyDefinitionImporter',
      }[extension] ?? 'DefaultImporter');
      const detail = extension === '.cs' ? '  serializedVersion: 2\n  defaultReferences: []\n  executionOrder: 0\n'
        : extension === '.mat' ? '  mainObjectFileID: 2100000\n'
        : extension === '.asset' ? '  mainObjectFileID: 11400000\n' : '';
      writeFileSync(meta, `fileFormatVersion: 2\nguid: ${guid}\n${entry.isDirectory() ? 'folderAsset: yes\n' : ''}${importer}:\n  externalObjects: {}\n${detail}  userData:\n  assetBundleName:\n  assetBundleVariant:\n`);
    }
    if (!existsSync(meta)) errors.push(`Missing metadata: ${relative(repo, file)}`);
    else {
      const guid = readFileSync(meta, 'utf8').match(/^guid: ([a-f0-9]{32})$/m)?.[1];
      if (!guid) errors.push(`Invalid GUID: ${relative(repo, meta)}`);
      else if (guids.has(guid)) errors.push(`Duplicate GUID: ${relative(repo, file)} / ${guids.get(guid)}`);
      else guids.set(guid, relative(repo, file));
    }
    if (entry.isDirectory()) walk(file);
  }
}
walk(root);
if (errors.length) { console.error(errors.join('\n')); process.exitCode = 1; }
else console.log(`Unity metadata valid: ${assets} assets with unique, stable GUIDs.`);
