import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import { BrowserRouter } from 'react-router-dom';
import './index.css';
import { applyDownloadedUpdate } from './lib/appUpdate';
import { publicTokenOf } from './lib/publicRecipe';
import App from './App';
import { ErrorBoundary } from './components/ErrorBoundary';

function start() {
  // The service worker downloads the whole app for offline use. Someone only
  // viewing a public link doesn't need that; it starts the next time they open the app.
  if (!isPublicLink) registerSW({ immediate: true });

  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <ErrorBoundary>
        <BrowserRouter>
          <App />
        </BrowserRouter>
      </ErrorBoundary>
    </StrictMode>
  );
}

const isPublicLink = publicTokenOf(window.location.pathname) !== null;

// An update downloaded last time is applied here, before anything is on screen (ADR 0029).
if (isPublicLink) start();
else void applyDownloadedUpdate().then((reload) => (reload ? window.location.reload() : start()));
