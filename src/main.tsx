import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import { BrowserRouter } from 'react-router-dom';
import './index.css';
import { publicTokenOf } from './lib/publicRecipe';
import App from './App';
import { ErrorBoundary } from './components/ErrorBoundary';

// The service worker downloads the whole app for offline use. Someone only
// viewing a public link doesn't need that; it starts the next time they open the app.
if (!publicTokenOf(window.location.pathname)) registerSW({ immediate: true });

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <BrowserRouter>
        <App />
      </BrowserRouter>
    </ErrorBoundary>
  </StrictMode>
);
