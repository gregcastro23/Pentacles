import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { resolve, dirname, extname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = path => readFileSync(resolve(root, path), 'utf8');
const walk = directory => readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
  const path = resolve(directory, entry.name);
  return entry.isDirectory() ? walk(path) : [path];
});
// Only files git would commit: builds regenerate git-ignored per-user XR Simulation preferences.
const committable = new Set(execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', 'unity/Assets'],
  { cwd: root }).toString().split('\0').filter(Boolean).map(path => resolve(root, path)));
const assets = walk(resolve(root, 'unity/Assets')).filter(path => committable.has(path));
const scripts = assets.filter(path => path.endsWith('.cs'));
const handwritten = scripts.filter(path => !path.includes('/Autogen/'));
const guidOf = path => read(`${path}.meta`).match(/^guid: (\w+)$/m)[1];

test('every asset has unique metadata and no handwritten script remains outside Assets', () => {
  execFileSync(process.execPath, ['scripts/unity-assets.mjs'], { cwd: root });
  assert.deepEqual(readdirSync(resolve(root, 'unity')).filter(name => name.endsWith('.cs')), []);
  assert.equal(new Set(handwritten.map(path => basename(path))).size, handwritten.length);
});

test('all serialized scene, material, XR and build references resolve to the pinned assets', () => {
  const byGuid = new Map(assets.filter(path => path.endsWith('.meta')).map(path =>
    [readFileSync(path, 'utf8').match(/^guid: (\w+)$/m)[1], path.slice(0, -5)]));
  // Script GUIDs verified from official XR Management 4.5.4 / ARCore 6.3.5 / AR Foundation 6.3.5 packages.
  const packageScripts = new Set(['d2dc886499c26824283350fa532d087d', 'd236b7d11115f2143951f1e14045df39',
    'f4c3631f5e58749a59194e0cf6baf6d5', '06042c85f885b4d1886f3ca5a1074eca', '9dae4501572e1418791be3e3bf1f7faa',
    '4b7b5809501b54a4192277236edcaf88', // ARCore Runtime/ARCoreRuntimeSettings.cs
    'e2b12afd4d27418a9cfb2823fe2b9ff3']); // AR Foundation Runtime/Simulation/XRSimulationRuntimeSettings.cs
  const serialized = [...assets.filter(path => ['.unity', '.mat', '.asset'].includes(extname(path))),
    resolve(root, 'unity/ProjectSettings/EditorBuildSettings.asset')];
  for (const path of serialized) {
    const text = readFileSync(path, 'utf8');
    const ids = new Set([...text.matchAll(/^--- !u!\d+ &(-?\d+)$/gm)].map(match => match[1]));
    for (const match of text.matchAll(/\{fileID: (-?\d+)(?:, guid: (\w+), type: \d+)?\}/g)) {
      const [, id, guid] = match;
      if (id === '0') continue;
      if (!guid) { assert.ok(ids.has(id), `${path}: missing local object ${id}`); continue; }
      if (packageScripts.has(guid)) { assert.equal(id, '11500000'); continue; }
      const target = byGuid.get(guid);
      assert.ok(target, `${path}: missing GUID ${guid}`);
      if (target.endsWith('.cs')) assert.equal(id, '11500000');
      else if (target.endsWith('.shader')) assert.equal(id, '4800000');
      else assert.match(readFileSync(target, 'utf8'), new RegExp(`^--- !u!\\d+ &${id}$`, 'm'));
    }
  }
  const build = read('unity/ProjectSettings/EditorBuildSettings.asset');
  assert.equal((build.match(/enabled: 1/g) ?? []).length, 1);
  assert.ok(build.includes(guidOf('unity/Assets/Scenes/Launch.unity')));
  assert.match(build, /com\.unity\.xr\.management\.loader_settings:/);
});

test('all client table and reducer references exist in the regenerated public SDK', () => {
  const tableFiles = readdirSync(resolve(root, 'unity/Assets/Autogen/Tables'));
  const reducerFiles = readdirSync(resolve(root, 'unity/Assets/Autogen/Reducers'));
  for (const path of handwritten) {
    const source = readFileSync(path, 'utf8');
    for (const [, name] of source.matchAll(/\.Db\.([A-Z]\w+)/g))
      assert.ok(tableFiles.includes(`${name}.g.cs`), `${path}: missing table ${name}`);
    for (const [, name] of source.matchAll(/\.Reducers\.([A-Z]\w+)\(/g))
      assert.ok(reducerFiles.includes(`${name}.g.cs`), `${path}: missing reducer ${name}`);
  }
  const oracle = read('unity/Assets/Scripts/OraclePanel.cs');
  assert.match(oracle, /Db\.MyOracleRequest\.Iter\(\)/);
  assert.match(oracle, /Db\.MyOracleReply\.RequestId\.Find/);
  for (const name of ['OracleRequest', 'OracleReply'])
    assert.ok(!existsSync(resolve(root, `unity/Assets/Autogen/Tables/${name}.g.cs`)));
});

test('launch defaults to loopback and the production build derives Maincloud asol explicitly', () => {
  const scene = read('unity/Assets/Scenes/Launch.unity');
  assert.match(scene, /serverUri: ws:\/\/127\.0\.0\.1:3000/);
  assert.match(scene, /databaseName: pentacles-local/);
  const conn = read('unity/Assets/Scripts/CelestialPentacleConn.cs');
  assert.match(conn, /ProductionHost = "wss:\/\/maincloud\.spacetimedb\.com"/);
  assert.match(conn, /ProductionDatabase = "asol"/);
  assert.match(conn, /WithDatabaseName\(databaseName\)/);
  assert.match(conn, /void Update\(\) => Conn\?\.FrameTick\(\)/);
  assert.match(read('unity/Assets/Editor/AndroidBuild.cs'), /return \(CelestialPentacleConn\.ProductionHost, CelestialPentacleConn\.ProductionDatabase\)/);
  const manifest = JSON.parse(read('unity/Packages/manifest.json')).dependencies;
  assert.equal(manifest['com.unity.xr.arcore'], manifest['com.unity.xr.arfoundation']);
  assert.match(manifest['com.clockworklabs.spacetimedbsdk'], /#33ac3e97b9d1461414a8918a5fceb32c1f56c428$/);
});

test('Android camera pose, permissions and north alignment use supported paths', () => {
  const launch = read('unity/Assets/Scripts/PentaclesLaunch.cs');
  for (const binding of ['<XRHMD>/centerEyePosition', '<HandheldARInputDevice>/devicePosition',
    '<XRHMD>/centerEyeRotation', '<HandheldARInputDevice>/deviceRotation'])
    assert.ok(launch.includes(`"${binding}"`), `missing AR Foundation pose binding ${binding}`);
  // Android drops a second permission request made while one is open.
  assert.match(read('unity/Assets/Plugins/Android/AndroidManifest.xml'),
    /android:name="unityplayer\.SkipPermissionsDialog" android:value="true"/);
  assert.match(launch, /session\.SetActive\(false\)/);
  assert.match(launch, /yield return DevicePermissions\.Request\(\);\s+session\.SetActive\(true\);/);
  assert.match(read('unity/Assets/Scripts/GpsService.cs'), /yield return DevicePermissions\.Request\(\);/);
  // Input System-only handling: the legacy compass reads 0 on Android, so north comes from the rotation vector.
  assert.match(read('unity/ProjectSettings/ProjectSettings.asset'), /^ {2}activeInputHandler: 1$/m);
  for (const path of handwritten)
    assert.doesNotMatch(readFileSync(path, 'utf8'), /Input\.compass\./, `${path} reads the legacy compass`);
  assert.match(read('unity/Assets/Scripts/NorthAlignment.cs'), /GetDevice<AndroidRotationVector>\(\)/);
});

test('committed Unity settings hold no keys, account IDs or package trust overrides', () => {
  const arcore = read('unity/Assets/XR/Resources/ARCoreRuntimeSettings.asset');
  assert.match(arcore, /^  m_EnableCloudAnchors: 0$/m);
  assert.match(arcore, /^  m_ApiKey: ?$/m, 'ARCore API keys must not be committed to this public repository');
  const player = read('unity/ProjectSettings/ProjectSettings.asset');
  for (const key of ['cloudProjectId', 'projectName', 'organizationId'])
    assert.match(player, new RegExp(`^  ${key}: ?$`, 'm'), `${key} must stay empty`);
  // Local builds allow plain ws:// to loopback; AndroidBuild restores this after staging and production builds.
  assert.match(player, /^  insecureHttpOption: 1$/m);
  // Unity's default trust policy (m_PolicyLevel 0, m_TrustDisabled 0), as the Editor obfuscates it.
  assert.equal(read('unity/ProjectSettings/PackageManager.policy').trim(),
    'R1JEXQNfDxhSVGNcRhJfDlYORFBpXG42VgkLVhh6VEJRWwwUUjkLPWNCQEpAJV8SWVYIBAcLEVYzXFsDVgUIA1FRVFBVBVIHU1ZUClAEUlRcBlMDBVJSVQk=');
});
