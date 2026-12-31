import { lazy } from 'react';
import {
  createBrowserRouter,
  createRoutesFromElements,
  RouterProvider,
  Route,
  Navigate,
  Outlet,
} from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { supabase } from './lib/supabase';
import { I18nProvider } from './i18n/I18nProvider';
import { AuthProvider } from './auth/AuthProvider';
import { RequireAuth } from './auth/RequireAuth';
import { RequireManager } from './auth/RequireManager';
import { RequireRole } from './auth/RequireRole';
import { RequireSuperAdmin } from './auth/RequireSuperAdmin';
import { ToastProvider } from './components/ui/Toast';
import { UnsavedChangesProvider } from './components/ui/UnsavedChangesProvider';
import { AppShell } from './components/layout/AppShell';
import { DataSyncProvider } from './components/data/DataSyncProvider';

import { LoginPage } from './pages/LoginPage';
import { ConfigErrorPage } from './pages/ConfigErrorPage';
import { NotFoundPage } from './pages/NotFoundPage';
import { TodayPage } from './pages/TodayPage';
import { setupQueryPersistence } from './lib/queryPersister';

// Route-level code splitting for heavy pages (Reports/Recharts/XLSX, Attendance, Calendar, Settings)
const CalendarPage = lazy(() =>
  import('./pages/CalendarPage').then((m) => ({ default: m.CalendarPage }))
);
const BookingsPage = lazy(() =>
  import('./pages/BookingsPage').then((m) => ({ default: m.BookingsPage }))
);
const NewBookingPage = lazy(() =>
  import('./pages/NewBookingPage').then((m) => ({ default: m.NewBookingPage }))
);
const BookingDetailPage = lazy(() =>
  import('./pages/BookingDetailPage').then((m) => ({ default: m.BookingDetailPage }))
);
const GuestsPage = lazy(() =>
  import('./pages/GuestsPage').then((m) => ({ default: m.GuestsPage }))
);
const GuestDetailPage = lazy(() =>
  import('./pages/GuestDetailPage').then((m) => ({ default: m.GuestDetailPage }))
);
const ReportsPage = lazy(() =>
  import('./pages/ReportsPage').then((m) => ({ default: m.ReportsPage }))
);
const UnitRevenuePage = lazy(() =>
  import('./pages/UnitRevenuePage').then((m) => ({ default: m.UnitRevenuePage }))
);
const SettingsPage = lazy(() =>
  import('./pages/SettingsPage').then((m) => ({ default: m.SettingsPage }))
);
const AttendancePage = lazy(() =>
  import('./pages/AttendancePage').then((m) => ({ default: m.AttendancePage }))
);
const DailyClosePage = lazy(() =>
  import('./pages/DailyClosePage').then((m) => ({ default: m.DailyClosePage }))
);
const ManagerDashboardPage = lazy(() =>
  import('./pages/ManagerDashboardPage').then((m) => ({ default: m.ManagerDashboardPage }))
);
const PlatformAdminPage = lazy(() =>
  import('./pages/PlatformAdminPage').then((m) => ({ default: m.PlatformAdminPage }))
);

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      refetchOnWindowFocus: false,
      staleTime: 1000 * 60 * 5, // 5 min cache
      gcTime: 1000 * 60 * 60 * 24 * 7, // 7 days in memory / persister
    },
  },
});

setupQueryPersistence(queryClient);

const router = createBrowserRouter(
  createRoutesFromElements(
    <Route
      element={
        <UnsavedChangesProvider>
          <Outlet />
        </UnsavedChangesProvider>
      }
    >
      <Route path="/login" element={<LoginPage />} />

      <Route
        element={
          <RequireAuth>
            <AppShell />
          </RequireAuth>
        }
      >
        <Route path="/" element={<TodayPage />} />
        <Route path="/calendar" element={<CalendarPage />} />
        <Route path="/bookings" element={<BookingsPage />} />
        <Route path="/bookings/new" element={<NewBookingPage />} />
        <Route path="/bookings/:id" element={<BookingDetailPage />} />
        <Route path="/guests" element={<GuestsPage />} />
        <Route path="/guests/:id" element={<GuestDetailPage />} />
        <Route path="/closing" element={<DailyClosePage />} />
        <Route
          path="/manager"
          element={
            <RequireManager>
              <ManagerDashboardPage />
            </RequireManager>
          }
        />
        <Route
          path="/platform"
          element={
            <RequireSuperAdmin>
              <PlatformAdminPage />
            </RequireSuperAdmin>
          }
        />
        <Route
          path="/attendance"
          element={
            <RequireManager>
              <AttendancePage />
            </RequireManager>
          }
        />
        <Route
          path="/reports"
          element={
            <RequireRole allowedRoles={['manager', 'accountant']}>
              <ReportsPage />
            </RequireRole>
          }
        />
        <Route
          path="/reports/units"
          element={
            <RequireRole allowedRoles={['manager', 'accountant']}>
              <UnitRevenuePage />
            </RequireRole>
          }
        />
        <Route
          path="/unit-revenue"
          element={<Navigate to="/reports/units" replace />}
        />
        <Route
          path="/settings"
          element={
            <RequireManager>
              <SettingsPage />
            </RequireManager>
          }
        />
      </Route>

      <Route path="/404" element={<NotFoundPage />} />
      <Route path="*" element={<Navigate to="/404" replace />} />
    </Route>
  ),
  { basename: '/admin' }
);

export default function App() {
  if (!supabase) {
    return (
      <I18nProvider>
        <ConfigErrorPage />
      </I18nProvider>
    );
  }

  return (
    <QueryClientProvider client={queryClient}>
      <I18nProvider>
        <ToastProvider>
          <AuthProvider>
            <DataSyncProvider>
              <RouterProvider router={router} />
            </DataSyncProvider>
          </AuthProvider>
        </ToastProvider>
      </I18nProvider>
    </QueryClientProvider>
  );
}
