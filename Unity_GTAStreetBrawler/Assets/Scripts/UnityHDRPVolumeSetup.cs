using UnityEngine;
using UnityEngine.Rendering;
using UnityEngine.Rendering.HighDefinition;

namespace GTAStreetBrawler.UnityHDRP
{
    /// <summary>
    /// Configures Unity HDRP Post-Processing Volume for GTA Next-Gen Night Street Realism:
    /// Screen-Space Reflections (SSR), Volumetric Fog, ACES Tonemapping, Bloom & Chromatic Aberration.
    /// </summary>
    public class UnityHDRPVolumeSetup : MonoBehaviour
    {
        [Header("HDRP Volume Reference")]
        public Volume globalVolume;

        void Start()
        {
            if (globalVolume == null || globalVolume.profile == null) return;

            if (globalVolume.profile.TryGet(out Tonemapping tonemapping))
            {
                tonemapping.mode.Override(TonemappingMode.ACES);
            }

            if (globalVolume.profile.TryGet(out Bloom bloom))
            {
                bloom.intensity.Override(0.42f);
                bloom.threshold.Override(0.85f);
                bloom.scatter.Override(0.68f);
            }

            if (globalVolume.profile.TryGet(out ScreenSpaceReflection ssr))
            {
                ssr.enabled.Override(true);
                ssr.maximumIterationCount = 64;
            }

            if (globalVolume.profile.TryGet(out Fog fog))
            {
                fog.enabled.Override(true);
                fog.enableVolumetricFog.Override(true);
                fog.meanFreePath.Override(38.0f);
            }

            if (globalVolume.profile.TryGet(out ChromaticAberration ca))
            {
                ca.intensity.Override(0.18f);
            }
        }
    }
}
