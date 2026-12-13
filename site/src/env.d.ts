// PostHog's key and host, from site/.env.local (site/.env.example). Both are optional: without a
// key, analytics never loads.
interface ImportMetaEnv {
  readonly VITE_PUBLIC_POSTHOG_KEY?: string;
  readonly VITE_PUBLIC_POSTHOG_HOST?: string;
}
