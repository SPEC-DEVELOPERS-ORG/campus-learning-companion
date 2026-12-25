import { useCallback, useMemo, useState } from 'react';
import { matchPath, NavLink, Outlet, useLocation } from 'react-router-dom';
import { AssistantControls } from '../features/ai/components/AssistantControls.jsx';
import { isMockMode } from '../features/ai/api/aiService.js';

function BrandIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="20"
      height="20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M3 9.5 12 5l9 4.5-9 4.5-9-4.5Z" />
      <path d="M6.5 11.7V16c0 1.1 2.5 2.2 5.5 2.2s5.5-1.1 5.5-2.2v-4.3" />
      <path d="M21 9.5V15" />
    </svg>
  );
}

export function isAiPath(pathname) {
  const normalized = typeof pathname === 'string' ? pathname.toLowerCase() : '';
  return Boolean(matchPath('/ai/*', normalized) || matchPath('/ai', normalized));
}

export function MainLayout() {
  const { pathname } = useLocation();
  const isAiRoute = isAiPath(pathname);
  const [aiActions, setAiActions] = useState(null);

  const registerAiActions = useCallback((actions) => {
    setAiActions(actions);
  }, []);

  const outletContext = useMemo(() => ({ registerAiActions }), [registerAiActions]);

  const handleNewChat = useCallback(() => {
    aiActions?.onNewChat?.();
  }, [aiActions]);

  const navLinkClass = ({ isActive }) => `app-nav__link ${isActive ? 'app-nav__link--active' : ''}`;

  return (
    <div className={`app-shell ${isAiRoute ? 'app-shell--ai' : ''}`}>
      <header className="app-header">
        <NavLink to="/" end className="app-brand" aria-label="Campus Learning Companion — Home">
          <span className="app-brand__icon" aria-hidden="true">
            <BrandIcon />
          </span>
          <span className="app-brand__name">Campus Learning Companion</span>
        </NavLink>

        <nav className="app-nav" aria-label="Primary navigation">
          <NavLink to="/" end className={navLinkClass}>
            Home
          </NavLink>
          <NavLink to="/ai" className={navLinkClass}>
            AI Assistant
          </NavLink>
        </nav>

        {isAiRoute ? (
          <div className="app-header__module-actions">
            <AssistantControls isMockMode={isMockMode} onNewChat={handleNewChat} />
          </div>
        ) : null}
      </header>

      <main className={isAiRoute ? 'app-main app-main--ai' : 'app-main'}>
        <Outlet context={outletContext} />
      </main>
    </div>
  );
}
