import katex from "katex";
import "katex/dist/katex.min.css";
import { memo, type ReactNode } from "react";

const MATH = /\$\$([\s\S]+?)\$\$|\$([^$\n]+?)\$/g;

function render(tex: string, display: boolean) {
  return katex.renderToString(tex, { displayMode: display, throwOnError: false, strict: false, output: "html" });
}

/** Plain text with LaTeX between $...$ (inline) or $$...$$ (block); line breaks are kept. Text is never parsed as HTML. */
export const MathText = memo(function MathText({ text, className }: { text: string; className?: string }) {
  const out: ReactNode[] = [];
  let last = 0, i = 0;
  for (const m of text.matchAll(MATH)) {
    if (m.index! > last) out.push(<span key={i++} className="pre-line">{text.slice(last, m.index)}</span>);
    const display = m[1] !== undefined;
    out.push(<span key={i++} className={display ? "math-block" : undefined} dangerouslySetInnerHTML={{ __html: render(display ? m[1] : m[2], display) }} />);
    last = m.index! + m[0].length;
  }
  if (last < text.length) out.push(<span key={i++} className="pre-line">{text.slice(last)}</span>);
  return <span className={className}>{out}</span>;
});
