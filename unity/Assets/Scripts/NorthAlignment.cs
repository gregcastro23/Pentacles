using UnityEngine;
using UnityEngine.XR.ARFoundation;

// SkyMath's world +Z is true North. Calibrate the AR tracking frame once a
// usable location/compass fix arrives, and again after a tracking interruption.
public sealed class NorthAlignment : MonoBehaviour
{
    public Transform Camera;
    bool _aligned;

    void OnEnable() => Input.compass.enabled = true;

    void Update()
    {
        if (ARSession.state != ARSessionState.SessionTracking) { _aligned = false; return; }
        if (_aligned || Camera == null || Input.location.status != LocationServiceStatus.Running
            || Input.compass.headingAccuracy < 0) return;
        var forward = Vector3.ProjectOnPlane(Camera.forward, Vector3.up);
        if (forward.sqrMagnitude < 0.01f) return; // pointing straight up has no stable yaw
        float cameraHeading = Mathf.Atan2(forward.x, forward.z) * Mathf.Rad2Deg;
        float correction = Mathf.DeltaAngle(cameraHeading, Input.compass.trueHeading);
        transform.RotateAround(Camera.position, Vector3.up, correction);
        _aligned = true;
    }

    void OnDisable() => Input.compass.enabled = false;
}
