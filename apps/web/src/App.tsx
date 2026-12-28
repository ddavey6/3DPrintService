import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { ConfigProvider } from './context/ConfigContext.tsx';
import { PublicLayout } from './components/PublicLayout.tsx';
import { AdminLayout } from './components/AdminLayout.tsx';
import { HomePage } from './pages/HomePage.tsx';
import { EstimatePage } from './pages/EstimatePage.tsx';
import { QuoteRequestPage } from './pages/QuoteRequestPage.tsx';
import { MaterialsPage } from './pages/MaterialsPage.tsx';
import { TrackOrderPage } from './pages/TrackOrderPage.tsx';
import { PoliciesPage } from './pages/PoliciesPage.tsx';
import { AdminLoginPage } from './pages/admin/AdminLoginPage.tsx';
import { AdminDashboardPage } from './pages/admin/AdminDashboardPage.tsx';
import { AdminQuotesPage } from './pages/admin/AdminQuotesPage.tsx';
import { AdminOrdersPage } from './pages/admin/AdminOrdersPage.tsx';
import { AdminNotificationsPage } from './pages/admin/AdminNotificationsPage.tsx';
import { AdminInventoryPage } from './pages/admin/AdminInventoryPage.tsx';
import { AdminCataloguePage } from './pages/admin/AdminCataloguePage.tsx';
import { AdminPricingPage } from './pages/admin/AdminPricingPage.tsx';
import { AdminPrintersPage } from './pages/admin/AdminPrintersPage.tsx';
import { AdminExpensesPage } from './pages/admin/AdminExpensesPage.tsx';
import { AdminReportsPage } from './pages/admin/AdminReportsPage.tsx';
import { AdminSettingsPage } from './pages/admin/AdminSettingsPage.tsx';

export function App() {
  return (
    <ConfigProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/" element={<PublicLayout><HomePage /></PublicLayout>} />
          <Route path="/estimate" element={<PublicLayout><EstimatePage /></PublicLayout>} />
          <Route path="/quote" element={<PublicLayout><QuoteRequestPage /></PublicLayout>} />
          <Route path="/materials" element={<PublicLayout><MaterialsPage /></PublicLayout>} />
          <Route path="/track" element={<PublicLayout><TrackOrderPage /></PublicLayout>} />
          <Route path="/track/:token" element={<PublicLayout><TrackOrderPage /></PublicLayout>} />
          <Route path="/policies" element={<PublicLayout><PoliciesPage /></PublicLayout>} />

          <Route path="/admin/login" element={<AdminLoginPage />} />
          <Route path="/admin" element={<AdminLayout><AdminDashboardPage /></AdminLayout>} />
          <Route path="/admin/quotes" element={<AdminLayout><AdminQuotesPage /></AdminLayout>} />
          <Route path="/admin/orders" element={<AdminLayout><AdminOrdersPage /></AdminLayout>} />
          <Route path="/admin/inventory" element={<AdminLayout><AdminInventoryPage /></AdminLayout>} />
          <Route path="/admin/catalogue" element={<AdminLayout><AdminCataloguePage /></AdminLayout>} />
          <Route path="/admin/pricing" element={<AdminLayout><AdminPricingPage /></AdminLayout>} />
          <Route path="/admin/printers" element={<AdminLayout><AdminPrintersPage /></AdminLayout>} />
          <Route path="/admin/expenses" element={<AdminLayout><AdminExpensesPage /></AdminLayout>} />
          <Route path="/admin/reports" element={<AdminLayout><AdminReportsPage /></AdminLayout>} />
          <Route path="/admin/notifications" element={<AdminLayout><AdminNotificationsPage /></AdminLayout>} />
          <Route path="/admin/settings" element={<AdminLayout><AdminSettingsPage /></AdminLayout>} />

          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
    </ConfigProvider>
  );
}
