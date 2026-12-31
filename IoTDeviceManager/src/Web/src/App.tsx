import React from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AuthProvider, useAuth } from './auth';
import { AppLayout } from './components/Layout';
import { FullScreenLoader } from './components/UiPrimitives';
import { LoginPage, ForgotPasswordPage, ResetPasswordPage } from './pages/LoginPage';
import { DashboardPage } from './pages/DashboardPage';
import { BrokersPage, BrokerFormPage } from './pages/BrokersPage';
import { DevicesPage, DeviceWizardPage } from './pages/DevicesPage';
import { DeviceDetailPage } from './pages/DeviceDetailPage';
import { UsersPage, UserFormPage } from './pages/UsersPage';
import { RolesPage, RoleFormPage } from './pages/RolesPage';
import { SitesListPage, SiteFormPage } from './pages/SitesPages';
import { DeviceTypesListPage, DeviceTypeFormPage } from './pages/DeviceTypesPages';
import { MqttConsolePage, ReportsPage } from './pages/ConsoleAndReportsPages';
import { AuditPage, SettingsPage, ProfilePage } from './pages/AdminMiscPages';
import { VirtualBenchPage } from './pages/VirtualBenchPage';
import { HelpGuidePage } from './pages/HelpGuidePage';
import { AppearancePage } from './pages/AppearancePage';

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: 1, staleTime: 5000 } },
});

const ProtectedRoute: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user, loading } = useAuth();
  if (loading) return <FullScreenLoader />;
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

            {/* Devices */}
            <Route path="devices" element={<DevicesPage />} />
            <Route path="devices/new" element={<DeviceWizardPage />} />
            <Route path="devices/:id" element={<DeviceDetailPage />} />

            {/* Brokers */}
            <Route path="brokers" element={<BrokersPage />} />
            <Route path="brokers/new" element={<BrokerFormPage />} />
            <Route path="brokers/:id/edit" element={<BrokerFormPage />} />

            {/* Operations Tools */}
            <Route path="console" element={<MqttConsolePage />} />
            <Route path="reports" element={<ReportsPage />} />
            <Route path="simulators" element={<VirtualBenchPage />} />

            {/* Users */}
            <Route path="admin/users" element={<UsersPage />} />
            <Route path="admin/users/new" element={<UserFormPage />} />
            <Route path="admin/users/:id/edit" element={<UserFormPage />} />

            {/* Roles */}
            <Route path="admin/roles" element={<RolesPage />} />
            <Route path="admin/roles/new" element={<RoleFormPage />} />
            <Route path="admin/roles/:id/edit" element={<RoleFormPage />} />

            {/* Sites (separate module) */}
            <Route path="admin/sites" element={<SitesListPage />} />
            <Route path="admin/sites/new" element={<SiteFormPage />} />
            <Route path="admin/sites/:id/edit" element={<SiteFormPage />} />

            {/* Dynamic Device Types (separate module) */}
            <Route path="admin/device-types" element={<DeviceTypesListPage />} />
            <Route path="admin/device-types/new" element={<DeviceTypeFormPage />} />
            <Route path="admin/device-types/:id/edit" element={<DeviceTypeFormPage />} />

            {/* Audit, Settings, Appearance, Help, Profile */}
            <Route path="admin/audit" element={<AuditPage />} />
            <Route path="admin/settings" element={<SettingsPage />} />
            <Route path="appearance" element={<AppearancePage />} />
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
