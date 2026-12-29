import { lazy, Suspense } from 'react';
import { createBrowserRouter, RouterProvider } from 'react-router';
import { RedirectIfAuthenticated, RequireAuth, FullScreenLoader } from '@/features/auth/require-auth';
import { AppLayout } from '@/layouts/app-layout';

const LoginPage = lazy(() => import('@/pages/login-page'));
const RegisterPage = lazy(() => import('@/pages/register-page'));
const OverviewPage = lazy(() => import('@/pages/overview-page'));
const ProjectsPage = lazy(() => import('@/pages/projects-page'));
const ModelPerformancePage = lazy(() => import('@/pages/model-performance-page'));
const ProjectDetailPage = lazy(() => import('@/pages/project-detail-page'));
const LiveMetricsPage = lazy(() => import('@/pages/live-metrics-page'));
const IncidentsPage = lazy(() => import('@/pages/incidents-page'));
const ReportsPage = lazy(() => import('@/pages/reports-page'));
const IncidentDetailPage = lazy(() => import('@/pages/incident-detail-page'));
const SimulationLabPage = lazy(() => import('@/pages/simulation-lab-page'));
const SettingsPage = lazy(() => import('@/pages/settings-page'));
const NotFoundPage = lazy(() => import('@/pages/not-found-page'));
// Phase 3: live monitoring (real SDK telemetry)
const ObservabilityPage = lazy(() => import('@/pages/live/observability-page'));
const InfrastructurePage = lazy(() => import('@/pages/live/infrastructure-page'));
const LiveOverviewPage = lazy(() => import('@/pages/live/live-overview-page'));
const LiveServicesPage = lazy(() => import('@/pages/live/services-page'));
const LiveApiPage = lazy(() => import('@/pages/live/api-performance-page'));
const LiveDatabasePage = lazy(() => import('@/pages/live/database-page'));
const LiveCacheQueuesPage = lazy(() => import('@/pages/live/cache-queues-page'));
const LiveErrorsPage = lazy(() => import('@/pages/live/errors-page'));
const LiveJourneyPage = lazy(() => import('@/pages/live/request-journey-page'));
const LiveIncidentsPage = lazy(() => import('@/pages/live/live-incidents-page'));
const RecoveryPage = lazy(() => import('@/pages/live/recovery-page'));
const CopilotPage = lazy(() => import('@/pages/live/copilot-page'));
const LiveIntegrationsPage = lazy(() => import('@/pages/live/integrations-page'));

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
      { path: 'models', element: <ModelPerformancePage /> },
      { path: 'projects/:projectId', element: <ProjectDetailPage /> },
      { path: 'metrics', element: <LiveMetricsPage /> },
      { path: 'incidents', element: <IncidentsPage /> },
      { path: 'reports', element: <ReportsPage /> },
      { path: 'incidents/:incidentId', element: <IncidentDetailPage /> },
      { path: 'simulation', element: <SimulationLabPage /> },
      { path: 'settings', element: <SettingsPage /> },
      { path: 'live/observability/infrastructure', element: <InfrastructurePage /> },
      { path: 'live/observability/:view', element: <ObservabilityPage /> },
      { path: 'live', element: <LiveOverviewPage /> },
      { path: 'live/services', element: <LiveServicesPage /> },
      { path: 'live/api', element: <LiveApiPage /> },
      { path: 'live/database', element: <LiveDatabasePage /> },
      { path: 'live/cache-queues', element: <LiveCacheQueuesPage /> },
      { path: 'live/errors', element: <LiveErrorsPage /> },
      { path: 'live/requests', element: <LiveJourneyPage /> },
      { path: 'live/incidents', element: <LiveIncidentsPage /> },
      { path: 'live/recovery', element: <RecoveryPage /> },
      { path: 'live/copilot', element: <CopilotPage /> },
      { path: 'live/integrations', element: <LiveIntegrationsPage /> },
      { path: '*', element: <NotFoundPage /> },
    ],
  },
]);

export function App() {
  return <RouterProvider router={router} />;
}
