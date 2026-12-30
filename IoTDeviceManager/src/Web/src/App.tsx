import React from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AuthProvider, useAuth } from './auth';
import { AppLayout } from './components/Layout';
import { LoginPage, ForgotPasswordPage, ResetPasswordPage } from './pages/LoginPage';
import { DashboardPage } from './pages/DashboardPage';
import { BrokersPage } from './pages/BrokersPage';
import { DevicesPage } from './pages/DevicesPage';
import { DeviceDetailPage } from './pages/DeviceDetailPage';
import { UsersPage } from './pages/UsersPage';
import { RolesPage } from './pages/RolesPage';
import { MqttConsolePage, ReportsPage } from './pages/ConsoleAndReportsPages';
import { SitesPage, AuditPage, SettingsPage, ProfilePage } from './pages/AdminMiscPages';
import { VirtualBenchPage } from './pages/VirtualBenchPage';
import { HelpGuidePage } from './pages/HelpGuidePage';

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: 1, staleTime: 5000 } },
});

const ProtectedRoute: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user, loading } = useAuth();
  if (loading) {
    return (
      <div className="min-vh-100 d-grid place-items-center text-muted">
        <div>Loading session...</div>
      </div>
    );
  }
  if (!user) return <Navigate to="/login" replace />;
  return <>{children}</>;
};

export const App: React.FC = () => (
  <QueryClientProvider client={queryClient}>
    <AuthProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/forgot-password" element={<ForgotPasswordPage />} />
          <Route path="/reset-password" element={<ResetPasswordPage />} />
          <Route
            path="/"
            element={
              <ProtectedRoute>
                <AppLayout />
              </ProtectedRoute>
            }
          >
            <Route index element={<DashboardPage />} />
            <Route path="devices" element={<DevicesPage />} />
            <Route path="devices/:id" element={<DeviceDetailPage />} />
            <Route path="brokers" element={<BrokersPage />} />
            <Route path="console" element={<MqttConsolePage />} />
            <Route path="reports" element={<ReportsPage />} />
            <Route path="simulators" element={<VirtualBenchPage />} />
            <Route path="admin/users" element={<UsersPage />} />
            <Route path="admin/roles" element={<RolesPage />} />
            <Route path="admin/sites" element={<SitesPage />} />
            <Route path="admin/audit" element={<AuditPage />} />
            <Route path="admin/settings" element={<SettingsPage />} />
            <Route path="help" element={<HelpGuidePage />} />
            <Route path="profile" element={<ProfilePage />} />
          </Route>
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  </QueryClientProvider>
);

export default App;
