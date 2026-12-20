/** Renders the LaTeX subset used in tasks ($…$, $$…$$) as readable Unicode text: fractions, roots, powers, Greek letters. */

const SYM: Record<string, string> = {
  cdot: "·", times: "×", div: "÷", pm: "±", mp: "∓", le: "≤", leq: "≤", leqslant: "≤", ge: "≥", geq: "≥", geqslant: "≥",
  ne: "≠", neq: "≠", approx: "≈", sim: "~", equiv: "≡", circ: "°", degree: "°", infty: "∞", to: "→", rightarrow: "→",
  Rightarrow: "⇒", Leftrightarrow: "⇔", in: "∈", notin: "∉", cup: "∪", cap: "∩", subset: "⊂", varnothing: "∅", emptyset: "∅",
  angle: "∠", perp: "⊥", parallel: "∥", triangle: "△", ldots: "…", dots: "…", cdots: "⋯", quad: "  ", qquad: "    ",
  sum: "∑", propto: "∝", downarrow: "↓", uparrow: "↑", lvert: "|", rvert: "|",
  alpha: "α", beta: "β", gamma: "γ", Gamma: "Γ", delta: "δ", Delta: "Δ", epsilon: "ε", varepsilon: "ε", zeta: "ζ", eta: "η",
  theta: "θ", Theta: "Θ", lambda: "λ", Lambda: "Λ", mu: "μ", nu: "ν", xi: "ξ", pi: "π", Pi: "Π", rho: "ρ", sigma: "σ",
  Sigma: "Σ", tau: "τ", phi: "φ", varphi: "φ", Phi: "Φ", chi: "χ", psi: "ψ", omega: "ω", Omega: "Ω",
  left: "", right: "", displaystyle: "", limits: "", ",": " ", ";": " ", ":": " ", "!": "", " ": " ",
  "{": "{", "}": "}", "%": "%", "#": "#", "&": "&", "_": "_", "\\": "\n",
};
const FN = new Set(["sin", "cos", "tg", "ctg", "tan", "cot", "arcsin", "arccos", "arctg", "arcctg", "log", "lg", "ln", "exp", "min", "max", "lim"]);
const TEXT = new Set(["text", "mathrm", "textbf", "mathbf", "operatorname", "textit", "mathit", "mathcal", "boxed"]);
const SUP: Record<string, string> = { 0: "⁰", 1: "¹", 2: "²", 3: "³", 4: "⁴", 5: "⁵", 6: "⁶", 7: "⁷", 8: "⁸", 9: "⁹", "+": "⁺", "-": "⁻", "−": "⁻", "=": "⁼", "(": "⁽", ")": "⁾", n: "ⁿ", i: "ⁱ", x: "ˣ", "°": "°" };
const SUB: Record<string, string> = { 0: "₀", 1: "₁", 2: "₂", 3: "₃", 4: "₄", 5: "₅", 6: "₆", 7: "₇", 8: "₈", 9: "₉", "+": "₊", "-": "₋", "=": "₌", "(": "₍", ")": "₎", a: "ₐ", e: "ₑ", o: "ₒ", x: "ₓ", i: "ᵢ", j: "ⱼ", n: "ₙ", m: "ₘ", k: "ₖ", p: "ₚ", t: "ₜ" };

const script = (s: string, map: Record<string, string>, mark: string) =>
  [...s].every((ch) => map[ch]) ? [...s].map((ch) => map[ch]).join("") : `${mark}(${s})`;
const wrap = (s: string) => (/^√?([\p{N}.,]+°?|\p{L}[₀-₉]?)$/u.test(s) ? s : `(${s})`);

function convert(src: string): string {
  let i = 0;
  let out = "";

  const command = (): string => {
    i++; // backslash
    const m = /^[A-Za-z]+/.exec(src.slice(i));
    if (!m) { const ch = src[i++] ?? ""; return SYM[ch] ?? ch; }
    const name = m[0];
    i += name.length;
    if (name === "frac" || name === "dfrac" || name === "tfrac") {
      const a = group(), b = group();
      return `${/\d$/.test(out) ? " " : ""}${wrap(a)}/${wrap(b)}`;
    }
    if (name === "sqrt") {
      let n = "";
      if (src[i] === "[") { const end = src.indexOf("]", i); n = convert(src.slice(i + 1, end)); i = end + 1; }
      return `${n ? script(n, SUP, "") : ""}√${wrap(group())}`;
    }
    if (name === "vec") return `${group()}\u20d7`;
    if (name === "overline") return [...group()].map((ch) => `${ch}\u0305`).join("");
    if (TEXT.has(name)) return group();
    if (FN.has(name)) return /^[\s({\\_^]/.test(src.slice(i)) || i >= src.length ? name : `${name} `;
    return SYM[name] ?? name;
  };

  /** One argument: {…}, a command or a single character. */
  const group = (): string => {
    while (src[i] === " ") i++;
    if (src[i] === "{") {
      let depth = 0, j = i;
      for (; j < src.length; j++) {
        if (src[j] === "\\") { j++; continue; }
        if (src[j] === "{") depth++;
        else if (src[j] === "}" && --depth === 0) break;
      }
      const inner = convert(src.slice(i + 1, j));
      i = j + 1;
      return inner;
    }
    if (src[i] === "\\") return command();
    return src[i++] ?? "";
  };

  while (i < src.length) {
    const ch = src[i];
    if (ch === "\\") out += command();
    else if (ch === "^") { i++; out += script(group(), SUP, "^"); }
    else if (ch === "_") { i++; out += script(group(), SUB, "_"); }
    else if (ch === "{") out += group();
    else if (ch === "}") i++;
    else { out += ch === "-" ? "−" : ch; i++; }
  }
  return out;
}

export function prettyMath(text: string): string {
  if (!text.includes("$") && !text.includes("\\")) return text;
  return text.replace(/\$\$([\s\S]+?)\$\$|\$([^$]+?)\$/g, (_, block, inline) => convert(block ?? inline));
}
