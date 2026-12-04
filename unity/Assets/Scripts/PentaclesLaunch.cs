using UnityEngine;
using UnityEngine.InputSystem;
using UnityEngine.InputSystem.XR;
using UnityEngine.XR.ARFoundation;
using Unity.XR.CoreUtils;

// The one launch scene composes the existing programmatic client. Keep the
// connection alive while onboarding gates the sky, GPS and gameplay panels.
public sealed class PentaclesLaunch : MonoBehaviour
{
    [SerializeField] string serverUri = "ws://127.0.0.1:3000";
    [SerializeField] string databaseName = "pentacles-local";
    [SerializeField] Material skyMaterial;

    public string ServerUri => serverUri;
    public string DatabaseName => databaseName;

    // Also used by the build scene processor; only the build copy is changed.
    public void ConfigureConnection(string uri, string database)
    {
        serverUri = uri;
        databaseName = database;
    }

    void Awake()
    {
        Application.targetFrameRate = 60;
        Screen.sleepTimeout = SleepTimeout.NeverSleep;
        var bootstrap = new GameObject("SpacetimeDB Bootstrap");
        bootstrap.AddComponent<CelestialPentacleConn>().Configure(serverUri, databaseName);
        UIKit.EnsureEventSystem();

        var world = new GameObject("AR Sky and Gameplay");
        world.SetActive(false);
        var rig = new GameObject("XR Origin");
        rig.transform.SetParent(world.transform, false);
        var offset = new GameObject("Camera Offset");
        offset.transform.SetParent(rig.transform, false);
        var cameraObject = new GameObject("AR Camera", typeof(Camera), typeof(AudioListener));
        cameraObject.tag = "MainCamera";
        cameraObject.transform.SetParent(offset.transform, false);
        var camera = cameraObject.GetComponent<Camera>();
        camera.nearClipPlane = 0.1f;
        camera.farClipPlane = 100f;
        camera.clearFlags = CameraClearFlags.SolidColor;
        camera.backgroundColor = new Color(0.015f, 0.02f, 0.04f);
        var origin = rig.AddComponent<XROrigin>();
        origin.Camera = camera;
        origin.CameraFloorOffsetObject = offset;
        origin.RequestedTrackingOriginMode = XROrigin.TrackingOriginMode.Device;

#if UNITY_ANDROID && !UNITY_EDITOR
        var session = new GameObject("AR Session");
        session.transform.SetParent(world.transform, false);
        session.AddComponent<ARSession>();
        session.AddComponent<ARInputManager>();
        cameraObject.AddComponent<ARCameraManager>();
        cameraObject.AddComponent<ARCameraBackground>();
        var pose = cameraObject.AddComponent<TrackedPoseDriver>();
        pose.positionInput = new InputActionProperty(new InputAction("Position", InputActionType.Value,
            "<XRHMD>/centerEyePosition"));
        pose.rotationInput = new InputActionProperty(new InputAction("Rotation", InputActionType.Value,
            "<XRHMD>/centerEyeRotation"));
        pose.trackingStateInput = new InputActionProperty(new InputAction("Tracking State", InputActionType.Value,
            "<XRHMD>/trackingState"));
        rig.AddComponent<NorthAlignment>().Camera = camera.transform;
#else
        // A deterministic north-facing preview; it never claims AR tracking.
        camera.transform.localRotation = Quaternion.Euler(-35, 0, 0);
#endif

        world.AddComponent<GpsService>();
        var sky = world.AddComponent<SkyRenderer>();
        sky.origin = camera.transform;
        sky.zoneLineMaterial = skyMaterial;
        sky.celestialMaterial = skyMaterial;
        world.AddComponent<DeckPanel>();
        world.AddComponent<BattlePanel>();
        world.AddComponent<DuelPanel>();
        world.AddComponent<CollectionPanel>();
        world.AddComponent<TradePanel>();
        world.AddComponent<OraclePanel>();
        world.AddComponent<Oracle>();
        world.AddComponent<Tutorial>();

        var onboarding = new GameObject("Onboarding").AddComponent<OnboardingUI>();
        onboarding.arSceneRoot = world;
    }
}
