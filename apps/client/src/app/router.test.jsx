import { matchRoutes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { appRoutes } from './router.jsx';
import { ProtectedRoute } from '../shared/components/ProtectedRoute.jsx';
import { CreateRequestPage } from '../features/requests/pages/CreateRequestPage.jsx';
import { RequestDetailsPage } from '../features/requests/pages/RequestDetailsPage.jsx';
import { EditRequestPage } from '../features/requests/pages/EditRequestPage.jsx';
import { RequestsListPage } from '../features/requests/pages/RequestsListPage.jsx';

function matchedComponent(path) {
  const matches = matchRoutes(appRoutes, path);
  expect(matches).not.toBeNull();
  return matches[matches.length - 1].route.element.type;
}

describe('Request Center routing', () => {
  it('maps /requests to the listing page', () => {
    expect(matchedComponent('/requests')).toBe(RequestsListPage);
  });

  it('maps /requests/create to the create page, not a request id', () => {
    expect(matchedComponent('/requests/create')).toBe(CreateRequestPage);
  });

  it('maps /requests/:id to the details page', () => {
    expect(matchedComponent('/requests/req_1001')).toBe(RequestDetailsPage);
  });

  it('maps /requests/:id/edit to the edit page', () => {
    expect(matchedComponent('/requests/req_1001/edit')).toBe(EditRequestPage);
  });

  it.each([
    '/requests',
    '/requests/create',
    '/requests/req_1001',
    '/requests/req_1001/edit',
  ])('protects %s with the existing authentication guard', (path) => {
    const matches = matchRoutes(appRoutes, path);
    expect(matches.some((match) => match.route.element?.type === ProtectedRoute)).toBe(true);
  });
});
