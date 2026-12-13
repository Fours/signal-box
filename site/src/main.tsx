// The demo site's page. It imports only types from the app: the railway runs in the worker. On a
// small or touch-only screen it shows a notice instead, and the worker never starts.
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import { analytics } from './browser-analytics.ts';
import { SmallScreen, useSmallScreen } from './SmallScreen.tsx';
import './style.css';

function Page() {
  return useSmallScreen() ? <SmallScreen /> : <App />;
}

const root = document.getElementById('root');
if (root === null) throw new Error('No #root element');
createRoot(root).render(
  <StrictMode>
    <Page />
  </StrictMode>,
);
analytics.start();
