# Unity Android build tracker

**December 5, 2026 · Blocked at Unity activation.** The C# rehearsal passed. The hosted player job stopped before the Editor started and produced no APK. Keep [PR #79](https://github.com/gregcastro23/Pentacles/pull/79) draft until an actual Android player build succeeds. The Unity host is in dependent [PR #82](https://github.com/gregcastro23/Pentacles/pull/82).

| Last attempted player build | Value |
| --- | --- |
| Source commit | [`b026f1de0ddebd888a0d25d9a8a8f6d4a247b6d3`](https://github.com/gregcastro23/Pentacles/commit/b026f1de0ddebd888a0d25d9a8a8f6d4a247b6d3) |
| Tag | `unity-android-check-b026f1d` |
| Editor and target | Unity `6000.3.30f1` (`2fdaaa454674`), Android ARM64 IL2CPP, APK |
| Runtime target | `local` · `ws://127.0.0.1:3000` · `pentacles-local` |

## Build attempts

Append a row for each player attempt and update the candidate table above. A retry of the same tag uses the same commit. If the player code or build inputs change, tag the new commit and link its run. [Tagging instructions](UNITY_ANDROID_HOST.md#ci-route)

| Date (UTC) | Commit | Runner | Result | APK or evidence |
| --- | --- | --- | --- | --- |
| 2026-12-05 | `b026f1d` | Local Mac | `NotStarted` (exit 3). The pinned Editor was unavailable. | Local record in `unity/Builds/android-local/build-result.json` |
| 2026-12-05 | `b026f1d` | GitHub-hosted, attempt 1 | Failed at `Check Unity activation is configured`. No artifact uploaded. | [Tagged run, attempt 1](https://github.com/gregcastro23/Pentacles/actions/runs/47537825684/attempts/1) · [Player job](https://github.com/gregcastro23/Pentacles/actions/runs/47537825684/job/145729542381) |

## Verified on this candidate

| Check | Result | Evidence |
| --- | --- | --- |
| Unity asset and source checks | All 5 passed, including 301 unique asset GUIDs and the launch scene references. | [Source checks](https://github.com/gregcastro23/Pentacles/actions/runs/47537825684/job/145729120016) |
| C# compilation and onboarding | .NET 8 compiled the generated bindings, chart calculator and sky math with zero warnings or errors. The local module accepted all three faction choices for each of the timed and untimed charts. | [C# rehearsal](https://github.com/gregcastro23/Pentacles/actions/runs/47537825684/job/145729120195) |
| Sky subscription, resume and private Oracle | The initial snapshot included 512 stars and 11 zones. A saved token restored the same player. Two identities each saw only their own request and reply, live and after reconnect. | [Loopback rehearsal log](https://github.com/gregcastro23/Pentacles/actions/runs/47537825684/job/145729120195) |

## Open work

1. **Repository owner — activate the hosted Editor.** Configure the Unity Actions secrets for the account's license, then select **Re-run failed jobs** on the tagged run. [Activation instructions](UNITY_ANDROID_HOST.md#ci-route) · [Run to retry](https://github.com/gregcastro23/Pentacles/actions/runs/47537825684)
2. **Build maintainer — record the first APK.** When the player job succeeds, append its result above with the full source SHA, actual Editor version, target and profile, run/attempt URL, APK artifact link or path, and SHA-256. Verify the ARM64 library and the matching `Succeeded` entry in `build-result.json`. Retain the build log and commit the Editor-resolved `unity/Packages/packages-lock.json`.
3. **Device tester — validate that APK.** Install it on an ARCore-capable Android device against local or staging. Append the device model, Android version, APK SHA-256, date, and pass/fail observations below. Record any failure with a reproducible step or log excerpt. [Device setup and commands](UNITY_ANDROID_HOST.md#local-and-staging-runtime-checks)

## Device validation

| Check | Status | Observation to record |
| --- | --- | --- |
| Onboarding and resume | Pending APK | Create a player, restart, and confirm the same player returns. |
| Camera and GPS permissions | Pending APK | Check grant and denial paths and the location fallback. |
| AR sky | Pending APK | Check camera background, north alignment, star and zone positions while turning and walking, tracking recovery, and star selection. |
| Private Oracle | Pending APK | Ask and receive a local or staging reply, then confirm that a second identity cannot see the exchange. |

## Future platforms

The [iPhone AR roadmap](UNITY_IOS_ROADMAP.md) tracks the proposed Apple port and first physical-device milestone. Its start date is open.
