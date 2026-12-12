import { motion } from "framer-motion";
import { ArrowUpRight, Check, Fingerprint, Settings2, ShieldCheck } from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../auth";
import { Orbit } from "../components/bits";
import { nl, useI18n } from "../i18n";
import { useInbox, wasUsed } from "../inbox";

export default function Dashboard() {
  const { user } = useAuth();
  const { t, locale } = useI18n();
  const { setPaletteOpen } = useInbox();
  const d = t.dashboard;
  const name = user!.full_name.trim().split(/\s+/)[0];
  const [used, setUsed] = useState(0);
  useEffect(() => {
    const on = () => setUsed((n) => n + 1);
    window.addEventListener("nova:used", on);
    return () => window.removeEventListener("nova:used", on);
  }, []);
  const steps: { title: string; text: string; done: boolean; link?: string; action?: string; palette?: boolean }[] = [
    { title: d.verifyTitle, text: user!.email_verified ? d.verifyDone : d.verifyTodo, done: user!.email_verified },
    { title: d.nameTitle, text: d.nameText, done: Boolean(user!.full_name.trim()), link: "/app/settings", action: d.nameAction },
    { title: d.loginTitle, text: user!.has_password ? d.loginPassword : d.loginGoogle, done: user!.has_password, link: "/app/settings", action: d.loginAction },
    { title: d.paletteTitle, text: used || wasUsed("palette") ? d.paletteDone : d.paletteText, done: Boolean(used || wasUsed("palette")), palette: true, action: d.paletteAction },
  ];
  const completed = steps.filter(step => step.done).length;
  return (
    <>
      <motion.div className="page-head dashboard-head" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }}>
        <div><span className="eyebrow">{d.eyebrow}</span><h1>{name ? d.hello(name) : d.helloAnon}</h1><p className="muted">{d.lead}</p></div>
        <Link className="btn" to="/app/settings"><Settings2 size={15} /> {d.customize}</Link>
      </motion.div>
      <div className="dashboard-grid">
        <motion.section className="welcome-panel" initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }}>
          <span className="eyebrow">{d.welcomeEyebrow}</span><h2>{nl(d.welcomeTitle)}<span className="orange-dot">.</span></h2><p>{d.welcomeText}</p><Orbit />
        </motion.section>
        <section className="account-panel glass" aria-labelledby="account-title">
          <div className="panel-top"><h2 id="account-title">{d.account}</h2><Fingerprint size={21} /></div>
          <dl className="account-facts">
            <div><dt>{t.common.email}</dt><dd className={user!.email_verified ? "status-label" : ""}>{user!.email_verified && <Check size={12} />}{user!.email_verified ? d.emailVerified : d.emailPending}</dd></div>
            <div><dt>{d.signIn}</dt><dd>{[user!.has_password && t.common.password, user!.has_google && "Google"].filter(Boolean).join(" + ") || "Email"}</dd></div>
            <div><dt>{d.since}</dt><dd>{new Date(user!.created_at).toLocaleDateString(locale, { day: "numeric", month: "short", year: "numeric" })}</dd></div>
          </dl>
        </section>
      </div>
      <section className="onboarding glass" aria-labelledby="onboarding-title">
        <div className="panel-top"><h2 id="onboarding-title">{d.onboarding}</h2><span className="progress-count">{completed} / {steps.length}</span></div>
        <div className="progress-track" role="progressbar" aria-label={d.progressLabel} aria-valuenow={completed} aria-valuemin={0} aria-valuemax={steps.length}>{steps.map((step, i) => <span className={step.done ? "complete" : ""} key={i} />)}</div>
        {steps.map((step, i) => <div className="checklist-item" key={i}><span className={`step-icon ${step.done ? "done" : ""}`}>{step.done ? <Check size={15} aria-label={d.done} /> : `0${i + 1}`}</span><div><h3>{step.title}</h3><p>{step.text}</p></div>{step.link ? <Link className="text-link" to={step.link}>{step.done ? d.change : step.action}<ArrowUpRight size={14} /></Link>
          : step.palette ? <button className="text-link" onClick={() => setPaletteOpen(true)}>{step.action}<ArrowUpRight size={14} /></button> : null}</div>)}
      </section>
      <div className="dashboard-bottom"><ShieldCheck size={15} /><span>{d.bottom}</span><Link to="/legal/privacy">{d.privacyLink} <span aria-hidden="true">↗</span></Link></div>
    </>
  );
}
