import { StrictMode } from "react";
import { MotionConfig } from "framer-motion";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import App from "./App";
import { AuthProvider } from "./auth";
import { I18nProvider } from "./i18n";
import { ToastProvider } from "./toast";
import "@fontsource-variable/inter";
import "@fontsource-variable/space-grotesk";
import "./styles.css";
import "./experience.css";
import "./learn.css";

const saved = localStorage.getItem("theme");
document.documentElement.dataset.theme = saved === "dark" ? "dark" : "light";
document.querySelector('meta[name="theme-color"]')?.setAttribute("content", saved === "dark" ? "#191b18" : "#f4f2ec");

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <MotionConfig reducedMotion="user">
      <I18nProvider>
        <BrowserRouter>
          <ToastProvider>
            <AuthProvider>
              <App />
            </AuthProvider>
          </ToastProvider>
        </BrowserRouter>
      </I18nProvider>
    </MotionConfig>
  </StrictMode>,
);
