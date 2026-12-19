import { useRoutes } from 'react-router-dom';
import { appRoutes } from './router.jsx';
import { ErrorBoundary } from './ErrorBoundary.jsx';
import '../shared/components/ui-states.css';

export default function App() {
  const routes = useRoutes(appRoutes);
  return <ErrorBoundary>{routes}</ErrorBoundary>;
}
