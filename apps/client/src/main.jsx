import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './app/App.jsx';
import { AuthProvider } from './shared/auth/AuthContext.jsx';
import { DevMockSession, getDevMockAuth } from './dev/mockSession.jsx';
import './shared/styles/index.css';
import './features/auth/pages/pages.css';

// Development-only: `?demo=1` seeds an authenticated initial state before the
// first render. Production builds always get `undefined` here.
const devMockAuth = getDevMockAuth();

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <BrowserRouter>
      <AuthProvider initialAuth={devMockAuth}>
        <DevMockSession>
          <App />
        </DevMockSession>
      </AuthProvider>
    </BrowserRouter>
  </StrictMode>,
);
