import { motion } from "framer-motion";
import { ArrowDown, ArrowUpRight, Check, ChevronDown, Dumbbell, Layers3, LockKeyhole, Plus, Timer, TrendingUp } from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api";
import { useAuth } from "../auth";
import { Logo, Orbit } from "../components/bits";
import PublicHeader from "../components/PublicHeader";
import { PlanCards, type Plan } from "../components/Plans";
import { QuoteCard } from "../components/Quote";
import { nl, useI18n } from "../i18n";

const moduleMeta = [
  { icon: Dumbbell, number: "01", code: "тренажёр / по темам" },
  { icon: Timer, number: "02", code: "пробный тест / формат ЦТ" },
  { icon: TrendingUp, number: "03", code: "прогресс / ИИ-разборы" },
];

export default function Landing() {
  const { user } = useAuth();
  const { t } = useI18n();
  const l = t.landing;
  const modules = moduleMeta.map((m, i) => ({ ...m, ...l.modules[i] }));
  const [active, setActive] = useState(0);
  const [plans, setPlans] = useState<Plan[]>([]);
  useEffect(() => { api<Plan[]>("/billing/plans").then(setPlans).catch(() => {}); }, []);
  const selected = modules[active];
  const destination = user ? "/app" : "/register";
  return (
    <div className="landing">
      <PublicHeader pricingAvailable={plans.length > 0} />

      <main id="main-content">
        <section className="hero" aria-labelledby="hero-title">
          <div className="hero-copy">
            <div className="eyebrow"><span className="status-dot" /> {l.heroEyebrow}</div>
            <motion.h1 id="hero-title" initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.65 }}>
              {nl(l.heroTitle)}<br /><span className="hero-last">{l.heroLast}<span className="orange-dot">.</span></span>
            </motion.h1>
            <p className="hero-description">{l.heroDesc[0]}<br />{l.heroDesc[1]}<br className="desktop-break" /> {l.heroDesc[2]}</p>
            <div className="hero-actions">
              <Link className="btn primary lg" to={destination}>{user ? l.openSpace : l.createSpace}<ArrowUpRight size={20} /></Link>
              <a className="text-link" href="#inside">{l.explore} <ArrowDown size={16} /></a>
              <Link className="text-link" to="/download">{t.android.nav}<ArrowUpRight size={16} /></Link>
            </div>
            <div className="hero-note"><span className="tiny-cross">+</span> {l.heroNote}</div>
          </div>
          <motion.div className="hero-art" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 1 }}>
            <div className="art-top"><span>{l.artTop}</span><Plus size={18} /></div>
            <Orbit />
            <div className="orbit-label label-one"><span className="status-dot" /> {l.idea}</div>
            <div className="orbit-label label-two"><span className="label-cross">↗</span> {l.launch}</div>
            <div className="art-bottom"><span>{l.artBottom}</span><span className="coordinate">N / 001</span></div>
          </motion.div>
          <div className="hero-caption"><span>{l.caption}</span><span>{l.scroll} <ArrowDown size={13} /></span></div>
        </section>

        <div className="foundation-strip" aria-label={l.stripLabel}>
          <span className="eyebrow">{nl(l.stripEyebrow)}</span>
          {l.techNames.map((name, i) => <span key={name}>{name}<span className="tech-detail"> / {l.tech[i]}</span></span>)}
        </div>

        <section className="section-block" id="inside" aria-labelledby="inside-title">
          <div className="section-heading"><div><span className="eyebrow section-kicker">{l.insideKicker}</span><h2 id="inside-title">{l.insideTitle}<br /><span className="muted">{l.insideMuted}</span></h2></div><p>{nl(l.insideText)}</p></div>
          <div className="module-layout">
            <div className="module-selector" role="tablist" aria-label={l.modulesLabel} aria-orientation="vertical">
              {modules.map(({ icon: Icon, label, number }, i) => (
                <button key={number} id={`module-tab-${i}`} role="tab" aria-selected={active === i} aria-controls={`module-panel-${i}`} tabIndex={active === i ? 0 : -1} className={`module-tab ${active === i ? "selected" : ""}`} onClick={() => setActive(i)} onKeyDown={(e) => {
                  let next = i;
                  if (e.key === "ArrowDown") next = (i + 1) % modules.length;
                  else if (e.key === "ArrowUp") next = (i + modules.length - 1) % modules.length;
                  else if (e.key === "Home") next = 0;
                  else if (e.key === "End") next = modules.length - 1;
                  else return;
                  e.preventDefault(); setActive(next); document.getElementById(`module-tab-${next}`)?.focus();
                }}><span className="mono">{number}</span><Icon size={20} /><span>{label}</span><ArrowUpRight className="tab-arrow" size={18} /></button>
              ))}
              <div className="module-footnote"><Layers3 size={17} /><span>{nl(l.footnote)}</span></div>
            </div>
            <div className="module-panel" role="tabpanel" id={`module-panel-${active}`} aria-labelledby={`module-tab-${active}`} tabIndex={0}>
              <div className="module-panel-copy"><span className="eyebrow">{selected.code}</span><h3>{selected.title}</h3><p>{selected.text}</p><div className="tags">{selected.tags.map(tag => <span key={tag}>{tag}</span>)}</div></div>
              <div className="identity-preview" aria-label={l.previewLabel}>
                <span className="preview-label mono">SKILLIO / {selected.number}</span>
                <div className="identity-symbol"><selected.icon size={58} strokeWidth={1} /></div>
                <span className="identity-status"><Check size={14} />{selected.status}</span>
                <span className="preview-caption">{l.previewCaption}</span>
              </div>
            </div>
          </div>
        </section>

        <section className="android-promo" aria-labelledby="android-promo-title">
          <div><span className="eyebrow">{t.android.eyebrow}</span><h2 id="android-promo-title">{t.android.title}</h2><p>{t.android.lead}</p>
            <Link className="btn primary lg" to="/download">{t.android.discover}<ArrowUpRight size={20} /></Link>
            <small className="muted">{t.android.note}</small>
          </div><ul>{t.android.benefits.map(benefit => <li key={benefit}><Check size={18} />{benefit}</li>)}</ul>
        </section>

        <section className="quotes-strip section-block" aria-label={t.dashboard.quote}>
          <QuoteCard />
        </section>

        <section className="approach section-block" id="approach" aria-labelledby="approach-title">
          <div className="approach-intro"><span className="eyebrow section-kicker">{l.approachKicker}</span><h2 id="approach-title">{nl(l.approachTitle)}</h2><p>{nl(l.approachText)}</p><div className="approach-sign" aria-hidden="true">s<span>↗</span></div></div>
          <div className="principles">
            {l.principles.map(([title, text], i) => <article key={i}><span className="mono">0{i + 1}</span><div><h3>{title}</h3><p>{text}</p></div><Plus size={18} /></article>)}
          </div>
        </section>

        <section className="faq section-block" id="questions" aria-labelledby="questions-title">
          <div><span className="eyebrow section-kicker">{l.faqKicker}</span><h2 id="questions-title">{l.faqTitle}<br /><span className="muted">{l.faqMuted}</span></h2></div>
          <div className="faq-list">{l.faq.map(([question, answer], i) => <details key={i}><summary><span className="mono">0{i + 1}</span>{question}<ChevronDown size={18} /></summary><p>{answer}</p></details>)}</div>
        </section>

        {plans.length > 0 && (
          <section className="pricing section-block" id="pricing" aria-labelledby="pricing-title">
            <div><span className="eyebrow section-kicker">{l.pricingKicker}</span><h2 id="pricing-title">{l.pricingTitle}<br /><span className="muted">{l.pricingMuted}</span></h2></div>
            <PlanCards plans={plans} action={(p) => <Link className={`btn sm ${p.id === "standard" ? "primary" : ""}`} to={user ? "/app/billing" : "/register"}>{l.pricingChoose}<ArrowUpRight size={15} /></Link>} />
          </section>
        )}

        <section className="launch-cta"><div><span className="eyebrow">{l.ctaEyebrow}</span><h2>{l.ctaTitle}</h2><p>{l.ctaText}</p></div><Link className="cta-arrow" to={destination} aria-label={user ? l.ctaOpen : l.ctaCreate}><ArrowUpRight strokeWidth={1} /><span>{user ? l.toApp : l.ctaStart}</span></Link></section>
      </main>

      <footer className="foot"><div className="footer-brand"><Logo /><span>{l.footerTagline}</span></div><div className="footer-links"><Link to="/legal/privacy">{t.common.privacy}</Link><Link to="/legal/terms">{t.common.termsShort}</Link><Link to="/legal/cookies">{t.common.cookies}</Link></div><div className="footer-bottom"><span>© {new Date().getFullYear()} Skillio</span><span><LockKeyhole size={12} /> {l.footerNote}</span><a href="#main-content">{l.top} <ArrowUpRight size={14} /></a></div></footer>
    </div>
  );
}
