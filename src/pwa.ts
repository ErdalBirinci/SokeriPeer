/**
 * Offline support is an enhancement, never a requirement: if registration
 * fails, the app keeps working exactly as it did before.
 */
export function registerServiceWorker(): void {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;

  window.addEventListener('load', () => {
    navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`).catch(() => {
      /* the shell still works online; a failed registration is not an error the user can act on */
    });
  });
}
