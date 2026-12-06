# Unity Android build tracker

**December 6, 2026 · Android player build succeeded locally. Device validation is pending.** The pinned Editor built the APK on a local Mac from a clean commit, and its tree stayed clean afterwards. The hosted job still needs the Unity activation secrets. The player-build condition for leaving draft on [PR #79](https://github.com/gregcastro23/Pentacles/pull/79) is met, and the repository owner decides when it does. The Unity host is in dependent [PR #82](https://github.com/gregcastro23/Pentacles/pull/82).

| Latest successful player build | Value |
| --- | --- |
| Source commit | [`5c5c58e67741bf0f52521d275e4b50735577cb24`](https://github.com/gregcastro23/Pentacles/commit/5c5c58e67741bf0f52521d275e4b50735577cb24) |
| Editor and target | Unity `6000.3.30f1` (`2fdaaa454674`), Android ARM64 IL2CPP, APK |
| Runner and command | Local Mac · `bun run build:unity:android local` |
| Runtime target | `local` · `ws://127.0.0.1:3000` · `pentacles-local` (checked in the packaged scene) |
| Result | `Succeeded` · 0 errors · 10 warnings, including three duplicate manifest permissions · 100 s |
| APK | `unity/Builds/android-local/Pentacles.apk` on the build machine only. No CI artifact. · 62,834,202 bytes · SHA-256 `b785666b5285d69b5986158ac271737c8ba12756f0fcea7c84a8c06c06062de6` |

## Build attempts

Append a row for each player attempt and update the candidate table above. A retry of the same tag uses the same commit. If the player code or build inputs change, tag the new commit and link its run. [Tagging instructions](UNITY_ANDROID_HOST.md#ci-route)

| Date (UTC) | Commit | Runner | Result | APK or evidence |
| --- | --- | --- | --- | --- |
| 2026-12-05 | `b026f1d` | Local Mac | `NotStarted` (exit 3). The pinned Editor was unavailable. | Local record in `unity/Builds/android-local/build-result.json` |
| 2026-12-05 | `b026f1d` | GitHub-hosted, attempt 1 | Failed at `Check Unity activation is configured`. No artifact uploaded. | [Tagged run, attempt 1](https://github.com/gregcastro23/Pentacles/actions/runs/47537825684/attempts/1) · [Player job](https://github.com/gregcastro23/Pentacles/actions/runs/47537825684/job/145729542381) |
| 2026-12-06 | `6e27384` | Local Mac | `Succeeded` (0 errors, 225 s). This was the project's first import, which created the settings and package lock committed later in `a5e4662`. Superseded. | SHA-256 `35746ea7be691b6cab39bca1858c611907250af53f6c6ee1f69015a185abc040` |
| 2026-12-06 | `5c5c58e` | Local Mac, `local` | `Succeeded` (0 errors, 100 s). The tree was clean before and after the build. | `unity/Builds/android-local/Pentacles.apk` · SHA-256 `b785666b5285d69b5986158ac271737c8ba12756f0fcea7c84a8c06c06062de6` |
| 2026-12-06 | `5c5c58e` | Local Mac, `production` | `Succeeded` (0 errors, 109 s). Build only: it targets Maincloud `asol` and was not launched. `ProjectSettings.asset` stayed unchanged. | `unity/Builds/android-production/Pentacles.apk` · SHA-256 `c434d9278fafb8366fbbbc22e47f42859ec17e0483d63dc358acbcc14b001f4b` |

## Verified on this candidate

| Check | Result | Evidence |
| --- | --- | --- |
| Unity asset and source checks | All 5 passed, including 301 unique asset GUIDs and the launch scene references. | [Source checks](https://github.com/gregcastro23/Pentacles/actions/runs/47537825684/job/145729120016) |
| C# compilation and onboarding | .NET 8 compiled the generated bindings, chart calculator and sky math with zero warnings or errors. The local module accepted all three faction choices for each of the timed and untimed charts. | [C# rehearsal](https://github.com/gregcastro23/Pentacles/actions/runs/47537825684/job/145729120195) |
| Sky subscription, resume and private Oracle | The initial snapshot included 512 stars and 11 zones. A saved token restored the same player. Two identities each saw only their own request and reply, live and after reconnect. | [Loopback rehearsal log](https://github.com/gregcastro23/Pentacles/actions/runs/47537825684/job/145729120195) |

## Open work

1. **Repository owner — activate the hosted Editor (for CI-built APKs).** Local builds work. Configure the Unity Actions secrets for the account's license, then select **Re-run failed jobs** on the tagged run. [Activation instructions](UNITY_ANDROID_HOST.md#ci-route) · [Run to retry](https://github.com/gregcastro23/Pentacles/actions/runs/47537825684)
2. **Build maintainer — done locally.** The first APK is recorded above. The ARM64 IL2CPP library and the `Succeeded` build records were verified. The Editor-resolved `unity/Packages/packages-lock.json` and project settings were committed in `a5e4662`. When the hosted job runs, append its run URL and artifact the same way.
3. **Device tester — validate the `5c5c58e` local APK.** Install it on an ARCore-capable Android device against local or staging. Append the device model, Android version, APK SHA-256, date, and pass/fail observations below. Record any failure with a reproducible step or log excerpt. [Device setup and commands](UNITY_ANDROID_HOST.md#local-and-staging-runtime-checks)

## Device validation

| Check | Status | Observation to record |
| --- | --- | --- |
| Onboarding and resume | Pending device | Create a player, restart, and confirm the same player returns. |
| Camera and GPS permissions | Pending device | Check grant and denial paths and the location fallback. |
| AR sky | Pending device | Check camera background, north alignment, star and zone positions while turning and walking, tracking recovery, and star selection. |
| Private Oracle | Pending device | Ask and receive a local or staging reply, then confirm that a second identity cannot see the exchange. |

## Future platforms

The [iPhone AR roadmap](UNITY_IOS_ROADMAP.md) tracks the proposed Apple port and first physical-device milestone. Its start date is open.
