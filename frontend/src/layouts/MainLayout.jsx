import { Outlet } from 'react-router-dom';

export function MainLayout() {
  return (
    <div className="app-shell">
      <main>
        <Outlet />
      </main>
    </div>
  );
}
