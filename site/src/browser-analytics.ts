// Both pages' entries call `analytics.start()` once, after they render, and the panel tracks its
// events through `analytics.track`.
import { createAnalytics } from './analytics.ts';

/** PostHog for this page, with the key the build read from site/.env.local. */
export const analytics = createAnalytics({
  key: import.meta.env.VITE_PUBLIC_POSTHOG_KEY,
  host: import.meta.env.VITE_PUBLIC_POSTHOG_HOST,
  webdriver: navigator.webdriver,
  // A dynamic import, so posthog-js is its own chunk and neither page waits for it.
  load: () => import('posthog-js').then((module) => module.posthog),
  // After the next frame, so the first render has been painted, then once the page is idle.
  whenIdle: (start) => {
    window.requestAnimationFrame(() => {
      if (typeof window.requestIdleCallback === 'function') {
        window.requestIdleCallback(start, { timeout: 2000 });
      } else {
        window.setTimeout(start, 1);
      }
    });
  },
});
