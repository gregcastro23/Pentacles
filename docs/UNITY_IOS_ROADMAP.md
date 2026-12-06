# Apple roadmap for the Pentacles Unity client

**Deferred · iPhone first · Start date TBD.** The first deliverable is a development-signed build that opens the Pentacles AR sky on a physical iPhone against staging. Revisit scheduling when the first Android APK has a device report. That report will help distinguish shared client defects from ARKit or signing issues. [Android build tracker](UNITY_BUILD_TRACKER.md)

## Starting point

Reuse `unity/`, its asset GUIDs, `Launch.unity`, onboarding, GPS fallback, sky renderer, and the SpacetimeDB 2.10 bindings. The C# rehearsal already exercises registration, token resume, and both caller-private Oracle views. The current manifest includes ARCore. In `PentaclesLaunch`, the AR session and tracked camera sit inside an Android compilation guard, so an iOS player would take the fixed-camera preview path. The heading correction also uses Android sensors. These are the first porting tasks. [Launch bootstrap](../unity/Assets/Scripts/PentaclesLaunch.cs) · [North alignment](../unity/Assets/Scripts/NorthAlignment.cs) · [Verified C# rehearsal](https://github.com/gregcastro23/Pentacles/actions/runs/47537825684/job/145729120195)

## Milestones

| Milestone | Proposed owner | Done when |
| --- | --- | --- |
| 1. Choose the device and toolchain | Build maintainer and Apple account owner | Record an ARKit-capable iPhone and iOS version, a Mac with an activated Unity Editor and iOS Build Support, a compatible Xcode and SDK, a signing team and bundle ID, and a device-reachable staging database. Recheck supported versions at kickoff. |
| 2. Bring up the shared scene | Unity client maintainer | Enable the Apple ARKit XR Plug-in for iOS. Start from ARKit 6.3.5 to match the host’s AR Foundation pin. Enable the shared AR session, camera background and pose bindings on iPhone. Keep Android-specific sensor and permission code behind its platform guard. Pass Unity’s iOS project validation and export the launch scene to Xcode. |
| 3. Run a signed build | Build maintainer | Xcode builds the ARM64 IL2CPP player, signs it, and installs it on the selected phone. Apply the staging profile to the iOS build copy of the scene and confirm the device connects to that database over `wss://`. The existing `127.0.0.1` profile points back to the handset. Record the source SHA, Unity and Xcode versions, bundle ID, build number, signing method, and build log or artifact path. |
| 4. Verify the sky and gameplay | Device tester | Record the device checks below against that same build. Attach each failure to the build number with reproduction steps. The first iPhone milestone closes when the signed build passes on the phone. |

Unity exports an Xcode project and Xcode builds the application. Use the project’s current Unity pin, `6000.3.30f1`, as the starting point for toolchain selection. [Unity iOS build process](https://docs.unity3d.com/6000.3/Documentation/Manual/iphone-BuildProcess.html) · [Apple ARKit XR Plug-in](https://docs.unity3d.com/Packages/com.unity.xr.arkit@6.3/manual/index.html)

## First device report

- **Camera and location.** Supply `NSCameraUsageDescription` and `NSLocationWhenInUseUsageDescription`. Verify when each prompt appears, what the player sees after denying it, and how the sky behaves with approximate location or the existing GPS fallback. [Camera usage](https://developer.apple.com/documentation/bundleresources/information-property-list/nscamerausagedescription) · [Foreground location usage](https://developer.apple.com/documentation/bundleresources/information-property-list/nslocationwheninuseusagedescription)
- **Tracking and north.** Evaluate ARKit heading alignment against the renderer’s assumption that world +Z is true north. Compare with a known bearing, turn and walk while keeping a visible star in view, then background and resume the app. Record whether the stars and zone outlines stay aligned or recover after tracking loss. [ARKit session alignment API](https://docs.unity3d.com/Packages/com.unity.xr.arkit@6.3/api/UnityEngine.XR.ARKit.ARKitSessionSubsystem.html)
- **Connected play.** Register a player, select a faction, relaunch into that identity, and tap a star. Send a staging Oracle question and verify that a second identity cannot see the first player’s request or reply.

## Later distribution decision

After the device report, the Apple account owner can choose whether to open an internal TestFlight beta. If approved, confirm Apple Developer Program and App Store Connect access, archive the tested revision, then record the processed build number, tester group, and feedback owner. [Apple membership comparison](https://developer.apple.com/support/compare-memberships/) · [TestFlight](https://developer.apple.com/testflight/)
