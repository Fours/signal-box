// The demo site's page. It imports only types from the app: the railway runs in the worker.
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { Live } from './Live.tsx';
import './style.css';

const root = document.getElementById('root');
if (root === null) throw new Error('No #root element');
createRoot(root).render(
  <StrictMode>
    <Live />
  </StrictMode>,
);
