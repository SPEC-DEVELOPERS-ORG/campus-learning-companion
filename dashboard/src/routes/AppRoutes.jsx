import { Route, Routes } from 'react-router-dom';
import { DashboardLayout } from '../layouts/DashboardLayout.jsx';

export function AppRoutes() {
  return (
    <Routes>
      <Route path="/" element={<DashboardLayout />}>
        <Route
          index
          element={
            <div>
              <h1>Campus Learning Companion — Dashboard</h1>
              <p>Admin and Moderator dashboard scaffolding ready.</p>
            </div>
          }
        />
      </Route>
    </Routes>
  );
}
