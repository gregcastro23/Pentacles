# Unity Android host

For the last attempted commit, CI evidence, and device validation status, see the
[Unity Android build tracker](UNITY_BUILD_TRACKER.md).

## What was recovered

Inspected the requested checkout at `105b991543428d910d14411f4b0453fb929cf5d2`
and PR #79 at `f5e4d950d87f8c857741a92bbaa95f213986c5c7` on December 4, 2026.
The local Unity tree contained 185 indexed files, no untracked or ignored Unity
files, and no scenes, prefabs, `.meta` files, package manifests or ProjectSettings.
Its handwritten scripts were iCloud `dataless` placeholders; content reads and a
full working-tree diff stalled. Local content was not overwritten or discarded.
The index-to-PR comparison found only the connection and Oracle panel changed
outside generated bindings. No Unity host assets appeared in the PR's ancestor
history, back to the original client commit `c9d4106`.

All 26 existing handwritten scripts are moved, not copied, to `Assets/Scripts`.
The chart calculator, GPS fallback, sky projection, onboarding, card/battle/duel
panels, Oracle advisor and codex are reused. All refreshed generated C# remains
in `Assets/Autogen`. No existing GUIDs or serialized references were found to
migrate. New assets and scripts now have committed stable GUIDs. The SDK 2.10 index base classes reject enum generic keys. After generation,
`scripts/patch-unity-bindings.mjs` maps the three affected in-memory indexes
to integer keys while preserving their enum-typed `Find` and `Filter` methods.
The wire schema and the server indexes match #79. The metadata
helper never replaces existing GUIDs; `gen:unity` adds metadata for new files and
fails on orphan/duplicate metadata so removals can be reviewed deliberately.

## Reproduce the binding check

Start from a clean checkout with SpacetimeDB CLI 2.10.0, Bun, Node.js and
stable Rust with the `wasm32-unknown-unknown` target. Run from the repository
root. Both commands regenerate files in place.

```bash
bun run gen
bun run gen:unity
git status --short --untracked-files=all -- src/module_bindings unity/Assets/Autogen unity/Assets/Autogen.meta
```

A synchronized checkout prints no paths in the last step. The Web client
includes private definitions. Unity uses the public schema. The C# generator
builds the locked Rust module first, then runs the CLI without optional
formatters on its search path. CLI 2.10.0 can print `Could not format generated
files` when it skips `dotnet format`. Check for successful generation and
metadata validation before reviewing the diff.

[SpacetimeDB Codegen](../.github/workflows/spacetimedb-codegen.yml) checks
every pull request, pushes to main and manual runs. A mismatch fails the
job and lists changed, removed and newly generated paths. Review the files
and their Unity metadata together before committing.

## Host and dependency choices

| Item | Pin / setting |
| --- | --- |
| Editor | Unity **6000.3.30f1**, revision `2fdaaa454674` |
| Player target | **Android ARM64 APK**, IL2CPP, .NET Standard 2.1 |
| Graphics | Built-in render pipeline, OpenGL ES 3, portrait |
| Android minimum | API 26; target SDK from installed Unity Android tools |
| AR Foundation / ARCore | **6.3.5**; ARCore required, depth optional |
| XR Management / Core Utils | **4.5.4** / **2.5.1** |
| Input / UI | Input System **1.17.0**, uGUI **2.0.0** |
| SpacetimeDB SDK | **2.10.0**, git commit `33ac3e97b9d1461414a8918a5fceb32c1f56c428` |
| SpacetimeDB generator | CLI **2.10.0** |

The Editor release and package pins were checked against Unity's official
release/package registries. [Unity 6.3 release notes](https://unity.com/releases/editor/whats-new/6000.3.30f1)
and [AR Foundation setup](https://docs.unity3d.com/Packages/com.unity.xr.arfoundation@6.3/manual/project-setup/install-arfoundation.html)
describe the host versions. The [SpacetimeDB Unity SDK](https://github.com/clockworklabs/com.clockworklabs.spacetimedbsdk/tree/v2.10.0)
includes the BSATN runtime and source generator; no hand-copied SDK DLLs or NuGet
importer are needed. The manifest lists modules used by the UI, runtime-created
spheres, permissions and serialization. `Packages/packages-lock.json` and the
full set of `ProjectSettings` files come from the first 6000.3.30f1 import, and
every locked package matches its manifest pin. Per-user XR Simulation
preferences and the Android CMake staging folder `.utmp` stay untracked.

`Launch.unity` references `PentaclesLaunch` and a real unlit sky material/shader.
It composes the existing programmatic UI and connects onboarding to the hidden
sky root. Android gets an XR Origin, a camera driven by AR Foundation's standard
handheld pose bindings, an AR session, camera background and ARCore loader.
Editor Play mode gets a north-facing sky preview. The sky, location reporting
and gameplay start after registration, or after a returning player's subscribed
row arrives. The star field and zone outlines share a north-aligned frame that
follows camera translation each frame. Catalogue positions are updated once per
second, and the launch material is shared across stars.

Android shows one runtime-permission request at a time. When onboarding opens the
sky, the client requests any missing camera and location permissions together.
The AR session starts after the permission callback. North alignment reads the
rotation-vector sensor through the Input System and adds Android's magnetic
declination. The legacy `Input.compass` is not used: it reads 0 when Active
Input Handling is the Input System package, and it measures the top of the
screen, which has no stable heading while the phone is held up at the sky. The
EventSystem and sky taps also use the Input System. Permission prompts, north
alignment and AR tracking still need device verification, including denied
permissions and loss of tracking.

The Oracle panel reads `MyOracleRequest` and `MyOracleReply`. The generated
subscription includes the caller-filtered views; no raw Oracle table handles are
present. Tokens are keyed by host/database so local testing does not reuse a
production session. The production build can reuse an existing Maincloud token saved by the previous
bootstrap when the installation shares its preference store.

## Shortest route to the first APK

The selected target is an Android device-validation APK. A maintainer with a Unity
license can use the hosted CI route below or build on a licensed workstation.

1. Install [Unity Hub](https://unity.com/download) on the development machine,
   sign in, and activate the appropriate Unity license for the account.
2. Install **6000.3.30f1** with **Android Build Support**, **Android SDK & NDK
   Tools**, and **OpenJDK**. A paid build service is not required for this local
   path. Licensing eligibility/activation belongs to the account owner.
3. Add this checkout's `unity/` directory in Hub. Allow package resolution and
   compilation to finish. Open `Assets/Scenes/Launch.unity`.
4. Run the command below. Fix any import/compiler/IL2CPP/Gradle failures, commit
   the Editor-resolved package lock, and attach the actual APK and build record.

```bash
# From the repository root. Default macOS Hub path is detected automatically.
export UNITY_EDITOR="/Applications/Unity/Hub/Editor/6000.3.30f1/Unity.app/Contents/MacOS/Unity"
bun run check:unity
bun run build:unity:android local
```

Outputs are `unity/Builds/android-local/Pentacles.apk`, `build.log`, and
`build-result.json`. The record contains the source commit, Unity version, target,
environment, result, output path, timestamp and build summary. A missing Editor
exits 3 with `NotStarted`; import/licensing/compiler failure before the build
method is `FailedBeforeBuild`. Neither counts as a successful player build.
Build directories and credentials are ignored. APKs use the development/debug
keystore, including production-target validation builds; this is not Play Store
signing or publication.

## C# client rehearsal

The PR's `csharp-client` job compiles the 251 generated C# files, chart
calculator, and celestial math against the published 2.10.0 SDK. The rehearsal
starts a loopback server with a fresh signing key, publishes the Rust module,
and exercises registration, token resume and caller-private Oracle updates.
The publishing identity supplies a synthetic reply. Two ordinary identities
check both live updates and fresh subscription snapshots. This runs on .NET 8.

To reproduce it with .NET 8, Rust's `wasm32-unknown-unknown` target, OpenSSL,
Python 3 and SpacetimeDB standalone 2.10.0 installed, run:

```bash
SPACETIMEDB_STANDALONE=/path/to/spacetimedb-standalone bash scripts/check-unity-client.sh
```

## Local and staging runtime checks

Use a fresh local database, never a production deployment, for runtime validation:

```bash
# Terminal 1: SpacetimeDB 2.10.0, fresh ephemeral instance.
spacetime start --listen-addr 127.0.0.1:3000 --in-memory --non-interactive

# Terminal 2, repository root: publish only to the explicit loopback URL.
spacetime publish --server http://127.0.0.1:3000 --module-path server --no-config pentacles-local
bun run gen:unity

# Android device attached by USB with developer mode enabled.
adb reverse tcp:3000 tcp:3000
adb install -r unity/Builds/android-local/Pentacles.apk
adb shell am start -n com.cookingwithcastro.pentacles/com.unity3d.player.UnityPlayerActivity
adb logcat -s Unity
```

Check subscription success, new-player onboarding, restart/resume, camera and
location permission flows, north alignment, star rendering/tapping, and the
Oracle panel. A reply requires a local/staging Oracle worker or a locally answered
request. The [ledger refresh record](LEDGER_UNITY_REFRESH.md) documents the
restored-staging and private-view rehearsals.

For an existing staging database, set `PENTACLES_SERVER_URI=wss://...` and
`PENTACLES_DATABASE=<staging-name>`, then run `bun run build:unity:android staging`.
Staging rejects `asol`. The launch scene stays local on disk; the build scene
processor writes the selected target only into the build copy.

`bun run build:unity:android production` selects
`wss://maincloud.spacetimedb.com` / **`asol`** regardless of staging environment
variables. This builds an APK only. Do not launch it for rehearsal. Production
deployment, mainnet settlement and traffic changes remain with the release train.

## CI route

On relevant pull requests the **Unity Android** workflow runs `source-checks`
and `csharp-client`. The first checks assets and serialized references. The
second compiles the generated bindings and exercises the local Rust module.
After both pass, a tag matching `unity-android-check-*` runs the hosted Android
player job on that commit using the loopback profile. The manual dispatch uses
a licensed self-hosted runner. [Workflow](../.github/workflows/unity.yml)

1. Configure the account's Unity activation method using GitHub Actions repository
   secrets. The workflow accepts `UNITY_EMAIL` and `UNITY_PASSWORD` together with
   either `UNITY_LICENSE` or `UNITY_SERIAL`. Choose the method applicable to the
   license. [GameCI activation instructions](https://game.ci/docs/github/activation/)
2. From the reviewed commit, run the commands below. If the activation check
   already ran for this commit, use **Re-run failed jobs** on that run after
   configuring the secrets. This preserves the original SHA.
3. On success, download `pentacles-android-<commit>`. It contains
   `Builds/hosted/Android/Pentacles.apk`, the SHA-256 checksum, the JSON build
   record, and the Editor-resolved `Packages/packages-lock.json` when present.
   Commit the verified lock and use the local-device checks above on that APK.
   The Unity console and build diagnostics are in the workflow job log.

```bash
check_tag="unity-android-check-$(git rev-parse --short HEAD)"
git tag "$check_tag" HEAD
git push origin "refs/tags/$check_tag"
```

The hosted job pins the GameCI builder and the Linux Android Editor image.
It verifies the APK archive, the ARM64 IL2CPP library, and the commit, profile,
Editor version and result in the build record before uploading the artifact.

A licensed self-hosted runner labelled `self-hosted, unity-android` can use the
manual workflow after it reaches the default branch. Set repository variable
`UNITY_EDITOR` to its Editor executable. For staging, also set
`PENTACLES_STAGING_URI` and `PENTACLES_STAGING_DATABASE`. The runner needs
Node, Python 3, Git and Android Build Support. The manual workflow uploads the
same files as the workstation shell command.

## Validation record — December 4–5, 2026

- The .NET 8 C# build completed with **zero warnings and zero errors**.
  The Rust module accepted all three factions offered for each of two birth
  charts, one timed and one untimed. A client subscription received 512 stars
  and 11 zones in its initial snapshot. Reconnection restored the same player.
  Two independent players each saw only their own Oracle request and reply,
  including after a fresh subscription. The owner answered via the generated
  C# reducer. [Passing C# rehearsal at `2d01755`](https://github.com/gregcastro23/Pentacles/actions/runs/47537631915/job/145728511120)
- `bun run gen:unity` reproduced the committed bindings including the three
  enum-index adapters. All 301 asset GUIDs and all five source-integrity
  tests passed. Both build scripts passed Bash syntax checks.
- The module passed 141 Rust tests with one ignored. The earlier CLI rehearsal
  accepted all 67 generated subscription queries on a disposable database.
- The local Android build recorded **NotStarted** because the pinned Editor
  is unavailable. The tagged hosted player requires Unity activation. Unity
  project import, compilation of engine-facing scripts, IL2CPP, Gradle and
  on-device validation remain open. Keep #79 draft until a real APK succeeds.
