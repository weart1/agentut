import { ApiProvider, OverlayProvider } from '@agentut/ui';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app';
import { connect, host } from './bridge';
import { inside, openSite } from './link';
import { go } from './route';
import { ConfirmByEmail } from './data';
import './style.css';

connect();
// Links inside answers of agents open in the browser of the person, and links to the site there too.
document.addEventListener('click', (e) => {
  const a = (e.target as Element).closest?.('a[href]'); const h = a?.getAttribute('href') ?? ''; if (!a || e.defaultPrevented || h.startsWith('#')) return; e.preventDefault(); const to = h.startsWith('/') ? inside(h) : null;
  if (to) go(to); else void (h.startsWith('/') ? openSite(h) : host('link', { url: h })).catch(() => {});
});
// A file that missed its place must not replace the window.
for (const k of ['dragover', 'drop'] as const) addEventListener(k, (e) => e.preventDefault());
createRoot(document.getElementById('root')!).render(<StrictMode><OverlayProvider><ApiProvider confirm={ConfirmByEmail}><App /></ApiProvider></OverlayProvider></StrictMode>);
