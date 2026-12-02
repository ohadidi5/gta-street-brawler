using UnityEngine;

namespace GTAStreetBrawler.UnityHDRP
{
    /// <summary>
    /// Elevated Transparent Wall Sniper Controller for Unity HDRP.
    /// Toggles 1st-person sniper scope with bullet-time slow motion on Q key,
    /// and restricts firing strictly to scoped red-dot raycast hits.
    /// </summary>
    public class UnityWallSniperController : MonoBehaviour
    {
        public Camera playerCamera;
        public GameObject scopeOverlayUI;
        public LayerMask enemyHitLayer;
        public float normalFov = 58f;
        public float sniperFov = 24f;
        public float slowMoScale = 0.28f;

        private bool isAimingScope = false;

        void Update()
        {
            if (Input.GetKeyDown(KeyCode.Q))
            {
                isAimingScope = !isAimingScope;
                Time.timeScale = isAimingScope ? slowMoScale : 1.0f;
                Time.fixedDeltaTime = 0.02f * Time.timeScale;
                if (playerCamera != null) playerCamera.fieldOfView = isAimingScope ? sniperFov : normalFov;
                if (scopeOverlayUI != null) scopeOverlayUI.SetActive(isAimingScope);
            }

            if (isAimingScope && Input.GetMouseButtonDown(0))
            {
                FireScopedShot();
            }
        }

        void FireScopedShot()
        {
            if (playerCamera == null) return;
            Ray ray = playerCamera.ViewportPointToRay(new Vector3(0.5f, 0.5f, 0f));
            if (Physics.Raycast(ray, out RaycastHit hit, 100f, enemyHitLayer))
            {
                Debug.Log($"Direct sniper hit on {hit.collider.name} at {hit.point}");
            }
        }
    }
}
