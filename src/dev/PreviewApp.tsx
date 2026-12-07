// The dev-only page preview's UI; mounted by preview.tsx. See there.

import { useEffect, useState } from 'react';
import { MemoryRouter, Navigate, Route, Routes } from 'react-router-dom';
import { useStore } from '../store';
import { AppLayout } from '../components/layout/AppLayout';
import { LibraryPage } from '../pages/Library/index';
import { RecipeDetailPage } from '../pages/RecipeDetail/index';
import { NewRecipePage } from '../pages/NewRecipe/index';
import { PlanPage } from '../pages/Plan/index';
import { ShoppingListPage } from '../pages/ShoppingList/index';
import { PantryPage } from '../pages/Pantry/index';
import { SettingsPage } from '../pages/Settings/index';
import { PREVIEW_PAGES, previewPageFrom, previewState } from './previewData';

function PageIndex() {
  return (
    <div className="p-6 flex flex-col gap-3">
      <h1 className="text-xl font-bold text-slate-800">Page preview</h1>
      <p className="text-sm text-slate-500">Pick a page, or add <code>?page=&lt;name&gt;</code> to the URL.</p>
      <ul className="flex flex-col gap-2">
        {Object.keys(PREVIEW_PAGES).map((name) => (
          <li key={name}>
            <a className="text-slate-800 underline" href={`?page=${name}`}>{name}</a>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The preview for `search` (the page's query string). */
export function PreviewApp({ search }: { search: string }) {
  const page = previewPageFrom(search);
  // Seed after the (memory) store has hydrated, so hydration can't overwrite it
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const seed = () => {
      useStore.setState(previewState());
      setReady(true);
    };
    if (useStore.persist.hasHydrated()) seed();
    else return useStore.persist.onFinishHydration(seed);
  }, []);

  if (!page) return <PageIndex />;
  if (!ready) return null;
  return (
    <MemoryRouter initialEntries={[PREVIEW_PAGES[page]]}>
      <Routes>
        <Route element={<AppLayout />}>
          <Route path="/recipes" element={<LibraryPage />} />
          <Route path="/recipes/new" element={<NewRecipePage />} />
          <Route path="/recipes/:id" element={<RecipeDetailPage />} />
          <Route path="/recipes/:id/edit" element={<NewRecipePage />} />
          <Route path="/plan" element={<PlanPage />} />
          <Route path="/list" element={<ShoppingListPage />} />
          <Route path="/pantry" element={<PantryPage />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="*" element={<Navigate to="/recipes" replace />} />
        </Route>
      </Routes>
    </MemoryRouter>
  );
}

