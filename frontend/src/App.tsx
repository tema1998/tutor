import { AnimatePresence, motion } from "framer-motion";
import { useEffect } from "react";
import { Navigate, Outlet, Route, Routes, useLocation } from "react-router-dom";
import { useAuth } from "./auth";
import { CookieBanner } from "./components/bits";
import { useI18n } from "./i18n";
import Shell from "./components/Shell";
import Admin from "./pages/Admin";
import AuthPage from "./pages/AuthPage";
import Billing from "./pages/Billing";
import Changelog from "./pages/Changelog";
import Dashboard from "./pages/Dashboard";
import Landing from "./pages/Landing";
import Legal from "./pages/Legal";
import { ForgotPassword, ResetPassword } from "./pages/PasswordReset";
import Settings from "./pages/Settings";
import VerifyEmail from "./pages/VerifyEmail";

function Protected() {
  const { user, loading } = useAuth();
  if (loading) return <div className="splash"><div className="spinner" /></div>;
  return user ? <Shell><Outlet /></Shell> : <Navigate to="/login" replace />;
}

function GuestOnly() {
  const { user, loading } = useAuth();
  if (loading) return <div className="splash"><div className="spinner" /></div>;
  return user ? <Navigate to="/app" replace /> : <Outlet />;
}

export default function App() {
  const loc = useLocation();
  const { t } = useI18n();
  useEffect(() => { window.scrollTo({ top: 0, behavior: "instant" }); }, [loc.pathname]);
  useEffect(() => {
    const p = loc.pathname, n = t.titles;
    const title = p === "/" ? n.home : p === "/login" ? n.login : p === "/register" ? n.register : p === "/forgot-password" || p === "/reset-password" ? n.reset : p === "/app/settings" ? n.settings : p === "/app/billing" ? n.billing : p === "/app/changelog" ? n.changelog : p === "/app/admin" ? n.admin : p === "/app" ? n.app : p.startsWith("/legal") ? n.legal : n.verify;
    document.title = `${title} — Nova`;
  }, [loc.pathname, t]);
  return (
    <>
      <a className="skip-link" href="#main-content">{t.common.skipLink}</a>
      <div className="aurora" aria-hidden />
      <AnimatePresence mode="wait">
        <motion.div key={loc.pathname.split("/")[1] + (loc.pathname.startsWith("/app") ? "app" : loc.pathname)}
          initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.22 }}>
          <Routes location={loc}>
            <Route path="/" element={<Landing />} />
            <Route path="/legal/:doc" element={<Legal />} />
            <Route path="/verify-email" element={<VerifyEmail />} />
            <Route path="/confirm-email" element={<VerifyEmail change />} />
            <Route path="/reset-password" element={<ResetPassword />} />
            <Route element={<GuestOnly />}>
              <Route path="/forgot-password" element={<ForgotPassword />} />
              <Route path="/login" element={<AuthPage mode="login" />} />
              <Route path="/register" element={<AuthPage mode="register" />} />
            </Route>
            <Route path="/app" element={<Protected />}>
              <Route index element={<Dashboard />} />
              <Route path="settings" element={<Settings />} />
              <Route path="billing" element={<Billing />} />
              <Route path="changelog" element={<Changelog />} />
              <Route path="admin" element={<Admin />} />
            </Route>
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </motion.div>
      </AnimatePresence>
      <CookieBanner />
    </>
  );
}
