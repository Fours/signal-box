// The demo site's pages: the demo network's, and Little Railway's. It imports only types from the app: the railway runs in the worker. On a
// small or touch-only screen it shows a notice instead, and the worker never starts.
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import type { RailwayName } from 'signal-box';
import { App } from './App.tsx';
import { analytics } from './browser-analytics.ts';
import { SmallScreen, useSmallScreen } from './SmallScreen.tsx';
import { workerConnection } from './worker-connection.ts';
import './style.css';

const root = document.getElementById('root');
if (root === null) throw new Error('No #root element');
// Each page is the same app on a railway of its own, which its #root names (milestone 6, T8).
const railway: RailwayName =
  root.dataset.railway === 'little-railway' ? 'little-railway' : 'network';

function Page() {
  return useSmallScreen() ? (
    <SmallScreen />
  ) : (
    <App
      railway={railway}
      connect={workerConnection}
      title={railway === 'network' ? 'Signal Box' : 'Signal Box: Little Railway'}
    />
  );
}

createRoot(root).render(
  <StrictMode>
    <Page />
  </StrictMode>,
);
analytics.start();
