// The space under the panel (milestone 6, T6, decision 0008): the 3D close-up, and, once Backstage
// is open, the two of them as tabs, sharing the full width. The tab not shown stays as it was, the
// close-up with its boards built and Backstage with its tree open, and the close-up draws nothing
// while it's behind.
import { useRef, type KeyboardEvent, type ReactNode } from 'react';

export type SpaceTab = 'scene' | 'backstage';

const TABS: readonly { readonly id: SpaceTab; readonly name: string }[] = [
  { id: 'scene', name: 'Scene' },
  { id: 'backstage', name: 'Backstage' },
];

export interface SpaceProps {
  readonly scene: ReactNode;
  /** Backstage, when it's open. Without it, the close-up has the space, and there are no tabs. */
  readonly backstage: ReactNode | null;
  readonly tab: SpaceTab;
  readonly onTab: (tab: SpaceTab) => void;
}

export function Space({ scene, backstage, tab, onTab }: SpaceProps) {
  const list = useRef<HTMLDivElement>(null);
  const tabbed = backstage !== null;
  // Left and right go from one to the other, as tabs do, taking the focus with them.
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    const next = tab === 'scene' ? 'backstage' : 'scene';
    onTab(next);
    list.current?.querySelector<HTMLButtonElement>(`[data-tab="${next}"]`)?.focus();
  };
  const panel = (id: SpaceTab) =>
    tabbed
      ? {
          role: 'tabpanel',
          id: `space-${id}`,
          'aria-labelledby': `space-tab-${id}`,
          hidden: tab !== id,
        }
      : {};
  return (
    <div className="space">
      {tabbed ? (
        <div
          ref={list}
          className="space-tabs"
          role="tablist"
          aria-label="Under the panel"
          onKeyDown={onKeyDown}
        >
          {TABS.map(({ id, name }) => (
            <button
              key={id}
              type="button"
              role="tab"
              id={`space-tab-${id}`}
              data-tab={id}
              aria-selected={tab === id}
              aria-controls={`space-${id}`}
              tabIndex={tab === id ? 0 : -1}
              onClick={() => {
                onTab(id);
              }}
            >
              {name}
            </button>
          ))}
        </div>
      ) : null}
      <div key="scene" {...panel('scene')}>
        {scene}
      </div>
      {tabbed ? (
        <div key="backstage" {...panel('backstage')}>
          {backstage}
        </div>
      ) : null}
    </div>
  );
}
