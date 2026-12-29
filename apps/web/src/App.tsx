import { Suspense, lazy } from 'react';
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

const AdminLoginPage = lazy(() =>
  import('./pages/admin/AdminLoginPage.tsx').then((m) => ({ default: m.AdminLoginPage })),
);
const AdminDashboardPage = lazy(() =>
  import('./pages/admin/AdminDashboardPage.tsx').then((m) => ({ default: m.AdminDashboardPage })),
);
const AdminQuotesPage = lazy(() =>
  import('./pages/admin/AdminQuotesPage.tsx').then((m) => ({ default: m.AdminQuotesPage })),
);
const AdminOrdersPage = lazy(() =>
  import('./pages/admin/AdminOrdersPage.tsx').then((m) => ({ default: m.AdminOrdersPage })),
);
const AdminNotificationsPage = lazy(() =>
  import('./pages/admin/AdminNotificationsPage.tsx').then((m) => ({ default: m.AdminNotificationsPage })),
);
const AdminInventoryPage = lazy(() =>
  import('./pages/admin/AdminInventoryPage.tsx').then((m) => ({ default: m.AdminInventoryPage })),
);
const AdminCataloguePage = lazy(() =>
  import('./pages/admin/AdminCataloguePage.tsx').then((m) => ({ default: m.AdminCataloguePage })),
);
const AdminPricingPage = lazy(() =>
  import('./pages/admin/AdminPricingPage.tsx').then((m) => ({ default: m.AdminPricingPage })),
);
const AdminPrintersPage = lazy(() =>
  import('./pages/admin/AdminPrintersPage.tsx').then((m) => ({ default: m.AdminPrintersPage })),
);
const AdminExpensesPage = lazy(() =>
  import('./pages/admin/AdminExpensesPage.tsx').then((m) => ({ default: m.AdminExpensesPage })),
);
const AdminReportsPage = lazy(() =>
  import('./pages/admin/AdminReportsPage.tsx').then((m) => ({ default: m.AdminReportsPage })),
);
const AdminSettingsPage = lazy(() =>
  import('./pages/admin/AdminSettingsPage.tsx').then((m) => ({ default: m.AdminSettingsPage })),
);

function RouteLoadingFallback() {
  return (
    <div className="container" style={{ padding: '48px 16px' }}>
      <p className="muted">Loading page...</p>
    </div>
  );
}

export function App() {
  return (
    <ConfigProvider>
      <BrowserRouter>
        <Suspense fallback={<RouteLoadingFallback />}>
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
        </Suspense>
      </BrowserRouter>
    </ConfigProvider>
  );
}
