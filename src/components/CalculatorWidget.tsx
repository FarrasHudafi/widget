import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Check, Copy, Delete, History, Trash2 } from "lucide-react";

interface HistoryEntry {
  id: string;
  expr: string;
  result: string;
  rawValue: number;
}

interface CalculatorWidgetProps {
  onNotify?: (msg: string) => void;
}

const HISTORY_STORAGE_KEY = "orbit_notch_calc_history_v1";

function loadHistory(): HistoryEntry[] {
  try {
    const raw = localStorage.getItem(HISTORY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as HistoryEntry[];
    if (Array.isArray(parsed)) {
      return parsed.filter(
        (h) =>
          typeof h?.id === "string" &&
          typeof h?.expr === "string" &&
          typeof h?.result === "string" &&
          typeof h?.rawValue === "number"
      );
    }
  } catch {
    // ignore corrupted storage
  }
  return [];
}

function saveHistory(items: HistoryEntry[]): void {
  try {
    localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(items.slice(0, 20)));
  } catch {
    // ignore quota issues
  }
}

/** Formats finite numbers cleanly while eliminating IEEE-754 noise like 0.30000000000000004. */
export function formatCalcNumber(value: number): string {
  if (!Number.isFinite(value)) return "Error";
  if (Object.is(value, -0) || Math.abs(value) < 1e-14) return "0";
  const rounded = Number(value.toPrecision(12));
  const abs = Math.abs(rounded);
  if (abs >= 1e12 || (abs > 0 && abs < 1e-7)) {
    return rounded.toExponential(6).replace(/\.?0+e/, "e");
  }
  const str = String(rounded);
  const [intPart, decPart] = str.split(".");
  const formattedInt = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return decPart !== undefined ? `${formattedInt}.${decPart}` : formattedInt;
}

function rawCleanNumber(value: number): string {
  if (!Number.isFinite(value)) return "0";
  if (Object.is(value, -0) || Math.abs(value) < 1e-14) return "0";
  return String(Number(value.toPrecision(12)));
}

type Token =
  | { type: "num"; value: number }
  | { type: "op"; value: "+" | "-" | "*" | "/" | "^" }
  | { type: "fn"; value: "sqrt" }
  | { type: "pct" }
  | { type: "lparen" }
  | { type: "rparen" };

function tokenize(input: string): Token[] | null {
  const s = input
    .replace(/×/g, "*")
    .replace(/÷/g, "/")
    .replace(/−/g, "-")
    .replace(/,/g, "")
    .replace(/\s+/g, "");

  if (!s) return null;
  const tokens: Token[] = [];
  let i = 0;

  while (i < s.length) {
    const ch = s[i];

    if ((ch >= "0" && ch <= "9") || ch === ".") {
      let start = i;
      let dotCount = 0;
      while (i < s.length && ((s[i] >= "0" && s[i] <= "9") || s[i] === ".")) {
        if (s[i] === ".") dotCount += 1;
        i += 1;
      }
      if (dotCount > 1) return null;
      const numStr = s.slice(start, i);
      if (numStr === ".") return null;
      const value = Number(numStr);
      if (!Number.isFinite(value)) return null;
      // Implicit multiplication after ')' or '%' (e.g. (2+3)4 -> (2+3)*4)
      const prev = tokens[tokens.length - 1];
      if (prev && (prev.type === "rparen" || prev.type === "pct")) {
        tokens.push({ type: "op", value: "*" });
      }
      tokens.push({ type: "num", value });
      continue;
    }

    if (ch === "π") {
      const prev = tokens[tokens.length - 1];
      if (prev && (prev.type === "num" || prev.type === "rparen" || prev.type === "pct")) {
        tokens.push({ type: "op", value: "*" });
      }
      tokens.push({ type: "num", value: Math.PI });
      i += 1;
      continue;
    }

    if (ch === "√") {
      const prev = tokens[tokens.length - 1];
      if (prev && (prev.type === "num" || prev.type === "rparen" || prev.type === "pct")) {
        tokens.push({ type: "op", value: "*" });
      }
      tokens.push({ type: "fn", value: "sqrt" });
      i += 1;
      continue;
    }

    if (ch === "(") {
      const prev = tokens[tokens.length - 1];
      if (prev && (prev.type === "num" || prev.type === "rparen" || prev.type === "pct")) {
        tokens.push({ type: "op", value: "*" });
      }
      tokens.push({ type: "lparen" });
      i += 1;
      continue;
    }

    if (ch === ")") {
      tokens.push({ type: "rparen" });
      i += 1;
      continue;
    }

    if (ch === "%") {
      tokens.push({ type: "pct" });
      i += 1;
      continue;
    }

    if (ch === "+" || ch === "-" || ch === "*" || ch === "/" || ch === "^") {
      tokens.push({ type: "op", value: ch });
      i += 1;
      continue;
    }

    return null;
  }

  return tokens;
}

/**
 * Safe recursive-descent math evaluator (zero eval/Function).
 * Supports PEMDAS precedence, parentheses, unary +/-, powers (^), square root (√),
 * and calculator-intuitive percentages (e.g. 200 + 10% = 220, 50% = 0.5).
 */
export function evaluateExpression(rawExpr: string): number | null {
  const parsed = tokenize(rawExpr);
  if (!parsed || parsed.length === 0) return null;
  const tokens: Token[] = parsed;

  let pos = 0;

  const peek = () => tokens[pos];
  const consume = () => tokens[pos++];

  function parseAddSub(): number {
    let left = parseMulDiv();
    while (peek()?.type === "op" && (peek() as { value: string }).value.match(/^[+-]$/)) {
      const op = (consume() as { type: "op"; value: "+" | "-" }).value;
      // Handle calculator-intuitive percentage add/sub: `200 + 10%` => `200 + (200 * 0.10)`
      const savePos = pos;
      let right = parseMulDiv();
      const endedWithPct = pos > savePos && tokens[pos - 1]?.type === "pct";
      if (endedWithPct && pos - savePos <= 2) {
        right = left * right;
      }
      left = op === "+" ? left + right : left - right;
    }
    return left;
  }

  function parseMulDiv(): number {
    let left = parsePower();
    while (peek()?.type === "op" && (peek() as { value: string }).value.match(/^[*/]$/)) {
      const op = (consume() as { type: "op"; value: "*" | "/" }).value;
      const right = parsePower();
      if (op === "/") {
        if (right === 0) return Number.NaN;
        left = left / right;
      } else {
        left = left * right;
      }
    }
    return left;
  }

  function parsePower(): number {
    let base = parseUnary();
    if (peek()?.type === "op" && (peek() as { value: string }).value === "^") {
      consume();
      const exp = parsePower();
      base = Math.pow(base, exp);
    }
    return base;
  }

  function parseUnary(): number {
    const t = peek();
    if (t?.type === "op" && t.value === "-") {
      consume();
      return -parseUnary();
    }
    if (t?.type === "op" && t.value === "+") {
      consume();
      return parseUnary();
    }
    if (t?.type === "fn" && t.value === "sqrt") {
      consume();
      const val = parseUnary();
      return val < 0 ? Number.NaN : Math.sqrt(val);
    }
    return parsePostfix();
  }

  function parsePostfix(): number {
    let val = parsePrimary();
    while (peek()?.type === "pct") {
      consume();
      val = val / 100;
    }
    return val;
  }

  function parsePrimary(): number {
    const t = peek();
    if (!t) return Number.NaN;
    if (t.type === "num") {
      consume();
      return t.value;
    }
    if (t.type === "lparen") {
      consume();
      const inner = parseAddSub();
      if (peek()?.type === "rparen") {
        consume();
      }
      return inner;
    }
    return Number.NaN;
  }

  const out = parseAddSub();
  if (pos !== tokens.length || !Number.isFinite(out)) {
    return null;
  }
  return out;
}

function prettyExpr(expr: string): string {
  return expr.replace(/\*/g, "×").replace(/\//g, "÷").replace(/-/g, "−");
}

function isBinaryOperator(ch: string): boolean {
  return ch === "+" || ch === "-" || ch === "*" || ch === "/" || ch === "^";
}

export function CalculatorWidget({ onNotify }: CalculatorWidgetProps) {
  const [expr, setExpr] = useState("");
  const [displayResult, setDisplayResult] = useState("0");
  const [justEvaluated, setJustEvaluated] = useState(false);
  const [scientific, setScientific] = useState(false);
  const [history, setHistory] = useState<HistoryEntry[]>(() => loadHistory());
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  // Real-time live preview as user types an expression
  const livePreview = useMemo(() => {
    if (!expr || justEvaluated) return null;
    // Only show preview if expression contains an operator, %, √, or ()
    if (!/[+\-*/^%√()]/.test(expr)) return null;
    const val = evaluateExpression(expr);
    if (val === null) return null;
    return formatCalcNumber(val);
  }, [expr, justEvaluated]);

  const copyValue = useCallback(
    async (text: string, id: string) => {
      const clean = text.replace(/,/g, "");
      if (!clean || clean === "Error") return;
      try {
        await navigator.clipboard.writeText(clean);
        setCopiedId(id);
        if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = window.setTimeout(() => setCopiedId(null), 1200);
        onNotify?.(`Disalin: ${text}`);
      } catch {
        onNotify?.("Clipboard tidak tersedia");
      }
    },
    [onNotify]
  );

  const handleClear = useCallback(() => {
    setExpr("");
    setDisplayResult("0");
    setJustEvaluated(false);
  }, []);

  const handleBackspace = useCallback(() => {
    if (justEvaluated) {
      setExpr("");
      setDisplayResult("0");
      setJustEvaluated(false);
      return;
    }
    setExpr((prev) => {
      const next = prev.slice(0, -1);
      if (!next) setDisplayResult("0");
      return next;
    });
  }, [justEvaluated]);

  const appendDigitOrDot = useCallback(
    (ch: string) => {
      if (justEvaluated) {
        const start = ch === "." ? "0." : ch;
        setExpr(start);
        setDisplayResult(start);
        setJustEvaluated(false);
        return;
      }
      setExpr((prev) => {
        if (ch === ".") {
          // Avoid duplicate decimal point in current number segment
          const tailMatch = prev.match(/[\d.]+$/);
          if (tailMatch && tailMatch[0].includes(".")) return prev;
          if (!tailMatch) return `${prev}0.`;
        }
        if (prev === "0" && ch !== ".") return ch;
        return prev + ch;
      });
    },
    [justEvaluated]
  );

  const appendOperator = useCallback(
    (op: "+" | "-" | "*" | "/" | "^") => {
      if (justEvaluated) {
        const base = displayResult === "Error" ? "0" : displayResult.replace(/,/g, "");
        setExpr(`${base}${op}`);
        setJustEvaluated(false);
        return;
      }
      setExpr((prev) => {
        if (!prev) {
          return op === "-" ? "-" : `0${op}`;
        }
        const last = prev[prev.length - 1];
        if (isBinaryOperator(last)) {
          if (op === "-" && last !== "-") return `${prev}-`;
          return `${prev.slice(0, -1)}${op}`;
        }
        return `${prev}${op}`;
      });
    },
    [justEvaluated, displayResult]
  );

  const appendSpecial = useCallback(
    (sym: "%" | "(" | ")" | "√" | "x2" | "±") => {
      if (sym === "±") {
        if (justEvaluated) {
          const val = Number(displayResult.replace(/,/g, ""));
          if (!Number.isFinite(val)) return;
          const flipped = rawCleanNumber(-val);
          setExpr(flipped);
          setDisplayResult(formatCalcNumber(-val));
          return;
        }
        setExpr((prev) => {
          if (!prev) return "-";
          if (prev.startsWith("-")) return prev.slice(1);
          return `-${prev}`;
        });
        return;
      }

      if (sym === "x2") {
        if (justEvaluated) {
          const base = displayResult === "Error" ? "0" : displayResult.replace(/,/g, "");
          setExpr(`${base}^2`);
          setJustEvaluated(false);
        } else {
          setExpr((prev) => (prev ? `${prev}^2` : "0^2"));
        }
        return;
      }

      if (sym === "√") {
        if (justEvaluated) {
          const base = displayResult === "Error" ? "" : displayResult.replace(/,/g, "");
          setExpr(base ? `√(${base})` : "√(");
          setJustEvaluated(false);
        } else {
          setExpr((prev) => `${prev}√(`);
        }
        return;
      }

      if (sym === "%") {
        if (justEvaluated) {
          const base = displayResult === "Error" ? "0" : displayResult.replace(/,/g, "");
          setExpr(`${base}%`);
          setJustEvaluated(false);
        } else {
          setExpr((prev) => (prev && !isBinaryOperator(prev[prev.length - 1]) ? `${prev}%` : prev));
        }
        return;
      }

      if (justEvaluated) {
        setExpr(sym);
        setJustEvaluated(false);
      } else {
        setExpr((prev) => prev + sym);
      }
    },
    [justEvaluated, displayResult]
  );

  const handleEvaluate = useCallback(() => {
    const trimmed = expr.trim();
    if (!trimmed) return;
    // Strip dangling trailing binary operator
    const cleaned = trimmed.replace(/[+\-*/^]+$/, "");
    if (!cleaned) return;

    // Auto-close unclosed parentheses for ergonomic UX
    const openCount = (cleaned.match(/\(/g) || []).length;
    const closeCount = (cleaned.match(/\)/g) || []).length;
    const balanced =
      openCount > closeCount ? cleaned + ")".repeat(openCount - closeCount) : cleaned;

    const val = evaluateExpression(balanced);
    if (val === null) {
      setDisplayResult("Error");
      setJustEvaluated(true);
      return;
    }

    const formatted = formatCalcNumber(val);
    setDisplayResult(formatted);
    setExpr(prettyExpr(balanced));
    setJustEvaluated(true);

    const entry: HistoryEntry = {
      id: `calc-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      expr: prettyExpr(balanced),
      result: formatted,
      rawValue: val,
    };
    setHistory((prev) => {
      const next = [entry, ...prev].slice(0, 20);
      saveHistory(next);
      return next;
    });
  }, [expr]);

  // Full desktop keyboard support while Kalkulator tab is active
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA") return;

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "c") {
        const targetText = justEvaluated
          ? displayResult
          : livePreview ?? (expr ? prettyExpr(expr) : displayResult);
        if (targetText && targetText !== "Error") {
          e.preventDefault();
          void copyValue(targetText, "display");
        }
        return;
      }
      if (e.ctrlKey || e.altKey || e.metaKey) return;

      if (e.key >= "0" && e.key <= "9") {
        e.preventDefault();
        appendDigitOrDot(e.key);
      } else if (e.key === "." || e.key === ",") {
        e.preventDefault();
        appendDigitOrDot(".");
      } else if (e.key === "+" || e.key === "-" || e.key === "*" || e.key === "/" || e.key === "^") {
        e.preventDefault();
        appendOperator(e.key);
      } else if (e.key === "%") {
        e.preventDefault();
        appendSpecial("%");
      } else if (e.key === "(" || e.key === ")") {
        e.preventDefault();
        appendSpecial(e.key);
      } else if (e.key === "Enter" || e.key === "=") {
        e.preventDefault();
        handleEvaluate();
      } else if (e.key === "Backspace") {
        e.preventDefault();
        handleBackspace();
      } else if (e.key === "Escape" || e.key === "Delete") {
        e.preventDefault();
        handleClear();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    justEvaluated,
    displayResult,
    livePreview,
    expr,
    copyValue,
    appendDigitOrDot,
    appendOperator,
    appendSpecial,
    handleEvaluate,
    handleBackspace,
    handleClear,
  ]);

  const primaryText = justEvaluated ? displayResult : expr ? prettyExpr(expr) : "0";
  const primarySizeClass =
    primaryText.length > 15
      ? "text-[16px]"
      : primaryText.length > 11
      ? "text-[20px]"
      : "text-[25px]";

  const reuseHistoryValue = (entry: HistoryEntry) => {
    const raw = rawCleanNumber(entry.rawValue);
    if (justEvaluated || !expr) {
      setExpr(raw);
      setDisplayResult(entry.result);
      setJustEvaluated(false);
    } else {
      setExpr((prev) => `${prev}${raw}`);
    }
  };

  type KeyDef = {
    label: string;
    aria?: string;
    tone: "num" | "util" | "op" | "eq" | "sci";
    onClick: () => void;
    icon?: "backspace";
  };

  const standardRows: KeyDef[][] = [
    [
      { label: expr || displayResult !== "0" ? "C" : "AC", tone: "util", onClick: handleClear },
      { label: "⌫", aria: "Hapus karakter", tone: "util", onClick: handleBackspace, icon: "backspace" },
      { label: "%", tone: "util", onClick: () => appendSpecial("%") },
      { label: "÷", aria: "Bagi", tone: "op", onClick: () => appendOperator("/") },
    ],
    [
      { label: "7", tone: "num", onClick: () => appendDigitOrDot("7") },
      { label: "8", tone: "num", onClick: () => appendDigitOrDot("8") },
      { label: "9", tone: "num", onClick: () => appendDigitOrDot("9") },
      { label: "×", aria: "Kali", tone: "op", onClick: () => appendOperator("*") },
    ],
    [
      { label: "4", tone: "num", onClick: () => appendDigitOrDot("4") },
      { label: "5", tone: "num", onClick: () => appendDigitOrDot("5") },
      { label: "6", tone: "num", onClick: () => appendDigitOrDot("6") },
      { label: "−", aria: "Kurang", tone: "op", onClick: () => appendOperator("-") },
    ],
    [
      { label: "1", tone: "num", onClick: () => appendDigitOrDot("1") },
      { label: "2", tone: "num", onClick: () => appendDigitOrDot("2") },
      { label: "3", tone: "num", onClick: () => appendDigitOrDot("3") },
      { label: "+", aria: "Tambah", tone: "op", onClick: () => appendOperator("+") },
    ],
    [
      { label: "±", aria: "Ubah tanda", tone: "num", onClick: () => appendSpecial("±") },
      { label: "0", tone: "num", onClick: () => appendDigitOrDot("0") },
      { label: ".", aria: "Koma desimal", tone: "num", onClick: () => appendDigitOrDot(".") },
      { label: "=", aria: "Hitung hasil", tone: "eq", onClick: handleEvaluate },
    ],
  ];

  const sciColumn: KeyDef[] = [
    { label: "(", tone: "sci", onClick: () => appendSpecial("(") },
    { label: ")", tone: "sci", onClick: () => appendSpecial(")") },
    { label: "√", aria: "Akar kuadrat", tone: "sci", onClick: () => appendSpecial("√") },
    { label: "x²", aria: "Kuadrat", tone: "sci", onClick: () => appendSpecial("x2") },
    { label: "^", aria: "Pangkat", tone: "sci", onClick: () => appendOperator("^") },
  ];

  const rows = scientific
    ? standardRows.map((row, idx) => [sciColumn[idx], ...row])
    : standardRows;

  return (
    <div className="grid h-[278px] w-full grid-cols-[270px_1fr] gap-2.5 overflow-hidden">
      {/* Left Column: Display + Tactile Keypad */}
      <div className="flex min-h-0 flex-col gap-2">
        {/* Glass Display Screen */}
        <div className="flex h-[74px] shrink-0 flex-col justify-between rounded-[14px] border border-[var(--notch-border)] bg-black/28 px-3 py-2 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setScientific((v) => !v)}
                style={
                  scientific
                    ? {
                        backgroundColor: "var(--t-accent-bg)",
                        color: "var(--t-accent-text)",
                        boxShadow: "inset 0 0 0 1px var(--t-accent-ring)",
                      }
                    : undefined
                }
                className={`rounded-full px-2 py-px text-[9.5px] font-semibold transition-colors ${
                  scientific
                    ? ""
                    : "bg-white/[0.07] text-white/60 hover:bg-white/[0.13] hover:text-white"
                }`}
              >
                {scientific ? "Ilmiah" : "Standar"}
              </button>

              <button
                type="button"
                onClick={() => void copyValue(justEvaluated ? displayResult : livePreview ?? primaryText, "display")}
                title="Salin hasil (Ctrl+C)"
                aria-label="Salin hasil"
                className="grid h-5 w-5 place-items-center rounded-full text-white/50 transition-colors hover:bg-white/10 hover:text-white"
              >
                {copiedId === "display" ? (
                  <Check className="h-3 w-3 text-emerald-300" />
                ) : (
                  <Copy className="h-3 w-3" />
                )}
              </button>
            </div>

            <span className="min-w-0 truncate text-right text-[11px] font-medium text-white/50 tabular-nums">
              {justEvaluated
                ? `${expr} =`
                : livePreview
                ? `= ${livePreview}`
                : "\u00A0"}
            </span>
          </div>

          <button
            type="button"
            onClick={() => void copyValue(justEvaluated ? displayResult : livePreview ?? primaryText, "display")}
            title="Klik untuk salin angka"
            className={`w-full truncate text-right leading-none font-bold tracking-[-0.025em] tabular-nums transition-colors ${primarySizeClass} ${
              displayResult === "Error" && justEvaluated ? "text-rose-300" : "text-white"
            }`}
          >
            {primaryText}
          </button>
        </div>

        {/* Tactile Button Grid */}
        <div
          className={`grid min-h-0 flex-1 gap-1.5 ${
            scientific ? "grid-cols-5" : "grid-cols-4"
          }`}
        >
          {rows.flat().map((key, idx) => {
            const isEq = key.tone === "eq";
            const isOp = key.tone === "op";
            const isUtil = key.tone === "util";
            const isSci = key.tone === "sci";

            return (
              <button
                key={`${key.label}-${idx}`}
                type="button"
                onClick={key.onClick}
                aria-label={key.aria ?? key.label}
                style={
                  isEq
                    ? {
                        background:
                          "linear-gradient(135deg, var(--t-accent) 0%, var(--t-accent-deep) 100%)",
                        boxShadow: "0 4px 12px -4px var(--t-glow)",
                      }
                    : isOp
                    ? {
                        backgroundColor: "var(--t-accent-bg)",
                        color: "var(--t-accent-text)",
                        boxShadow: "inset 0 0 0 1px var(--t-accent-ring)",
                      }
                    : undefined
                }
                className={`grid place-items-center rounded-[10px] font-semibold transition-all active:scale-92 ${
                  isEq
                    ? "text-[16px] text-white hover:brightness-110"
                    : isOp
                    ? "text-[15px] hover:brightness-115"
                    : isUtil
                    ? "border border-white/[0.08] bg-white/[0.09] text-[12.5px] text-white/90 hover:bg-white/[0.15]"
                    : isSci
                    ? "border border-white/[0.07] bg-white/[0.05] text-[11.5px] text-white/75 hover:bg-white/[0.11] hover:text-white"
                    : "border border-white/[0.07] bg-[var(--notch-surface)] text-[14px] text-white hover:bg-white/[0.11]"
                }`}
              >
                {key.icon === "backspace" ? (
                  <Delete className="h-3.5 w-3.5" />
                ) : (
                  key.label
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Right Column: Persistent History Tape */}
      <div className="flex min-h-0 flex-col rounded-[14px] border border-[var(--notch-border)] bg-[var(--notch-surface)] p-2.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]">
        <div className="mb-1.5 flex shrink-0 items-center justify-between gap-1">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-white/80">
            <History className="h-3 w-3 text-[var(--t-accent-soft)]" />
            <span>Riwayat</span>
          </div>
          {history.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setHistory([]);
                saveHistory([]);
                onNotify?.("Riwayat kalkulator dibersihkan");
              }}
              title="Hapus semua riwayat"
              aria-label="Hapus semua riwayat"
              className="grid h-5 w-5 place-items-center rounded-md text-white/45 transition-colors hover:bg-white/10 hover:text-rose-200"
            >
              <Trash2 className="h-3 w-3" />
            </button>
          )}
        </div>

        {history.length === 0 ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-1.5 px-2 text-center">
            <span className="text-[11px] font-medium text-white/60">
              Belum ada hitungan
            </span>
            <p className="text-[10px] leading-relaxed text-white/42">
              Ketik langsung lewat keyboard (`0-9`, `+ - * /`, `Enter`, `Esc`).
            </p>
          </div>
        ) : (
          <div className="orbit-scroll flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto pr-0.5">
            {history.map((item) => (
              <div
                key={item.id}
                className="group flex flex-col rounded-[9px] border border-transparent bg-white/[0.035] px-2 py-1.5 transition-colors hover:border-white/[0.1] hover:bg-white/[0.075]"
              >
                <div className="flex items-center justify-between gap-1">
                  <button
                    type="button"
                    onClick={() => reuseHistoryValue(item)}
                    title="Pakai hasil ini lagi"
                    className="min-w-0 flex-1 truncate text-right text-[10px] text-white/50 tabular-nums"
                  >
                    {item.expr}
                  </button>
                  <button
                    type="button"
                    onClick={() => void copyValue(item.result, item.id)}
                    title="Salin hasil"
                    aria-label={`Salin ${item.result}`}
                    className="grid h-4 w-4 shrink-0 place-items-center rounded text-white/40 opacity-0 transition-all group-hover:opacity-100 hover:text-white"
                  >
                    {copiedId === item.id ? (
                      <Check className="h-2.5 w-2.5 text-emerald-300" />
                    ) : (
                      <Copy className="h-2.5 w-2.5" />
                    )}
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => reuseHistoryValue(item)}
                  className="w-full truncate text-right text-[13px] font-bold text-white tabular-nums"
                >
                  = {item.result}
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
