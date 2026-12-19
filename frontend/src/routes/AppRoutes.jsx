import { Route, Routes } from 'react-router-dom';
import { MainLayout } from '../layouts/MainLayout.jsx';
import { AiAssistantPage } from '../features/ai/pages/AiAssistantPage.jsx';

export function AppRoutes() {
  return (
    <Routes>
      <Route path="/" element={<MainLayout />}>
        <Route
          index
          element={
            <div>
              <h1>Campus Learning Companion</h1>
              <p>Student frontend scaffolding ready.</p>
            </div>
          }
        />
        <Route path="ai" element={<AiAssistantPage />} />
      </Route>
    </Routes>
  );
}
