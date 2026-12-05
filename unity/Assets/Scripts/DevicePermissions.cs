using System.Collections;
#if UNITY_ANDROID && !UNITY_EDITOR
using System.Collections.Generic;
using UnityEngine.Android;
#endif
using UnityEngine;

/// Android shows one runtime-permission request at a time and drops a second
/// request made while the first is still open. ARCore asks for the camera when
/// the AR session starts and GpsService asks for location when the sky opens,
/// in the same frame, so both features wait for this single shared request.
public static class DevicePermissions
{
#if UNITY_ANDROID && !UNITY_EDITOR
    static bool s_Requested;
    static volatile bool s_Answered;
#endif

    /// Asks once for the camera and location together; later callers wait for
    /// the same answer. Completes immediately off-device and when nothing is missing.
    public static IEnumerator Request()
    {
#if UNITY_ANDROID && !UNITY_EDITOR
        if (!s_Requested)
        {
            s_Requested = true;
            var missing = new List<string>();
            if (!Permission.HasUserAuthorizedPermission(Permission.Camera)) missing.Add(Permission.Camera);
            // An existing approximate grant is sufficient. Android 12+ expects the
            // coarse and fine requests together when asking for a first location fix.
            if (!Permission.HasUserAuthorizedPermission(Permission.CoarseLocation))
            {
                missing.Add(Permission.CoarseLocation);
                missing.Add(Permission.FineLocation);
            }

            if (missing.Count == 0)
            {
                s_Answered = true;
            }
            else
            {
                // Android settles the whole request in one result, so any callback
                // means every permission in it is decided. A dismissed dialog also
                // ends the request; each feature then reads its own grant.
                var callbacks = new PermissionCallbacks();
                callbacks.PermissionGranted += _ => s_Answered = true;
                callbacks.PermissionDenied += _ => s_Answered = true;
                callbacks.PermissionRequestDismissed += _ => s_Answered = true;
                Permission.RequestUserPermissions(missing.ToArray(), callbacks);
            }
        }
        yield return new WaitUntil(() => s_Answered);
#else
        yield break;
#endif
    }
}
