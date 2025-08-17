import React, { useEffect, useMemo, useState } from "react";
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  ResponsiveContainer,
  ReferenceLine,
} from "recharts";
import { Download, Upload, Plus, Trash2, RefreshCw } from "lucide-react";

type Trade = {
  id: string;
  date: string; // YYYY-MM-DD
  symbol: string;
  side: "Long" | "Short";
  qty: number;
  entry: number;
  exit?: number | null;
  stop: number;
  fees?: number;
  notes?: string;
};

const STORAGE_KEY = "tradeJournal.v1";

// --------------------- utils ---------------------
function uid() {
  return Math.random().toString(36).slice(2, 10);
}
function parseNumber(v: string) {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}
function fmt(n: number | null | undefined, d = 2) {
  return n == null || !Number.isFinite(n)
    ? "–"
    : n.toLocaleString(undefined, {
        minimumFractionDigits: d,
        maximumFractionDigits: d,
      });
}
function currency(n: number | null | undefined) {
  return n == null || !Number.isFinite(n)
    ? "–"
    : n.toLocaleString(undefined, { style: "currency", currency: "USD" });
}

function riskPerShare(t: Trade) {
  const r = Math.abs(t.entry - t.stop);
  return r > 0 ? r : 0;
}
function pnlFor(t: Trade): number | null {
  if (t.exit == null || !Number.isFinite(t.exit)) return null;
  const gross =
    t.side === "Long" ? (t.exit - t.entry) * t.qty : (t.entry - t.exit) * t.qty;
  return gross - (t.fees ?? 0);
}
function rMultipleFor(t: Trade): number | null {
  const rps = Math.abs(t.entry - t.stop);
  const p = pnlFor(t);
  if (p === null || rps === 0 || !Number.isFinite(p)) return null;
  return p / (rps * t.qty);
}

// --- CSV helpers (fixed newlines + simple quote handling) ---
function csvEscape(s: string) {
  // escape quotes and wrap if contains comma/quote/newline
  const needsQuote = /[",\n]/.test(s);
  const escaped = s.replace(/"/g, '""');
  return needsQuote ? `"${escaped}"` : escaped;
}
function toCSV(trades: Trade[]): string {
  const header = [
    "id",
    "date",
    "symbol",
    "side",
    "qty",
    "entry",
    "exit",
    "stop",
    "fees",
    "notes",
  ].join(",");
  const rows = trades.map((t) =>
    [
      t.id,
      t.date,
      t.symbol,
      t.side,
      String(t.qty),
      String(t.entry),
      t.exit ?? "",
      String(t.stop),
      t.fees ?? "",
      csvEscape(t.notes ?? ""),
    ].join(",")
  );
  // FIX: real newline
  return [header, ...rows].join("\n");
}

// Minimal CSV splitter that respects quotes for the notes field
function splitCSVLine(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      // handle escaped double quote
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === "," && !inQuotes) {
      out.push(cur);
      cur = "";
    } else {
      cur += ch;
    }
  }
  out.push(cur);
  return out;
}

function fromCSV(csv: string): Trade[] {
  // FIX: real newline regex
  const lines = csv.trim().split(/\r?\n/);
  if (!lines.length) return [];
  const header = lines[0].split(",");
  const idx = (k: string) => header.indexOf(k);
  const out: Trade[] = [];

  for (let i = 1; i < lines.length; i++) {
    const row = lines[i];
    if (!row.trim()) continue;
    const cells = splitCSVLine(row);
    const get = (k: string) => cells[idx(k)] ?? "";

    out.push({
      id: get("id") || uid(),
      date: get("date") || new Date().toISOString().slice(0, 10),
      symbol: get("symbol") || "",
      side: (get("side") as any) === "Short" ? "Short" : "Long",
      qty: Number(get("qty") || 0),
      entry: Number(get("entry") || 0),
      exit: get("exit") ? Number(get("exit")) : null,
      stop: Number(get("stop") || 0),
      fees: get("fees") ? Number(get("fees")) : 0,
      notes: get("notes").replace(/^"|"$/g, "").replace(/""/g, `"`),
    });
  }
  return out;
}

// --------------------- App ---------------------
export default function App() {
  const [trades, setTrades] = useState<Trade[]>([]);

  // load/save
  useEffect(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) setTrades(JSON.parse(raw));
    } catch {}
  }, []);
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(trades));
    } catch {}
  }, [trades]);

  // derived stats
  const stats = useMemo(() => {
    const closed = trades.filter((t) => pnlFor(t) !== null) as Trade[];
    const pnlList = closed.map((t) => pnlFor(t) as number);
    const rList = closed.map((t) => rMultipleFor(t) as number);

    const wins = pnlList.filter((v) => v > 0);
    const losses = pnlList.filter((v) => v < 0);

    const avgWin = wins.length
      ? wins.reduce((a, b) => a + b, 0) / wins.length
      : 0;
    const avgLoss = losses.length
      ? losses.reduce((a, b) => a + b, 0) / losses.length
      : 0;
    const winRate = closed.length ? wins.length / closed.length : 0;

    const net = pnlList.reduce((a, b) => a + b, 0);

    const avgRWin = rList.filter((r) => r > 0);
    const avgRLoss = rList.filter((r) => r < 0);
    const meanRWin = avgRWin.length
      ? avgRWin.reduce((a, b) => a + b, 0) / avgRWin.length
      : 0;
    const meanRLoss = avgRLoss.length
      ? avgRLoss.reduce((a, b) => a + b, 0) / avgRLoss.length
      : 0;
    const expR = winRate * meanRWin + (1 - winRate) * meanRLoss;

    const exp$ = closed.length ? net / closed.length : 0;

    const sorted = [...trades].sort((a, b) => a.date.localeCompare(b.date));
    let cum = 0;
    const equity = sorted.map((t) => {
      const p = pnlFor(t);
      if (p !== null) cum += p;
      return { date: t.date, equity: cum, pnl: p };
    });

    return {
      count: trades.length,
      closedCount: closed.length,
      net,
      avgWin,
      avgLoss,
      winRate,
      expR,
      exp$,
      equity,
    };
  }, [trades]);

  // actions
  function addBlank() {
    const today = new Date().toISOString().slice(0, 10);
    setTrades((t) => [
      {
        id: uid(),
        date: today,
        symbol: "",
        side: "Long",
        qty: 100,
        entry: 0,
        exit: null,
        stop: 0,
        fees: 0,
        notes: "",
      },
      ...t,
    ]);
  }
  function updateTrade(id: string, patch: Partial<Trade>) {
    setTrades((t) => t.map((tr) => (tr.id === id ? { ...tr, ...patch } : tr)));
  }
  function deleteTrade(id: string) {
    setTrades((t) => t.filter((tr) => tr.id !== id));
  }
  function clearAll() {
    if (confirm("Delete all trades?")) setTrades([]);
  }
  function exportCSV() {
    const blob = new Blob([toCSV(trades)], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `trades_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }
  function importCSV(file: File) {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const text = String(reader.result || "");
        // quick diagnostics
        console.log("CSV bytes:", text.length);
        const list = fromCSV(text);
        console.log("Parsed trades:", list.length, list.slice(0, 3));
        setTrades(list);
      } catch (err) {
        console.error(err);
        alert("Failed to import CSV");
      }
    };
    reader.readAsText(file);
  }

  // --------------------- UI ---------------------
  return (
    <div className="p-6 max-w-7xl mx-auto space-y-6">
      <header className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <h1 className="text-2xl font-bold">Trade Journal</h1>
        <div className="flex items-center gap-2">
          <button
            onClick={addBlank}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-2xl bg-black text-white hover:opacity-90"
          >
            <Plus className="w-4 h-4" />
            Add trade
          </button>

          <label className="inline-flex items-center gap-2 px-4 py-2 rounded-2xl border cursor-pointer hover:bg-muted">
            <Upload className="w-4 h-4" />
            <span>Import CSV</span>
            <input
              type="file"
              accept=".csv"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) importCSV(f);
                // FIX: allow re-uploading the same file again
                e.currentTarget.value = "";
              }}
            />
          </label>

          <button
            onClick={exportCSV}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-2xl border"
          >
            <Download className="w-4 h-4" /> Export CSV
          </button>

          <button
            onClick={clearAll}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-2xl border text-red-600"
          >
            <Trash2 className="w-4 h-4" /> Clear
          </button>
        </div>
      </header>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="border rounded-2xl p-4">
          <h2 className="font-semibold mb-3">Summary</h2>
          <dl className="grid grid-cols-2 gap-4 text-sm">
            <div>
              <dt className="text-gray-500">Trades (closed)</dt>
              <dd className="font-semibold">
                {stats.count} ({stats.closedCount})
              </dd>
            </div>
            <div>
              <dt className="text-gray-500">Net profit</dt>
              <dd className="font-semibold">{currency(stats.net)}</dd>
            </div>
            <div>
              <dt className="text-gray-500">Win rate</dt>
              <dd className="font-semibold">
                {(stats.winRate * 100).toFixed(1)}%
              </dd>
            </div>
            <div>
              <dt className="text-gray-500">Expectancy / trade</dt>
              <dd className="font-semibold">
                {currency(stats.exp$)} ({fmt(stats.expR, 2)} R)
              </dd>
            </div>
            <div>
              <dt className="text-gray-500">Avg winner</dt>
              <dd className="font-semibold">{currency(stats.avgWin)}</dd>
            </div>
            <div>
              <dt className="text-gray-500">Avg loser</dt>
              <dd className="font-semibold">{currency(stats.avgLoss)}</dd>
            </div>
          </dl>
        </div>

        <div className="lg:col-span-2 border rounded-2xl p-4">
          <h2 className="font-semibold mb-3">Equity Curve</h2>
          <div className="h-72">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart
                data={stats.equity}
                margin={{ top: 10, right: 20, bottom: 10, left: 0 }}
              >
                <CartesianGrid strokeDasharray="3 3" />
                <XAxis dataKey="date" tick={{ fontSize: 12 }} />
                <YAxis tick={{ fontSize: 12 }} domain={["auto", "auto"]} />
                <Tooltip
                  formatter={(value: any) => currency(value as number)}
                />
                <ReferenceLine y={0} strokeDasharray="3 3" />
                <Line
                  type="monotone"
                  dataKey="equity"
                  dot={false}
                  strokeWidth={2}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      <div className="border rounded-2xl">
        <div className="flex items-center justify-between p-4">
          <h2 className="font-semibold">Trades</h2>
          <div className="text-sm text-gray-500">
            PNL and R auto-calc from your inputs.
          </div>
        </div>
        <div className="overflow-x-auto p-4 pt-0">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left border-b">
                <th className="py-2 pr-2">Date</th>
                <th className="py-2 pr-2">Symbol</th>
                <th className="py-2 pr-2">Side</th>
                <th className="py-2 pr-2">Qty</th>
                <th className="py-2 pr-2">Entry</th>
                <th className="py-2 pr-2">Exit</th>
                <th className="py-2 pr-2">Stop</th>
                <th className="py-2 pr-2">Fees</th>
                <th className="py-2 pr-2">PNL</th>
                <th className="py-2 pr-2">R</th>
                <th className="py-2 pr-2">Notes</th>
                <th className="py-2 pr-2"></th>
              </tr>
            </thead>
            <tbody>
              {trades.map((t) => {
                const pnl = pnlFor(t);
                const r = rMultipleFor(t);
                return (
                  <tr key={t.id} className="border-b last:border-0">
                    <td className="py-2 pr-2 min-w-[120px]">
                      <input
                        type="date"
                        value={t.date}
                        onChange={(e) =>
                          updateTrade(t.id, { date: e.target.value })
                        }
                        className="w-full border rounded-lg px-2 py-1"
                      />
                    </td>
                    <td className="py-2 pr-2 min-w-[100px]">
                      <input
                        value={t.symbol}
                        onChange={(e) =>
                          updateTrade(t.id, {
                            symbol: e.target.value.toUpperCase(),
                          })
                        }
                        className="w-full border rounded-lg px-2 py-1"
                      />
                    </td>
                    <td className="py-2 pr-2 min-w-[110px]">
                      <select
                        value={t.side}
                        onChange={(e) =>
                          updateTrade(t.id, {
                            side: e.target.value as Trade["side"],
                          })
                        }
                        className="w-full border rounded-lg px-2 py-1"
                      >
                        <option value="Long">Long</option>
                        <option value="Short">Short</option>
                      </select>
                    </td>
                    <td className="py-2 pr-2 min-w-[90px]">
                      <input
                        type="number"
                        value={t.qty}
                        onChange={(e) =>
                          updateTrade(t.id, {
                            qty: parseNumber(e.target.value),
                          })
                        }
                        className="w-full border rounded-lg px-2 py-1"
                      />
                    </td>
                    <td className="py-2 pr-2 min-w-[90px]">
                      <input
                        type="number"
                        value={t.entry}
                        onChange={(e) =>
                          updateTrade(t.id, {
                            entry: parseNumber(e.target.value),
                          })
                        }
                        className="w-full border rounded-lg px-2 py-1"
                      />
                    </td>
                    <td className="py-2 pr-2 min-w-[90px]">
                      <input
                        type="number"
                        value={t.exit ?? ""}
                        placeholder="—"
                        onChange={(e) =>
                          updateTrade(t.id, {
                            exit:
                              e.target.value === ""
                                ? null
                                : parseNumber(e.target.value),
                          })
                        }
                        className="w-full border rounded-lg px-2 py-1"
                      />
                    </td>
                    <td className="py-2 pr-2 min-w-[90px]">
                      <input
                        type="number"
                        value={t.stop}
                        onChange={(e) =>
                          updateTrade(t.id, {
                            stop: parseNumber(e.target.value),
                          })
                        }
                        className="w-full border rounded-lg px-2 py-1"
                      />
                    </td>
                    <td className="py-2 pr-2 min-w-[90px]">
                      <input
                        type="number"
                        value={t.fees ?? 0}
                        onChange={(e) =>
                          updateTrade(t.id, {
                            fees: parseNumber(e.target.value),
                          })
                        }
                        className="w-full border rounded-lg px-2 py-1"
                      />
                    </td>
                    <td
                      className={
                        "py-2 pr-2 min-w-[110px] font-semibold " +
                        (pnl !== null && pnl < 0
                          ? "text-red-600"
                          : "text-emerald-600")
                      }
                    >
                      {pnl === null ? "—" : currency(pnl)}
                    </td>
                    <td
                      className={
                        "py-2 pr-2 min-w-[90px] font-semibold " +
                        (r !== null && r < 0
                          ? "text-red-600"
                          : "text-emerald-600")
                      }
                    >
                      {r === null ? "—" : fmt(r, 2)}
                    </td>
                    <td className="py-2 pr-2 min-w-[220px]">
                      <textarea
                        value={t.notes ?? ""}
                        onChange={(e) =>
                          updateTrade(t.id, { notes: e.target.value })
                        }
                        className="w-full border rounded-lg px-2 py-1"
                      />
                    </td>
                    <td className="py-2 pr-2">
                      <button
                        onClick={() => deleteTrade(t.id)}
                        className="p-2 rounded-lg hover:bg-muted"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      <div className="border rounded-2xl p-4">
        <h2 className="font-semibold mb-3">
          Position Sizing Helper (optional)
        </h2>
        <PositionSizer />
      </div>

      <footer className="text-xs text-gray-500 flex items-center gap-2">
        <RefreshCw className="w-3 h-3" /> Data is saved to your browser
        (localStorage). Use Export to back up.
      </footer>
    </div>
  );
}

// --------------------- Position Sizer ---------------------
function PositionSizer() {
  const [account, setAccount] = useState(25000);
  const [riskPct, setRiskPct] = useState(1);
  const [entry, setEntry] = useState(100);
  const [stop, setStop] = useState(95);

  const rps = Math.abs(entry - stop);
  const risk$ = account * (riskPct / 100);
  const qty = rps > 0 ? Math.floor(risk$ / rps) : 0;

  return (
    <div className="grid sm:grid-cols-2 lg:grid-cols-5 gap-4">
      <Field label="Account ($)">
        <input
          type="number"
          value={account}
          onChange={(e) => setAccount(parseNumber(e.target.value))}
          className="w-full border rounded-lg px-2 py-1"
        />
      </Field>
      <Field label="Risk %">
        <input
          type="number"
          value={riskPct}
          onChange={(e) => setRiskPct(parseNumber(e.target.value))}
          className="w-full border rounded-lg px-2 py-1"
        />
      </Field>
      <Field label="Entry">
        <input
          type="number"
          value={entry}
          onChange={(e) => setEntry(parseNumber(e.target.value))}
          className="w-full border rounded-lg px-2 py-1"
        />
      </Field>
      <Field label="Stop">
        <input
          type="number"
          value={stop}
          onChange={(e) => setStop(parseNumber(e.target.value))}
          className="w-full border rounded-lg px-2 py-1"
        />
      </Field>
      <Field label="Suggested Qty">
        <input
          readOnly
          value={qty}
          className="w-full border rounded-lg px-2 py-1 bg-gray-50"
        />
      </Field>
    </div>
  );
}

function Field({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-1">
      <div className="text-xs text-gray-500">{label}</div>
      {children}
    </div>
  );
}
