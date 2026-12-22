// PostHog, the portfolio's way: posthog-js loads as its own async chunk on the next idle frame, so
// it stays off the critical path of every page. The automatic pageview fires at init, so the first
// view is still captured, a moment after the first render. Beside pageviews, a few events with no
// personal data: a route set by hand, a fault started, Backstage opened, the timeline scrubbed, a
// replay opened, an area seen up close, a train followed.
//
// No DOM or Vite types here, so the tests can run it under Node. browser-analytics.ts fills in the
// environment from the page and the build.
import type { Command, PanelFaultKind } from 'signal-box';

/** The part of posthog-js that the site uses. */
export interface PostHog {
  init(key: string, options: Record<string, unknown>): unknown;
  capture(event: string, properties?: Record<string, unknown>): unknown;
}

/** What analytics reads: the build's key and host, the browser, and how to load and wait. */
export interface AnalyticsEnv {
  readonly key: string | undefined;
  readonly host: string | undefined;
  /** Whether the browser is under automation, as Playwright's is. */
  readonly webdriver: boolean;
  readonly load: () => Promise<PostHog>;
  readonly whenIdle: (start: () => void) => void;
}

/** The site's events, beside pageviews. Their properties name parts of the railway, never a person. */
export type SiteEvent =
  | { readonly event: 'route_set'; readonly properties: { readonly route: string } }
  | { readonly event: 'fault_started'; readonly properties: FaultProperties }
  | { readonly event: 'backstage_opened'; readonly properties?: undefined }
  | { readonly event: 'timeline_scrubbed'; readonly properties?: undefined }
  | { readonly event: 'replay_opened'; readonly properties: ReplayProperties }
  /** An area's board on screen in the close-up, once a visit, and a train followed, from where. */
  | {
      readonly event: 'scene_area_viewed' | 'train_followed';
      readonly properties: { readonly area: string };
    }
  /** A lie, a lost count or an obstruction made on the panel (milestone 5): its kind, never where. */
  | { readonly event: 'lie_made'; readonly properties: { readonly kind: PanelFaultKind } };

/** A line, pasted or linked, or a recorded run, named for its bug (milestone 4, T9). */
type ReplayProperties =
  { readonly kind: 'line' } | { readonly kind: 'recorded'; readonly bug: string };

type FaultProperties =
  | { readonly fault: 'killNode'; readonly node: string }
  | { readonly fault: 'cutRadio'; readonly train: string }
  | { readonly fault: 'failTrackCircuit'; readonly section: string };

export interface Analytics {
  /** Loads PostHog once the page is idle, unless there's no key or the browser is automated. */
  start(): void;
  /** Sends an event, or keeps it until PostHog has loaded. Does nothing if it never will. */
  track(event: SiteEvent): void;
}

export function createAnalytics(env: AnalyticsEnv): Analytics {
  // No key, as in CI and most local builds: nothing loads. Under automation (Playwright sets
  // navigator.webdriver) a build made with a key would send test runs to PostHog.
  const key = env.key;
  const off = key === undefined || key === '' || env.webdriver;
  let client: PostHog | undefined;
  let started = false;
  // Events tracked before posthog-js has loaded, sent once it has.
  const pending: SiteEvent[] = [];
  const send = (posthog: PostHog, { event, properties }: SiteEvent) => {
    if (properties === undefined) posthog.capture(event);
    else posthog.capture(event, { ...properties });
  };

  return {
    start() {
      if (off || started) return;
      started = true;
      env.whenIdle(() => {
        void env.load().then((posthog) => {
          posthog.init(key, {
            api_host: env.host ?? 'https://us.i.posthog.com',
            defaults: '2025-05-24',
            capture_pageview: true,
          });
          client = posthog;
          for (const event of pending.splice(0)) send(posthog, event);
        });
      });
    },
    track(event) {
      if (off) return;
      if (client === undefined) pending.push(event);
      else send(client, event);
    },
  };
}

/** The event a visitor's command makes, if any: a route set by hand, or a fault started. */
export function eventOf(command: Command): SiteEvent | null {
  switch (command.type) {
    case 'setRoute':
      return { event: 'route_set', properties: { route: command.route } };
    case 'killNode':
      return { event: 'fault_started', properties: { fault: 'killNode', node: command.node } };
    case 'cutRadio':
      return command.cut
        ? { event: 'fault_started', properties: { fault: 'cutRadio', train: command.train } }
        : null;
    case 'failTrackCircuit':
      return command.failed
        ? {
            event: 'fault_started',
            properties: { fault: 'failTrackCircuit', section: command.section },
          }
        : null;
    case 'fault':
      return command.on ? { event: 'lie_made', properties: { kind: command.fault.kind } } : null;
    default:
      return null;
  }
}

/** The event a replay makes as it's opened: a line, or a recorded run with its bug's name. */
export function replayEventOf(
  ask:
    | { readonly kind: 'line'; readonly line: string }
    | { readonly kind: 'recorded'; readonly name: string },
): SiteEvent {
  return {
    event: 'replay_opened',
    properties: ask.kind === 'line' ? { kind: 'line' } : { kind: 'recorded', bug: ask.name },
  };
}
