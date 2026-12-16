import { lazy, Suspense } from 'react';
import { createBrowserRouter, RouterProvider } from 'react-router';
import { RedirectIfAuthenticated, RequireAuth, FullScreenLoader } from '@/features/auth/require-auth';
import { AppLayout } from '@/layouts/app-layout';

const LoginPage = lazy(() => import('@/pages/login-page'));
const RegisterPage = lazy(() => import('@/pages/register-page'));
const OverviewPage = lazy(() => import('@/pages/overview-page'));
const ProjectsPage = lazy(() => import('@/pages/projects-page'));
const ProjectDetailPage = lazy(() => import('@/pages/project-detail-page'));
const LiveMetricsPage = lazy(() => import('@/pages/live-metrics-page'));
const IncidentsPage = lazy(() => import('@/pages/incidents-page'));
const IncidentDetailPage = lazy(() => import('@/pages/incident-detail-page'));
const SimulationLabPage = lazy(() => import('@/pages/simulation-lab-page'));
const SettingsPage = lazy(() => import('@/pages/settings-page'));
const NotFoundPage = lazy(() => import('@/pages/not-found-page'));

const router = createBrowserRouter([
  {
    path: '/login',
    element: (
      <RedirectIfAuthenticated>
        <Suspense fallback={<FullScreenLoader />}>
          <LoginPage />
        </Suspense>
      </RedirectIfAuthenticated>
    ),
  },
  {
    path: '/register',
    element: (
      <RedirectIfAuthenticated>
        <Suspense fallback={<FullScreenLoader />}>
          <RegisterPage />
        </Suspense>
      </RedirectIfAuthenticated>
    ),
  },
  {
    path: '/',
    element: (
      <RequireAuth>
        <AppLayout />
      </RequireAuth>
    ),
    children: [
      { index: true, element: <OverviewPage /> },
      { path: 'projects', element: <ProjectsPage /> },
      { path: 'projects/:projectId', element: <ProjectDetailPage /> },
      { path: 'metrics', element: <LiveMetricsPage /> },
      { path: 'incidents', element: <IncidentsPage /> },
      { path: 'incidents/:incidentId', element: <IncidentDetailPage /> },
      { path: 'simulation', element: <SimulationLabPage /> },
      { path: 'settings', element: <SettingsPage /> },
      { path: '*', element: <NotFoundPage /> },
    ],
  },
]);

export function App() {
  return <RouterProvider router={router} />;
}
