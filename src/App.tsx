import { Suspense } from 'react';
import { useLocation } from 'react-router-dom';
import { AppLoading } from './components/AppLoading';
import { legalPathOf } from './legal/paths';
import { lazyPage } from './lib/lazyPage';
import { publicTokenOf } from './lib/publicRecipe';

// Each branch is its own chunk. Nothing imported above may reach lib/firebase or
// the store: just loading the Firebase SDK makes phones contact Google, and
// people opening a public link shouldn't download the whole app (ADR 0028).
const AuthenticatedApp = lazyPage(() => import('./AuthenticatedApp'));
const PublicRecipePage = lazyPage(() => import('./pages/PublicRecipe/index'));
const LegalPage = lazyPage(() => import('./pages/Legal/index'));

export default function App() {
  const { pathname } = useLocation();
  // Public recipe links and the legal pages render before any sign-in or setup gate.
  const publicToken = publicTokenOf(pathname);
  const legalPath = legalPathOf(pathname);
  if (publicToken || legalPath) {
    return (
      <Suspense fallback={<div className="min-h-dvh bg-slate-50" />}>
        {publicToken ? <PublicRecipePage token={publicToken} /> : legalPath && <LegalPage path={legalPath} />}
      </Suspense>
    );
  }
  return (
    <Suspense fallback={<AppLoading />}>
      <AuthenticatedApp />
    </Suspense>
  );
}
