
import React from 'react';
import {
  BrowserRouter,
  Routes,
  Route,
  Navigate,
  useNavigate
} from 'react-router-dom';

import { AuthProvider, useAuth } from './context/AuthContext';
import { CartProvider } from './context/CartContext';
import { Toaster } from './components/ui/sonner';

// Pages
import LandingPage from './pages/LandingPage';
import AuthPage from './pages/AuthPage';
import ForgotPasswordPage from './pages/ForgotPasswordPage';
import ProductsPage from './pages/ProductsPage';
import CartPage from './pages/CartPage';
import CheckoutPage from './pages/CheckoutPage';
import OrdersPage from './pages/OrdersPage';
import AdminDashboard from './pages/AdminDashboard';

import './App.css';

// Logout and user information
const CustomerSessionBar = () => {
  const { user, logout, loading } = useAuth();
  const navigate = useNavigate();

  if (loading || !user) {
    return null;
  }

  const handleLogout = async () => {
    await logout();
    navigate('/', { replace: true });
  };

  return (
    <div className="theme-header border-b border-border shadow-sm px-4 sm:px-6 py-3 flex items-center justify-between gap-3">

      <div>
        <p className="font-semibold text-foreground">
          Welcome, {user.name || user.email}
        </p>

        <p className="text-xs text-muted-foreground">
          {user.role === 'admin'
            ? 'Administrator'
            : 'Customer'}
        </p>
      </div>

      <button
        type="button"
        onClick={handleLogout}
        className="theme-logout px-5 py-2 rounded-lg font-medium transition-colors"
      >
        Logout
      </button>

    </div>
  );
};

// Protected Route Components
const ProtectedRoute = ({ children, adminOnly = false }) => {
  const { user, loading } = useAuth();

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        Loading...
      </div>
    );
  }

  if (!user) {
    return (
      <Navigate
        to={adminOnly ? '/admin/login' : '/login'}
        replace
      />
    );
  }

  if (adminOnly && user.role !== 'admin') {
    return <Navigate to="/admin/login" replace />;
  }

  if (!adminOnly && user.role === 'admin') {
    return <Navigate to="/admin" replace />;
  }

  return children;
};

// Public Customer Route
const PublicRoute = ({ children }) => {
  const { user, loading } = useAuth();

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        Loading...
      </div>
    );
  }

  if (user) {
    return (
      <Navigate
        to={user.role === 'admin' ? '/admin' : '/products'}
        replace
      />
    );
  }

  return children;
};

// Application Routes
function AppRoutes() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <CartProvider>

          {/* Logout button for logged-in users */}
          <CustomerSessionBar />

          <Routes>

            {/* Home Page */}
            <Route
              path="/"
              element={<LandingPage />}
            />

            {/* Customer Login */}
            <Route
              path="/login"
              element={
                <PublicRoute>
                  <AuthPage key="customer" isAdmin={false} />
                </PublicRoute>
              }
            />

            {/* Separate Admin Login */}
            <Route
              path="/admin/login"
              element={
                <AuthPage key="admin" isAdmin={true} />
              }
            />

            {/* Forgot Password */}
            <Route
              path="/forgot-password"
              element={<ForgotPasswordPage />}
            />

            {/* Customer Routes */}
            <Route
              path="/products"
              element={
                <ProtectedRoute>
                  <ProductsPage />
                </ProtectedRoute>
              }
            />

            <Route
              path="/cart"
              element={
                <ProtectedRoute>
                  <CartPage />
                </ProtectedRoute>
              }
            />

            <Route
              path="/checkout"
              element={
                <ProtectedRoute>
                  <CheckoutPage />
                </ProtectedRoute>
              }
            />

            <Route
              path="/orders"
              element={
                <ProtectedRoute>
                  <OrdersPage />
                </ProtectedRoute>
              }
            />

            <Route
              path="/orders/:orderId"
              element={
                <ProtectedRoute>
                  <OrdersPage />
                </ProtectedRoute>
              }
            />

            {/* Admin Dashboard */}
            <Route
              path="/admin"
              element={
                <ProtectedRoute adminOnly>
                  <AdminDashboard />
                </ProtectedRoute>
              }
            />

            {/* Fallback */}
            <Route
              path="*"
              element={<Navigate to="/" replace />}
            />

          </Routes>

          <Toaster position="top-right" richColors />

        </CartProvider>
      </AuthProvider>
    </BrowserRouter>
  );
}

function App() {
  return <AppRoutes />;
}

export default App;
