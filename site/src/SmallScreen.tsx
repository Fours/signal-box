// The panel needs a wide screen and a pointer: it's the whole network at once, and routes are set
// by clicking signals. Below that, the page shows this notice instead, with a link to the
// how-it-works page, which reads on a phone (milestone 3, open question 7). The gate is in script,
// not CSS, so the panel never renders there, and the railway's worker never starts.
import { useSyncExternalStore } from 'react';

/** Narrower than a small laptop, or a touch screen with no fine pointer. */
export const SMALL_SCREEN = '(max-width: 1024px), (hover: none) and (pointer: coarse)';

function subscribe(onChange: () => void): () => void {
  const query = window.matchMedia(SMALL_SCREEN);
  query.addEventListener('change', onChange);
  return () => {
    query.removeEventListener('change', onChange);
  };
}

/** Whether the screen is too small for the panel, kept up to date as the window changes. */
export function useSmallScreen(): boolean {
  return useSyncExternalStore(subscribe, () => window.matchMedia(SMALL_SCREEN).matches);
}

export function SmallScreen() {
  return (
    <main className="small-screen">
      <div className="small-screen-card">
        <svg className="small-screen-signal" viewBox="0 0 120 48" aria-hidden="true">
          <line className="small-screen-track" x1="0" y1="36" x2="120" y2="36" />
          <line className="small-screen-post" x1="60" y1="36" x2="60" y2="16" />
          <circle className="small-screen-lamp" cx="60" cy="12" r="6" />
        </svg>
        <h1>Signal Box</h1>
        <p>
          Sorry: the signalling panel is held at danger on this screen. It draws a whole railway at
          once, and you work it by clicking signals, so it needs a wider screen and a mouse.
        </p>
        <p>Come back on a laptop or a desktop to run the trains, set routes and break things.</p>
        <p>
          <a href="/how-it-works/">Read how it works</a> or{' '}
          <a href="/design/">why it’s built this way</a>, which both read fine on a phone.
        </p>
      </div>
    </main>
  );
}
