import { useEffect, useState } from 'react';
import { NavLink, Route, Routes, useLocation } from 'react-router';
import { cacheMedia } from '../data/media';
import { syncNow } from '../data/sync';
import { EditorPage } from './EditorPage';
import { ImportPage } from './ImportPage';
import { IssuePage, IssuesPage } from './IssuesPage';
import { LessonPage, SectionDonePage } from './LessonPage';
import { NotFound } from './parts';
import { QuizPage } from './QuizPage';
import { RevisionPage } from './RevisionPage';
import { SettingsPage } from './SettingsPage';
import { db, profile, switchProfile, useLibrary } from './store';
import { TopicsPage } from './TopicsPage';
import { TrailPage } from './TrailPage';

export function App() {
  const library = useLibrary();
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo(0, 0);
    document.getElementById('main')?.focus({ preventScroll: true });
  }, [pathname]);

  useEffect(() => {
    let last = 0;
    const refresh = async () => {
      if (!navigator.onLine || document.hidden || Date.now() - last < 10 * 60_000) return;
      last = Date.now();
      // A failed background check stays silent; Settings shows the reason on request.
      if (profile === 'real') await syncNow(db).catch(() => undefined);
      await cacheMedia(db, await db.issues.toArray());
    };
    const run = () => void refresh();
    run();
    window.addEventListener('online', run);
    document.addEventListener('visibilitychange', run);
    return () => {
      window.removeEventListener('online', run);
      document.removeEventListener('visibilitychange', run);
    };
  }, []);

  // Re-render every minute, so a locked issue opens without a reload.
  const [, tick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => tick((n) => n + 1), 60_000);
    return () => clearInterval(timer);
  }, []);

  return (
    <>
      {profile === 'demo' && (
        <aside className="demo" aria-label="Демонстраційний режим">
          <span>Демо. Ваш архів зберігається окремо.</span>
          <button className="link" onClick={() => void switchProfile('real')}>
            До мого архіву
          </button>
        </aside>
      )}
      <main id="main" tabIndex={-1}>
        {library ? (
          <Routes>
            <Route path="/" element={<IssuesPage library={library} />} />
            <Route path="/issue/:issueId" element={<IssuePage library={library} />} />
            <Route path="/topics" element={<TopicsPage library={library} />} />
            <Route path="/revision" element={<RevisionPage library={library} />} />
            <Route path="/import" element={<ImportPage library={library} />} />
            <Route path="/draft/:draftId" element={<EditorPage library={library} />} />
            <Route path="/settings" element={<SettingsPage />} />
            <Route path="/section/:sectionId" element={<TrailPage library={library} />} />
            <Route path="/lesson/:sectionId/:stepId" element={<LessonPage library={library} />} />
            <Route path="/done/:sectionId" element={<SectionDonePage library={library} />} />
            <Route path="/quiz/:attemptId" element={<QuizPage library={library} />} />
            <Route path="*" element={<NotFound />} />
          </Routes>
        ) : (
          <p role="status">Завантаження…</p>
        )}
      </main>
      <nav className="tabs" aria-label="Головне меню">
        <NavLink to="/" end>
          Випуски
        </NavLink>
        <NavLink to="/topics">Теми</NavLink>
        <NavLink to="/revision">Повторення</NavLink>
      </nav>
    </>
  );
}
