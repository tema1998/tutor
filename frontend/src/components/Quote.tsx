import { ChevronLeft, ChevronRight, Quote as QuoteIcon } from "lucide-react";
import { useMemo, useState } from "react";
import { useI18n } from "../i18n";
import { randomQuotes, useQuotes } from "../quotes";

const PAGE = 5;

export function QuoteCard({ compact = false }: { compact?: boolean }) {
  const { t } = useI18n();
  const pool = useQuotes();
  const quotes = useMemo(() => randomQuotes(PAGE, pool), [pool]);
  const [pos, setPos] = useState(0);
  const q = quotes[pos];
  const step = (d: number) => setPos((pos + d + quotes.length) % quotes.length);
  return (
    <figure className={`quote-card${compact ? " compact" : ""}`}>
      <div className="quote-top">
        <span className="eyebrow">{t.dashboard.quote.toUpperCase()} · {pos + 1}/{quotes.length}</span>
        <div className="quote-nav">
          <button className="icon-btn sm-btn" onClick={() => step(-1)} aria-label={t.common.back} title={t.common.back}><ChevronLeft size={14} /></button>
          <button className="icon-btn sm-btn" onClick={() => step(1)} aria-label={t.common.forward} title={t.common.forward}><ChevronRight size={14} /></button>
        </div>
      </div>
      <QuoteIcon size={compact ? 18 : 26} className="quote-mark" />
      <blockquote>{q.text}</blockquote>
      <figcaption>— {q.author}</figcaption>
    </figure>
  );
}
