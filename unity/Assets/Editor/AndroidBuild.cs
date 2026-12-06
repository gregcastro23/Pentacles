using System;
using System.IO;
using System.Linq;
using UnityEditor;
using UnityEditor.Build;
using UnityEditor.Build.Reporting;
using UnityEditor.XR.Management;
using UnityEngine;
using UnityEngine.Rendering;
using UnityEngine.SceneManagement;

namespace Pentacles.Editor
{
    // Used both by the shell entry point and by CI on a licensed runner.
    public sealed class AndroidBuild : IProcessSceneWithReport, IPreprocessBuildWithReport
    {
        public const string LaunchScene = "Assets/Scenes/Launch.unity";
        const string EditorVersion = "6000.3.30f1";
        static string _serverUri;
        static string _database;
        public int callbackOrder => 0;

        [Serializable]
        sealed class Result
        {
            public string commit, unityVersion, target = "Android", environment;
            public string result, artifactPath, completedUtc, error;
            public int errors, warnings;
            public double seconds;
        }

        [MenuItem("Pentacles/Build Android APK (local)")]
        public static void Build()
        {
            string profile = Argument("-pentaclesEnvironment", "local");
            // GameCI supplies an absolute -customBuildPath in its mounted workspace.
            string output = Path.GetFullPath(Argument("-pentaclesOutput", Argument("-customBuildPath",
                $"Builds/android-{profile}/Pentacles.apk")));
            Directory.CreateDirectory(Path.GetDirectoryName(output));
            var result = new Result
            {
                commit = Argument("-pentaclesCommit", "unrecorded-editor-build"),
                unityVersion = Application.unityVersion,
                environment = profile,
                result = "Failed",
                artifactPath = output,
            };
            var insecureHttp = PlayerSettings.insecureHttpOption;
            try
            {
                if (Application.unityVersion != EditorVersion)
                    throw new BuildFailedException($"Use Unity {EditorVersion}; found {Application.unityVersion}.");
                (_serverUri, _database) = ResolveTarget(profile,
                    Environment.GetEnvironmentVariable("PENTACLES_SERVER_URI"),
                    Environment.GetEnvironmentVariable("PENTACLES_DATABASE"));
                ConfigurePlayer(profile);
                var report = BuildPipeline.BuildPlayer(new BuildPlayerOptions
                {
                    scenes = new[] { LaunchScene },
                    target = BuildTarget.Android,
                    locationPathName = output,
                    // The connection target is baked by OnProcessScene for each build.
                    options = BuildOptions.CleanBuildCache |
                        (profile == "production" ? BuildOptions.None : BuildOptions.Development),
                });
                result.result = report.summary.result.ToString();
                result.errors = (int)report.summary.totalErrors;
                result.warnings = (int)report.summary.totalWarnings;
                result.seconds = report.summary.totalTime.TotalSeconds;
                if (report.summary.result != BuildResult.Succeeded)
                    throw new BuildFailedException($"Android build: {report.summary.result}");
                Debug.Log($"[Pentacles] APK: {output}");
            }
            catch (Exception error)
            {
                result.error = error.Message;
                throw;
            }
            finally
            {
                // Staging and production disallow plain HTTP for their own build only. Restore
                // the committed setting so the Editor does not save the change on exit.
                PlayerSettings.insecureHttpOption = insecureHttp;
                result.completedUtc = DateTime.UtcNow.ToString("O");
                File.WriteAllText(Path.Combine(Path.GetDirectoryName(output), "build-result.json"),
                    JsonUtility.ToJson(result, true) + "\n");
                _serverUri = _database = null;
            }
        }

        public static (string uri, string database) ResolveTarget(string profile, string uri, string database)
        {
            if (profile == "production")
                return (CelestialPentacleConn.ProductionHost, CelestialPentacleConn.ProductionDatabase);
            if (profile == "local") return ("ws://127.0.0.1:3000", "pentacles-local");
            if (profile != "staging") throw new BuildFailedException("Environment must be local, staging or production.");
            if (!Uri.TryCreate(uri, UriKind.Absolute, out var parsed) || parsed.Scheme != "wss"
                || !string.IsNullOrEmpty(parsed.UserInfo) || string.IsNullOrWhiteSpace(database))
                throw new BuildFailedException("Staging requires PENTACLES_SERVER_URI (wss://) and PENTACLES_DATABASE.");
            if (database.Trim().Equals(CelestialPentacleConn.ProductionDatabase, StringComparison.OrdinalIgnoreCase))
                throw new BuildFailedException("Staging must not use the production database asol.");
            return (uri, database.Trim());
        }

        static void ConfigurePlayer(string profile)
        {
            PlayerSettings.SetApplicationIdentifier(NamedBuildTarget.Android, "com.cookingwithcastro.pentacles");
            PlayerSettings.SetScriptingBackend(NamedBuildTarget.Android, ScriptingImplementation.IL2CPP);
            PlayerSettings.SetApiCompatibilityLevel(NamedBuildTarget.Android, ApiCompatibilityLevel.NET_Standard);
            PlayerSettings.Android.targetArchitectures = AndroidArchitecture.ARM64;
            PlayerSettings.Android.minSdkVersion = AndroidSdkVersions.AndroidApiLevel26;
            PlayerSettings.Android.targetSdkVersion = AndroidSdkVersions.AndroidApiLevelAuto;
            PlayerSettings.SetUseDefaultGraphicsAPIs(BuildTarget.Android, false);
            PlayerSettings.SetGraphicsAPIs(BuildTarget.Android, new[] { GraphicsDeviceType.OpenGLES3 });
            PlayerSettings.insecureHttpOption = profile == "local"
                ? InsecureHttpOption.DevelopmentOnly : InsecureHttpOption.NotAllowed;
            PlayerSettings.defaultInterfaceOrientation = UIOrientation.Portrait;
            PlayerSettings.Android.useCustomKeystore = false; // installable validation APK; no release signing keys
            EditorUserBuildSettings.buildAppBundle = false;
            EditorUserBuildSettings.exportAsGoogleAndroidProject = false;
        }

        public void OnPreprocessBuild(BuildReport report)
        {
            if (report.summary.platform != BuildTarget.Android) return;
            var settings = XRGeneralSettingsPerBuildTarget.XRGeneralSettingsForBuildTarget(BuildTargetGroup.Android);
            if (settings == null || !settings.InitManagerOnStart || settings.Manager == null
                || !settings.Manager.activeLoaders.Any(loader => loader is UnityEngine.XR.ARCore.ARCoreLoader))
                throw new BuildFailedException("Android requires the committed ARCore XR loader settings.");
        }

        public void OnProcessScene(Scene scene, BuildReport report)
        {
            if (report == null || scene.path != LaunchScene || _serverUri == null) return;
            var launch = scene.GetRootGameObjects().SelectMany(root => root.GetComponentsInChildren<PentaclesLaunch>(true)).Single();
            launch.ConfigureConnection(_serverUri, _database);
        }

        static string Argument(string key, string fallback)
        {
            var args = Environment.GetCommandLineArgs();
            int index = Array.IndexOf(args, key);
            return index >= 0 && index + 1 < args.Length ? args[index + 1] : fallback;
        }
    }
}
