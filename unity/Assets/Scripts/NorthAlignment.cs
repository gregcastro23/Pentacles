using UnityEngine;
using UnityEngine.XR.ARFoundation;
#if UNITY_ANDROID && !UNITY_EDITOR
using System;
using UnityEngine.InputSystem;
using UnityEngine.InputSystem.Android;
#endif

// SkyMath's world +Z is true North, but ARCore starts tracking with an arbitrary
// yaw. Once the session tracks and a location is known, rotate the XR Origin about
// the camera so the camera's heading matches the device's true heading, and again
// after a tracking interruption.
//
// The heading comes from Android's rotation-vector sensor through the Input
// System, not Input.compass: the legacy compass reads 0 when Active Input Handling
// is the Input System package, and it measures the top of the screen, which has
// no stable heading while the phone is held up at the sky.
public sealed class NorthAlignment : MonoBehaviour
{
    public Transform Camera;

#if UNITY_ANDROID && !UNITY_EDITOR
    const int Samples = 30; // about half a second of readings, averaged on the circle
    AndroidRotationVector _sensor;
    float? _declination;
    bool _aligned;
    float _sin, _cos;
    int _count;

    void OnDisable()
    {
        if (_sensor != null && _sensor.added) InputSystem.DisableDevice(_sensor);
        _sensor = null;
    }

    void Update()
    {
        if (ARSession.state != ARSessionState.SessionTracking)
        {
            _aligned = false;
            ClearSamples();
            return;
        }
        if (_aligned || Camera == null || !TryEnableSensor()) return;
        if (!GpsService.TryLocation(out double lat, out double lon)) return;
        _declination ??= Declination(lat, lon);

        // The rotation vector maps device axes onto East, magnetic North and Up.
        // The back camera looks along the device's -z axis, which screen-orientation
        // compensation (a turn about z) leaves unchanged.
        Vector3 look = _sensor.attitude.ReadValue() * Vector3.back;
        Vector3 arForward = Vector3.ProjectOnPlane(Camera.forward, Vector3.up);
        if (look.x * look.x + look.y * look.y < 0.01f || arForward.sqrMagnitude < 0.01f)
            return; // pointing straight up or down has no stable heading

        float trueHeading = Mathf.Atan2(look.x, look.y) * Mathf.Rad2Deg + _declination.Value;
        float cameraHeading = Mathf.Atan2(arForward.x, arForward.z) * Mathf.Rad2Deg;
        float correction = Mathf.DeltaAngle(cameraHeading, trueHeading) * Mathf.Deg2Rad;
        _sin += Mathf.Sin(correction);
        _cos += Mathf.Cos(correction);
        if (++_count < Samples) return;

        transform.RotateAround(Camera.position, Vector3.up, Mathf.Atan2(_sin, _cos) * Mathf.Rad2Deg);
        _aligned = true;
        ClearSamples();
    }

    bool TryEnableSensor()
    {
        if (_sensor == null)
        {
            // Not AttitudeSensor.current: the game rotation vector has no north reference.
            _sensor = InputSystem.GetDevice<AndroidRotationVector>();
            if (_sensor == null) return false;
        }
        if (!_sensor.enabled) InputSystem.EnableDevice(_sensor);
        return _sensor.enabled;
    }

    void ClearSamples()
    {
        _sin = _cos = 0f;
        _count = 0;
    }

    // Degrees east of true north, from Android's World Magnetic Model.
    static float Declination(double latitude, double longitude)
    {
        long now = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        using var field = new AndroidJavaObject("android.hardware.GeomagneticField",
            (float)latitude, (float)longitude, 0f, now);
        return field.Call<float>("getDeclination");
    }
#endif
}
