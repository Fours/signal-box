// T9: PostHog on both pages, lazily, and never under automation or without a key. The panel's
// events wait for PostHog to load, and name parts of the railway, never a person.
// e2e/site.spec.ts checks the built pages: PostHog is its own chunk, not preloaded, and never
// requested under Playwright.
import type { Command } from 'signal-box';
import { describe, expect, it, vi } from 'vitest';
import { createAnalytics, eventOf, replayEventOf, type AnalyticsEnv } from './analytics.ts';

function env(overrides: Partial<AnalyticsEnv> = {}) {
  const init = vi.fn();
  const capture = vi.fn();
  const load = vi.fn(() => Promise.resolve({ init, capture }));
  let idle: (() => void) | undefined;
  const whenIdle = vi.fn((start: () => void) => {
    idle = start;
  });
  const value: AnalyticsEnv = {
    key: 'phc_test',
    host: undefined,
    webdriver: false,
    load,
    whenIdle,
    ...overrides,
  };
  return { value, init, capture, load, whenIdle, runIdle: () => idle?.() };
}

describe('createAnalytics', () => {
  it('loads nothing without a key, and drops events', () => {
    for (const key of [undefined, '']) {
      const e = env({ key });
      const analytics = createAnalytics(e.value);
      analytics.start();
      analytics.track({ event: 'backstage_opened' });
      expect(e.whenIdle).not.toHaveBeenCalled();
      expect(e.load).not.toHaveBeenCalled();
    }
  });

  it('loads nothing under automation, even with a key', () => {
    const e = env({ webdriver: true });
    createAnalytics(e.value).start();
    expect(e.whenIdle).not.toHaveBeenCalled();
    expect(e.load).not.toHaveBeenCalled();
  });

  it('waits for the page to be idle, then loads PostHog with the pageview on', async () => {
    const e = env();
    const analytics = createAnalytics(e.value);
    analytics.start();
    analytics.start();
    expect(e.whenIdle).toHaveBeenCalledOnce();
    expect(e.load).not.toHaveBeenCalled();

    e.runIdle();
    expect(e.load).toHaveBeenCalledOnce();
    await vi.waitFor(() => {
      expect(e.init).toHaveBeenCalledOnce();
    });
    expect(e.init).toHaveBeenCalledWith('phc_test', {
      api_host: 'https://us.i.posthog.com',
      defaults: '2025-05-24',
      capture_pageview: true,
    });
  });

  it("uses the build's host when it has one", async () => {
    const e = env({ host: 'https://eu.i.posthog.com' });
    createAnalytics(e.value).start();
    e.runIdle();
    await vi.waitFor(() => {
      expect(e.init).toHaveBeenCalledOnce();
    });
    expect(e.init.mock.calls[0]?.[1]).toMatchObject({ api_host: 'https://eu.i.posthog.com' });
  });

  it('keeps events until PostHog has loaded, then sends them in order, and later ones at once', async () => {
    const e = env();
    const analytics = createAnalytics(e.value);
    analytics.start();
    analytics.track({ event: 'route_set', properties: { route: 'J_S1-J_S3' } });
    analytics.track({ event: 'timeline_scrubbed' });
    expect(e.capture).not.toHaveBeenCalled();

    e.runIdle();
    await vi.waitFor(() => {
      expect(e.capture).toHaveBeenCalledTimes(2);
    });
    expect(e.capture.mock.calls).toEqual([
      ['route_set', { route: 'J_S1-J_S3' }],
      ['timeline_scrubbed'],
    ]);

    analytics.track({ event: 'backstage_opened' });
    expect(e.capture).toHaveBeenLastCalledWith('backstage_opened');

    // The close-up's (milestone 6): an area seen, and a train followed, by its area alone.
    analytics.track({ event: 'scene_area_viewed', properties: { area: 'single' } });
    expect(e.capture).toHaveBeenLastCalledWith('scene_area_viewed', { area: 'single' });
    analytics.track({ event: 'train_followed', properties: { area: 'junction' } });
    expect(e.capture).toHaveBeenLastCalledWith('train_followed', { area: 'junction' });
  });
});

describe('eventOf', () => {
  it('counts a route set by hand, and each fault started, but not cancels, repairs or switches', () => {
    const commands: Command[] = [
      { type: 'setRoute', route: 'J_S1-J_S3' },
      { type: 'cancelRoute', route: 'J_S1-J_S3' },
      { type: 'killNode', node: 'node-2' },
      { type: 'startNode', node: 'node-2' },
      { type: 'cutRadio', train: 'u1', cut: true },
      { type: 'cutRadio', train: 'u1', cut: false },
      { type: 'failTrackCircuit', section: 'J_T3', failed: true },
      { type: 'failTrackCircuit', section: 'J_T3', failed: false },
      { type: 'dispatcher', on: false },
    ];
    expect(commands.map(eventOf)).toEqual([
      { event: 'route_set', properties: { route: 'J_S1-J_S3' } },
      null,
      { event: 'fault_started', properties: { fault: 'killNode', node: 'node-2' } },
      null,
      { event: 'fault_started', properties: { fault: 'cutRadio', train: 'u1' } },
      null,
      { event: 'fault_started', properties: { fault: 'failTrackCircuit', section: 'J_T3' } },
      null,
      null,
    ]);
  });

  it('counts a lie made on the panel by its kind, never where, and not its ending', () => {
    const made: Command = {
      type: 'fault',
      fault: { kind: 'trackCircuitClear', section: 'L_T5' },
      on: true,
    };
    expect(eventOf(made)).toEqual({ event: 'lie_made', properties: { kind: 'trackCircuitClear' } });
    expect(JSON.stringify(eventOf(made))).not.toContain('L_T5');
    expect(
      eventOf({ type: 'fault', fault: { kind: 'detectionStuck', points: 'T_P1' }, on: true }),
    ).toEqual({ event: 'lie_made', properties: { kind: 'detectionStuck' } });
    expect(eventOf({ ...made, on: false })).toBeNull();
  });
});

describe('replayEventOf', () => {
  it("says a line was opened, without the line, and names a recorded run's bug", () => {
    expect(replayEventOf({ kind: 'line', line: 'eyJzZWVkIjoxfQ' })).toEqual({
      event: 'replay_opened',
      properties: { kind: 'line' },
    });
    expect(replayEventOf({ kind: 'recorded', name: 'radio-storm' })).toEqual({
      event: 'replay_opened',
      properties: { kind: 'recorded', bug: 'radio-storm' },
    });
  });
});
