// Dev-only page preview: `npm run dev`, then open /preview.html?page=<name>.
// Renders one page inside AppLayout with factory data from previewData.ts and
// no sign-in. Firebase is never initialised here and the store persists to
// memory (src/lib/devPreview.ts), so nothing reaches Firebase or the real app's
// stored state. Writes made on the page go nowhere. Not part of the production
// build: Vite only builds index.html.

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '../index.css';
import { PreviewApp } from './PreviewApp';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <PreviewApp search={location.search} />
  </StrictMode>,
);
