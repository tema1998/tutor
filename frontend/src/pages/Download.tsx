import { Download as DownloadIcon, Smartphone, Check } from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import PublicHeader from "../components/PublicHeader";
import { useI18n } from "../i18n";

const ngrok = /\.(ngrok-free\.dev|ngrok-free\.app|ngrok\.io|ngrok\.app)$/i.test(window.location.hostname);
type Release = { channel: "ngrok" | "production"; package: string; version: string; versionCode: number; builtAt: string; size: number; url: string; sha256: string; sourceHash: string };
function isRelease(value: unknown): value is Release {
  if (!value || typeof value !== "object") return false;
  const r = value as Release;
  return r.channel === (ngrok ? "ngrok" : "production") && r.package === (ngrok ? "by.skillio.app.ngrok" : "by.skillio.app") &&
    typeof r.version === "string" && Number.isSafeInteger(r.versionCode) && r.versionCode > 0 &&
    typeof r.builtAt === "string" && Number.isFinite(Date.parse(r.builtAt)) && Number.isFinite(r.size) && r.size > 0 &&
    typeof r.url === "string" && /^\/downloads\/Skillio-[\w.-]+\.apk$/.test(r.url) &&
    typeof r.sha256 === "string" && /^[a-f0-9]{64}$/.test(r.sha256) && typeof r.sourceHash === "string" && /^[a-f0-9]{64}$/.test(r.sourceHash);
}
export default function Download() {
  const { t } = useI18n();
  const a = t.android;
  const [release, setRelease] = useState<Release | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let disposed = false;
    let controller: AbortController | undefined;
    async function refresh() {
      controller?.abort();
      controller = new AbortController();
      const timeout = window.setTimeout(() => controller?.abort(), 10000);
      try {
        const response = await fetch(`/downloads/${ngrok ? "latest-ngrok.json" : "latest.json"}?t=${Date.now()}`, { cache: "no-store", signal: controller.signal });
        if (!response.ok) throw new Error(String(response.status));
        const value: unknown = await response.json();
        if (!isRelease(value)) throw new Error("Invalid release manifest");
        if (!disposed) { setRelease(value); setFailed(false); }
      } catch {
        if (!disposed) setFailed(true);
      } finally {
        window.clearTimeout(timeout);
        if (!disposed) setLoading(false);
      }
    }
    void refresh();
    return () => { disposed = true; controller?.abort(); };
  }, []);
  return <div className="landing">
    <PublicHeader />
    <main id="main-content" className="android-download">
      <section className="android-promo" aria-labelledby="android-title">
        <div><span className="eyebrow">{a.eyebrow}</span><h1 id="android-title">{ngrok ? a.ngrokTitle : a.title}</h1><p>{a.lead}</p>
          <ul>{a.benefits.map(benefit => <li key={benefit}><Check size={18} />{benefit}</li>)}</ul>
          <div className="android-actions">
            {release ? <a className="btn primary lg" href={release.url} download><DownloadIcon size={20} />{ngrok ? a.ngrokDownload : a.download}</a> : <button className="btn primary lg" disabled>{loading ? a.loading : ngrok ? a.ngrokDownload : a.download}</button>}
            <Link className="text-link" to="/app">{a.web}</Link>
          </div><small className="muted">{ngrok ? a.ngrokNote : a.note}</small>
          <p role="status">{loading ? a.loading : failed ? release ? a.stale : a.unavailable : null}</p>
        </div><div className="android-symbol" aria-hidden="true"><Smartphone strokeWidth={1} /><span>Skillio</span></div>
      </section>
      {release && <section className="android-release glass" aria-labelledby="release-title"><h2 id="release-title">{a.release}</h2>
        <dl className="android-metadata">
          <div><dt>{a.version}</dt><dd>{release.version}</dd></div><div><dt>{a.code}</dt><dd>{release.versionCode}</dd></div>
          <div><dt>{a.built}</dt><dd><time dateTime={release.builtAt}>{new Date(release.builtAt).toLocaleString("ru-RU", { timeZoneName: "short" })}</time></dd></div>
          <div><dt>{a.size}</dt><dd>{a.sizeValue(release.size)}</dd></div>
        </dl><details><summary>{a.debug}</summary><p>{a.hash}: <code>{release.sha256}</code></p><p>{a.source}: <code>{release.sourceHash}</code></p></details>
      </section>}
      <section className="android-install"><h2>{a.installTitle}</h2><ol>{a.steps.map(step => <li key={step}>{step}</li>)}</ol></section>
    </main>
  </div>;
}
