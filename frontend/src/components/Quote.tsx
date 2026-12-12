import { Quote as QuoteIcon, RefreshCw } from "lucide-react";
import { useState } from "react";
import { useI18n } from "../i18n";
import { quoteOfDay } from "../quotes";

export function QuoteCard({ compact = false }: { compact?: boolean }) {
  const { t } = useI18n();
  const [offset, setOffset] = useState(0);
  const q = quoteOfDay(offset);
  return (
    <figure className={`quote-card${compact ? " compact" : ""}`}>
      <div className="quote-top">
        <span className="eyebrow">{t.dashboard.quote.toUpperCase()}</span>
        <button className="icon-btn sm-btn" onClick={() => setOffset(offset + 1)} aria-label={t.common.refresh} title={t.common.refresh}><RefreshCw size={14} /></button>
      </div>
      <QuoteIcon size={compact ? 18 : 26} className="quote-mark" />
      <blockquote>{q.text}</blockquote>
      <figcaption>— {q.author}</figcaption>
    </figure>
  );
}
