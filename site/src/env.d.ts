// PostHog's key and host, from site/.env.local (site/.env.example). Both are optional: without a
// key, analytics never loads.
interface ImportMetaEnv {
  readonly VITE_PUBLIC_POSTHOG_KEY?: string;
  readonly VITE_PUBLIC_POSTHOG_HOST?: string;
}

/** The commit the site was built from, with `+changes` if it had any not committed, or null. */
declare const __SIGNAL_BOX_COMMIT__: string | null;
