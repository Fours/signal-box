// Which railway a rehearsed run is on (milestone 6, T8). The hunt runs the demo network, and Little
// Railway with `--railway`. A scenario on any layout but the network names it in its version, as
// `+railway=little-railway`, so every line it prints says which railway it replays on.

/** The layout the hunt runs, and the site plays, unless a version names another. */
export const DEFAULT_RAILWAY = 'network';

/** What a scenario's version gains on another railway than the network. */
const RAILWAY_MARK = '+railway=';

/** The version a scenario on a layout gives Troupe: the code's, then the railway, if it isn't the network. */
export function railwayVersion(version: string | undefined, layout: string): string | undefined {
  return layout === DEFAULT_RAILWAY ? version : `${version ?? ''}${RAILWAY_MARK}${layout}`;
}

/** The id of the layout a scenario's version says it ran on: the network's unless it names another. */
export function railwayNamed(version: string | undefined): string {
  const at = version?.indexOf(RAILWAY_MARK) ?? -1;
  if (version === undefined || at === -1) return DEFAULT_RAILWAY;
  return version.slice(at + RAILWAY_MARK.length).split('+')[0] as string;
}
