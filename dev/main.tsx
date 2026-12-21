// `npm run dev`: the dev view, on the real clock.
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import { drafts, layouts, timetables } from './layouts.ts';
import './style.css';

const root = document.getElementById('root');
if (root === null) throw new Error('No #root element');
createRoot(root).render(
  <StrictMode>
    <App layouts={layouts} timetables={timetables} drafts={drafts} />
  </StrictMode>,
);
