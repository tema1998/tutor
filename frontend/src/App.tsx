import { AnimatePresence, motion } from "framer-motion";
import { useEffect } from "react";
import { Navigate, Outlet, Route, Routes, useLocation } from "react-router-dom";
import { useAuth } from "./auth";
import { CookieBanner } from "./components/bits";
import { useI18n } from "./i18n";
import Shell from "./components/Shell";
import AdminPortal from "./pages/AdminPortal";
import AuthPage from "./pages/AuthPage";
import Billing from "./pages/Billing";
import Changelog from "./pages/Changelog";
import Dashboard from "./pages/Dashboard";
import Download from "./pages/Download";
import Exam from "./pages/Exam";
import Family from "./pages/Family";
import FamilyLink, { PENDING_INVITE } from "./pages/FamilyLink";
import Landing from "./pages/Landing";
import Legal from "./pages/Legal";
import { ForgotPassword, ResetPassword } from "./pages/PasswordReset";
import Settings from "./pages/Settings";
import Mistakes from "./pages/Mistakes";
import StatsPage from "./pages/StatsPage";
import SubjectPage from "./pages/SubjectPage";
import TopicTheory from "./pages/TopicTheory";
import Trainer from "./pages/Trainer";
import VerifyEmail from "./pages/VerifyEmail";

function Protected() {
  const { user, loading } = useAuth();
  if (loading) return <div className="splash"><div className="spinner" /></div>;
  if (!user) return <Navigate to="/login" replace />;
  if (user.role === "parent" && sessionStorage.getItem(PENDING_INVITE)) return <Navigate to="/family/link" replace />;
  return <Shell><Outlet /></Shell>;
}

function GuestOnly() {
  const { user, loading } = useAuth();
  if (loading) return <div className="splash"><div className="spinner" /></div>;
  return user ? <Navigate to="/app" replace /> : <Outlet />;
}

const TITLES: [RegExp, keyof ReturnType<typeof useI18n>["t"]["titles"]][] = [
  [/^\/download\/?$/, "download"], [/^\/$/, "home"], [/^\/login/, "login"], [/^\/register/, "register"], [/^\/(forgot|reset)-password/, "reset"],
  [/^\/app\/settings/, "settings"], [/^\/app\/billing/, "billing"], [/^\/app\/changelog/, "changelog"],
  [/^\/app\/subjects/, "subject"], [/^\/app\/train/, "train"], [/^\/app\/exams/, "exam"], [/^\/app\/stats/, "stats"],
  [/^\/(app\/)?family/, "family"], [/^\/app/, "app"], [/^\/legal/, "legal"],
];

export default function App() {
  const loc = useLocation();
  const { t } = useI18n();
  useEffect(() => { window.scrollTo({ top: 0, behavior: "instant" }); }, [loc.pathname]);
  useEffect(() => {
    const key = loc.pathname === (import.meta.env.VITE_ADMIN_PATH || "/control-room") ? "admin" : TITLES.find(([re]) => re.test(loc.pathname))?.[1] ?? "verify";
    document.title = `${t.titles[key]} — Skillio`;
  }, [loc.pathname, t]);
  return (
    <>
      <a className="skip-link" href="#main-content">{t.common.skipLink}</a>
      <div className="aurora" aria-hidden />
      <AnimatePresence mode="wait">
        <motion.div key={loc.pathname.split("/")[1] + (loc.pathname.startsWith("/app") ? "app" : loc.pathname)}
          initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.22 }}>
          <Routes location={loc}>
            <Route path={import.meta.env.VITE_ADMIN_PATH || "/control-room"} element={<AdminPortal />} />
            <Route path="/" element={<Landing />} />
            <Route path="/download" element={<Download />} />
            <Route path="/legal/:doc" element={<Legal />} />
            <Route path="/verify-email" element={<VerifyEmail />} />
            <Route path="/confirm-email" element={<VerifyEmail change />} />
            <Route path="/reset-password" element={<ResetPassword />} />
            <Route path="/family/link" element={<FamilyLink />} />
            <Route element={<GuestOnly />}>
              <Route path="/forgot-password" element={<ForgotPassword />} />
              <Route path="/login" element={<AuthPage mode="login" />} />
              <Route path="/register" element={<AuthPage mode="register" />} />
            </Route>
            <Route path="/app" element={<Protected />}>
              <Route index element={<Dashboard />} />
              <Route path="subjects/:id" element={<SubjectPage />} />
              <Route path="subjects/:id/topics/:topicId" element={<TopicTheory />} />
              <Route path="train/:subject" element={<Trainer />} />
              <Route path="exams/:id" element={<Exam />} />
              <Route path="stats" element={<StatsPage />} />
              <Route path="mistakes" element={<Mistakes />} />
              <Route path="family" element={<Family />} />
              <Route path="settings" element={<Settings />} />
              <Route path="billing" element={<Billing />} />
              <Route path="changelog" element={<Changelog />} />

            </Route>
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </motion.div>
      </AnimatePresence>
      <footer style={{ padding: "12px 20px", textAlign: "center", fontSize: 14, opacity: 0.65 }}>
        {t.common.version(import.meta.env.VITE_APP_VERSION, import.meta.env.VITE_BUILD_TIME)}
      </footer>
      <CookieBanner />
    </>
  );
}
