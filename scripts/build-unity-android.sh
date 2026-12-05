#!/usr/bin/env bash
set -euo pipefail
repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
profile="${1:-local}"
case "$profile" in local|staging|production) ;; *) echo 'Usage: build-unity-android.sh [local|staging|production]' >&2; exit 2;; esac
build_dir="$repo_root/unity/Builds/android-$profile"
mkdir -p "$build_dir"
rm -f "$build_dir/Pentacles.apk" # never retain a previous APK beside a failed build record
commit="$(git -C "$repo_root" rev-parse HEAD)"
if [[ -n "$(git -C "$repo_root" status --porcelain -- unity scripts/build-unity-android.sh)" ]]; then commit="$commit-dirty"; fi
editor_version="$(sed -n 's/^m_EditorVersion: //p' "$repo_root/unity/ProjectSettings/ProjectVersion.txt")"
unity_editor="${UNITY_EDITOR:-/Applications/Unity/Hub/Editor/$editor_version/Unity.app/Contents/MacOS/Unity}"
# Seed an honest record even when the Editor cannot start or compile the build method.
python3 - "$build_dir/build-result.json" "$commit" "$editor_version" "$profile" <<'PY'
import json,sys,datetime
with open(sys.argv[1], 'w') as f:
    json.dump(dict(commit=sys.argv[2],unityVersion=sys.argv[3],target='Android',environment=sys.argv[4],
        result='NotStarted',artifactPath=None,completedUtc=datetime.datetime.now(datetime.timezone.utc).isoformat()),f,indent=2)
    f.write('\n')
PY
if [[ ! -x "$unity_editor" ]]; then
  echo "Unity $editor_version is unavailable: $unity_editor" | tee "$build_dir/build.log" >&2
  echo 'Set UNITY_EDITOR to a licensed Editor with Android Build Support (SDK, NDK, OpenJDK).' >&2
  exit 3
fi
node "$repo_root/scripts/unity-assets.mjs"
set +e
"$unity_editor" -batchmode -nographics -quit -projectPath "$repo_root/unity" \
  -buildTarget Android -executeMethod Pentacles.Editor.AndroidBuild.Build \
  -pentaclesEnvironment "$profile" -pentaclesOutput "$build_dir/Pentacles.apk" \
  -pentaclesCommit "$commit" -logFile "$build_dir/build.log"
status=$?
set -e
python3 - "$build_dir/build-result.json" "$status" <<'PY'
import json,sys,datetime
p=sys.argv[1]
r=json.load(open(p))
if r['result']=='NotStarted':
    r.update(result='FailedBeforeBuild',error='Unity did not reach the build method; see build.log.',
        editorExitCode=int(sys.argv[2]),completedUtc=datetime.datetime.now(datetime.timezone.utc).isoformat())
    open(p,'w').write(json.dumps(r,indent=2)+'\n')
if r['result']!='Succeeded': sys.exit(1)
PY
if [[ "$status" -ne 0 ]]; then exit "$status"; fi
test -s "$build_dir/Pentacles.apk"
echo "APK and build record: $build_dir"
