// The panel on the real cluster (milestone 7, T5): the site's own app, on a connection to the plant's
// process. It's built only for that (npm run cluster:page), and never deployed. No analytics: it's a
// page on the reader's own machine.
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from '../src/App.tsx';
import '../src/style.css';
import { serverConnection } from './server-connection.ts';

const root = document.getElementById('root');
if (root === null) throw new Error('No #root element');

createRoot(root).render(
  <StrictMode>
    <App railway="network" connect={serverConnection} title="Signal Box: the real cluster" />
  </StrictMode>,
);
