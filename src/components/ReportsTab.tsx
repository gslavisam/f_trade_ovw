import { useEffect, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { ArrowLeft, BarChart2, Download, Play, Plus, RefreshCw, Search, Trash2, X } from 'lucide-react';
import type { AssetType, DashboardContext, FullReport, SearchAssetResult } from '../types.ts';
import {
  getLocalReports,
  removeLocalReport,
  saveLocalReports,
  upsertLocalReport,
} from '../utils/localPersistence.ts';

interface ReportsTabProps {
  dashboardContext: DashboardContext;
}

function reportKey(report: FullReport): string {
  return `${report.ticker.toUpperCase()}|${report.asset_type.toLowerCase()}|${report.created_at}|${(report.report_text || '').slice(0, 60)}`;
}

function mergeLocalAndServerReports(
  localReports: FullReport[],
  serverReports: FullReport[]
): FullReport[] {
  const seen = new Set(localReports.map(reportKey));
  return [
    ...localReports,
    ...serverReports.filter((report) => {
      const key = reportKey(report);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    }),
  ];
}

export function ReportsTab({ dashboardContext }: ReportsTabProps) {
  const [reports, setReports] = useState<FullReport[]>([]);
  const [selectedReport, setSelectedReport] = useState<FullReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [dialogOpen, setDialogOpen] = useState(false);
  const [dlgType, setDlgType] = useState<AssetType>('crypto');
  const [dlgInstrument, setDlgInstrument] = useState('');
  const [dlgTicker, setDlgTicker] = useState('');
  const [dlgForce, setDlgForce] = useState(false);
  const [dlgStatus, setDlgStatus] = useState('');
  const [dlgSearch, setDlgSearch] = useState('');
  const [dlgResults, setDlgResults] = useState<SearchAssetResult[]>([]);
  const [dlgSearching, setDlgSearching] = useState(false);
  const [running, setRunning] = useState(false);
  const [regenerating, setRegenerating] = useState(false);

  async function loadReports() {
    setLoading(true);
    setError(null);
    try {
      const localReports = getLocalReports();
      const res = await fetch('/api/analysis/sync');
      if (res.ok) {
        const data = (await res.json()) as {
          persistent?: boolean;
          reports?: FullReport[];
        };
        if (typeof data.persistent !== 'boolean' || !Array.isArray(data.reports)) {
          throw new Error('Neispravan odgovor servera za arhivu izveštaja.');
        }
        const clean = data.persistent
          ? data.reports
          : mergeLocalAndServerReports(localReports, data.reports);
        setReports(clean);
        saveLocalReports(clean);
      } else if (localReports.length > 0) {
        setReports(localReports);
        setError(
          `Sinhronizacija nije uspela (HTTP ${res.status}); prikazana je lokalna arhiva.`
        );
      } else {
        setError(`Greška pri učitavanju izveštaja (HTTP ${res.status}).`);
      }
    } catch (err) {
      const localReports = getLocalReports();
      if (localReports.length > 0) {
        setReports(localReports);
        setError(
          `Sinhronizacija nije uspela; prikazana je lokalna arhiva. (${err instanceof Error ? err.message : String(err)})`
        );
      } else {
        setError(`Greška: ${err instanceof Error ? err.message : String(err)}`);
      }
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadReports();
  }, []);

  async function openReport(report: FullReport) {
    if (report.report_text) {
      setSelectedReport(report);
      return;
    }
    try {
      const res = await fetch(`/api/analysis/${report.id}`);
      if (res.ok) {
        setSelectedReport((await res.json()) as FullReport);
      }
    } catch {
      // ignore
    }
  }

  async function deleteReport(report: FullReport) {
    removeLocalReport(report.id, report.ticker, report.created_at);
    try {
      const res = await fetch(
        `/api/analysis/${report.id}?ticker=${encodeURIComponent(report.ticker)}&created_at=${encodeURIComponent(
          report.created_at
        )}`,
        { method: 'DELETE' }
      );
      if (res.ok || res.status === 404) {
        setSelectedReport(null);
        await loadReports();
      }
    } catch {
      // ignore
    }
  }

  useEffect(() => {
    if (!dialogOpen) return;
    const q = dlgSearch.trim();
    if (q.length < 2) {
      setDlgResults([]);
      setDlgSearching(false);
      return;
    }
    let cancelled = false;
    setDlgSearching(true);
    const t = setTimeout(async () => {
      try {
        const res = await fetch(`/api/asset/search?q=${encodeURIComponent(q)}`);
        if (!cancelled && res.ok) {
          const rows = (await res.json()) as SearchAssetResult[];
          setDlgResults(Array.isArray(rows) ? rows.slice(0, 6) : []);
        }
      } catch {
        // ignore search failure, manual fields remain available
      } finally {
        if (!cancelled) setDlgSearching(false);
      }
    }, 240);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [dialogOpen, dlgSearch]);

  function openDialog() {
    setDlgType(dashboardContext.asset_type || 'crypto');
    setDlgInstrument(dashboardContext.instrument_name || '');
    setDlgTicker(dashboardContext.ticker || '');
    setDlgSearch('');
    setDlgResults([]);
    setDlgForce(false);
    setDlgStatus('');
    setDialogOpen(true);
  }

  function applySearchSelection(item: SearchAssetResult) {
    const t = (item.asset_type || '').toLowerCase();
    const resolvedType: AssetType =
      t === 'crypto' || t === 'stock' || t === 'index' || t === 'commodity' ? t : 'stock';
    setDlgType(resolvedType);
    setDlgInstrument(item.name);
    setDlgTicker(item.ticker);
    setDlgSearch('');
    setDlgResults([]);
    setDlgStatus('');
  }

  async function runAnalysis() {
    const instr = dlgInstrument.trim();
    const ticker = (dlgTicker || instr).trim();
    if (!instr) {
      setDlgStatus('Unesite naziv instrumenta.');
      return;
    }
    setRunning(true);
    setDlgStatus(
      dlgForce
        ? 'Prisilno osvežavanje živih podataka i generisanje izveštaja...'
        : 'Generisanje finansijskog izveštaja u toku...'
    );
    try {
      const res = await fetch('/api/analysis/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          instrument_name: instr,
          asset_type: dlgType,
          ticker,
          save: true,
          force: dlgForce,
        }),
      });
      if (res.ok) {
        const data = (await res.json().catch(() => ({}))) as {
          saved_report?: FullReport;
          instrument_name?: string;
          asset_type?: string;
          ticker?: string;
          current_price?: number;
          report?: string;
          ai_provider?: string;
        };
        if (data.saved_report) {
          upsertLocalReport(data.saved_report);
        } else if (data.report) {
          upsertLocalReport({
            id: Date.now(),
            instrument_name: data.instrument_name || instr,
            asset_type: data.asset_type || dlgType,
            ticker: data.ticker || ticker.toUpperCase(),
            current_price: Number(data.current_price || 0),
            ai_provider: data.ai_provider || 'quantitative-engine',
            report_text: data.report,
            preview: data.report.slice(0, 200),
            created_at: new Date().toISOString().slice(0, 16).replace('T', ' '),
          });
        }
        setDlgStatus('Izveštaj uspešno sačuvan.');
        setTimeout(() => {
          setDialogOpen(false);
          void loadReports();
        }, 500);
      } else {
        const text = await res.text();
        setDlgStatus(`Greška: ${text.slice(0, 120)}`);
      }
    } catch (err) {
      setDlgStatus(`Mrežna greška: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setRunning(false);
    }
  }

  if (selectedReport) {
    return (
      <div className="space-y-4 pb-8">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => setSelectedReport(null)}
              className="p-1.5 rounded-lg text-slate-300 hover:bg-white/[0.08] transition-colors"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            <div className="min-w-0">
              <h1 className="text-lg font-bold text-white truncate">
                {selectedReport.instrument_name}
              </h1>
              <div className="text-xs text-slate-400 font-mono">
                {selectedReport.asset_type.toUpperCase()} · {selectedReport.ticker} · {selectedReport.created_at}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={regenerating}
              onClick={async () => {
                if (regenerating) return;
                setRegenerating(true);
                try {
                  const res = await fetch('/api/analysis/run', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                      instrument_name: selectedReport.instrument_name,
                      asset_type: selectedReport.asset_type,
                      ticker: selectedReport.ticker,
                      save: true,
                      force: true,
                    }),
                  });
                  if (res.ok) {
                    const data = (await res.json()) as {
                      saved_report?: FullReport;
                      instrument_name?: string;
                      asset_type?: string;
                      ticker?: string;
                      current_price?: number;
                      report?: string;
                      ai_provider?: string;
                    };
                    const fresh: FullReport =
                      data.saved_report || {
                        id: Date.now(),
                        instrument_name: data.instrument_name || selectedReport.instrument_name,
                        asset_type: data.asset_type || selectedReport.asset_type,
                        ticker: data.ticker || selectedReport.ticker,
                        current_price: Number(data.current_price || selectedReport.current_price),
                        ai_provider: data.ai_provider || 'quantitative-engine',
                        report_text: data.report || selectedReport.report_text,
                        preview: (data.report || '').slice(0, 200),
                        created_at: new Date().toISOString().slice(0, 16).replace('T', ' '),
                      };
                    upsertLocalReport(fresh);
                    setSelectedReport(fresh);
                    void loadReports();
                  }
                } finally {
                  setRegenerating(false);
                }
              }}
              title="Generiši svež izveštaj sa trenutnom cenom i vestima (zaobiđi keš)"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-blue-400/30 bg-blue-500/10 hover:bg-blue-500/20 disabled:opacity-50 text-blue-300 text-xs font-medium whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${regenerating ? 'animate-spin' : ''}`} />
              <span>{regenerating ? 'Osvežavanje...' : 'Osveži izveštaj'}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                const slug = (selectedReport.ticker || selectedReport.instrument_name || 'report')
                  .toLowerCase()
                  .replace(/[^a-z0-9_-]+/g, '_');
                const blob = new Blob([selectedReport.report_text || ''], {
                  type: 'text/markdown;charset=utf-8',
                });
                const url = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url;
                a.download = `analysis_${slug}.md`;
                a.click();
                URL.revokeObjectURL(url);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-white/[0.12] hover:bg-white/[0.06] text-slate-200 text-xs font-medium whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              <span>.MD</span>
            </button>

            <button
              type="button"
              onClick={() => {
                const slug = (selectedReport.ticker || selectedReport.instrument_name || 'report')
                  .toLowerCase()
                  .replace(/[^a-z0-9_-]+/g, '_');
                const blob = new Blob([JSON.stringify(selectedReport, null, 2)], {
                  type: 'application/json;charset=utf-8',
                });
                const url = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url;
                a.download = `analysis_${slug}.json`;
                a.click();
                URL.revokeObjectURL(url);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-white/[0.12] hover:bg-white/[0.06] text-slate-200 text-xs font-medium whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              <span>.JSON</span>
            </button>

            <button
              type="button"
              onClick={() => void deleteReport(selectedReport)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-red-500/20 hover:bg-red-500/10 text-red-400 text-xs font-medium whitespace-nowrap"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Obriši</span>
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs text-slate-400 tabular-nums">
          <span>
            Cena u vreme analize:{' '}
            <strong className="text-white font-mono">
              ${(selectedReport.current_price || 0).toLocaleString('en-US', {
                minimumFractionDigits: 2,
                maximumFractionDigits: 4,
              })}
            </strong>
          </span>
          <span>·</span>
          <span>Motor: {selectedReport.ai_provider}</span>
        </div>

        <div className="p-5 rounded-xl bg-[#131720] border border-white/[0.08] markdown-body overflow-x-auto">
          <ReactMarkdown remarkPlugins={[remarkGfm]}>
            {selectedReport.report_text || 'Nema teksta izveštaja.'}
          </ReactMarkdown>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4 pb-6">
      <div className="flex items-center justify-between gap-2">
        <div>
          <div className="flex items-center gap-2">
            <BarChart2 className="w-5 h-5 text-blue-400" />
            <h1 className="text-xl font-bold text-white">Finansijski izveštaji</h1>
          </div>
          <p className="text-xs text-slate-400 mt-0.5">
            Dubinski izveštaji sa tehničkim indikatorima i izvozom u MD / JSON
          </p>
        </div>
        <button
          type="button"
          onClick={openDialog}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold whitespace-nowrap shrink-0 transition-colors"
        >
          <Plus className="w-4 h-4" />
          <span>Novi izveštaj</span>
        </button>
      </div>

      {loading && (
        <div className="flex justify-center py-12">
          <div className="w-7 h-7 border-2 border-blue-400 border-t-transparent rounded-full animate-spin" />
        </div>
      )}

      {!loading && error && <p className="text-xs text-red-400">{error}</p>}

      {!loading && !error && reports.length === 0 && (
        <div className="p-8 rounded-xl bg-[#131720] border border-white/[0.08] text-center space-y-2">
          <BarChart2 className="w-10 h-10 text-slate-600 mx-auto" />
          <p className="text-sm font-medium text-slate-300">Nema sačuvanih izveštaja.</p>
          <p className="text-xs text-slate-500">Kliknite &ldquo;Novi izveštaj&rdquo; da pokrenete prvu analizu.</p>
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
        {reports.map((r) => (
          <button
            key={`${r.id}-${r.ticker}-${r.created_at}`}
            type="button"
            onClick={() => void openReport(r)}
            className="w-full text-left p-4 rounded-xl bg-[#131720] hover:bg-[#171c28] border border-white/[0.08] space-y-2 transition-colors"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="space-y-0.5 min-w-0">
                <div className="text-sm font-bold text-white truncate">{r.instrument_name}</div>
                <div className="text-[11px] font-mono text-slate-400">
                  {r.asset_type.toUpperCase()} · {r.ticker}
                </div>
              </div>
              <div className="text-right shrink-0 tabular-nums">
                <div className="text-sm font-mono font-bold text-white">
                  ${(r.current_price || 0).toLocaleString('en-US', {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 4,
                  })}
                </div>
                <div className="text-[10px] text-slate-500">{r.created_at}</div>
              </div>
            </div>
            <div className="h-px bg-white/[0.06]" />
            <p className="text-xs text-slate-400 line-clamp-2">{r.preview}</p>
          </button>
        ))}
      </div>

      {dialogOpen && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-xl bg-[#151a24] border border-white/[0.1] p-5 space-y-3.5 shadow-2xl">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-bold text-white">Novi finansijski izveštaj</h2>
              <button
                type="button"
                onClick={() => setDialogOpen(false)}
                aria-label="Zatvori"
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.06]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3">
              {/* Smart Instrument Search */}
              <div className="relative">
                <label className="block text-xs text-slate-300 font-medium mb-1">
                  Brza pretraga instrumenta
                </label>
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={dlgSearch}
                    onChange={(e) => setDlgSearch(e.target.value)}
                    placeholder="Kucaj naziv ili ticker (npr. Microsoft, Zlato, BTC, S&P)..."
                    className="w-full bg-[#0d1016] border border-blue-400/25 rounded-lg pl-8 pr-8 py-2 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-blue-400"
                  />
                  {dlgSearch && (
                    <button
                      type="button"
                      onClick={() => {
                        setDlgSearch('');
                        setDlgResults([]);
                      }}
                      aria-label="Obriši pretragu"
                      className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-white"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </div>

                {dlgSearch.trim().length >= 2 && (
                  <div className="mt-1.5 rounded-lg bg-[#0d1016] border border-white/[0.1] divide-y divide-white/[0.05] max-h-48 overflow-y-auto">
                    {dlgSearching ? (
                      <div className="px-3 py-2.5 text-xs text-slate-400">Pretraga instrumenata...</div>
                    ) : dlgResults.length === 0 ? (
                      <div className="px-3 py-2.5 text-xs text-slate-500">
                        Nema rezultata u listi — možeš direktno uneti naziv i ticker ispod.
                      </div>
                    ) : (
                      dlgResults.map((item) => (
                        <button
                          key={`${item.asset_type}-${item.id}`}
                          type="button"
                          onClick={() => applySearchSelection(item)}
                          className="w-full px-3 py-2 flex items-center justify-between text-left hover:bg-white/[0.05] transition-colors"
                        >
                          <div className="min-w-0">
                            <div className="text-xs font-semibold text-white truncate">{item.name}</div>
                            <div className="text-[11px] font-mono text-slate-400">
                              {item.ticker} · {item.asset_type.toUpperCase()}
                            </div>
                          </div>
                          <span className="text-[11px] font-medium text-blue-400 shrink-0 ml-2">
                            Izaberi
                          </span>
                        </button>
                      ))
                    )}
                  </div>
                )}
              </div>

              <div className="h-px bg-white/[0.07]" />

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Tip instrumenta</label>
                  <select
                    value={dlgType}
                    onChange={(e) => setDlgType(e.target.value as AssetType)}
                    className="w-full bg-[#0d1016] border border-white/[0.12] rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-blue-400"
                  >
                    <option value="crypto">Kriptovaluta</option>
                    <option value="stock">Akcija / ETF</option>
                    <option value="index">Berzanski indeks</option>
                    <option value="commodity">Roba / Fjučers</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs text-slate-400 mb-1">Ticker / ID</label>
                  <input
                    type="text"
                    value={dlgTicker}
                    onChange={(e) => setDlgTicker(e.target.value)}
                    placeholder="NVDA, BTC, GC=F, ^GSPC"
                    className="w-full bg-[#0d1016] border border-white/[0.12] rounded-lg px-3 py-2 text-xs text-white font-mono focus:outline-none focus:border-blue-400"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs text-slate-400 mb-1">Naziv instrumenta</label>
                <input
                  type="text"
                  value={dlgInstrument}
                  onChange={(e) => setDlgInstrument(e.target.value)}
                  placeholder="npr. Microsoft Corp., Bitcoin, Gold"
                  className="w-full bg-[#0d1016] border border-white/[0.12] rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-blue-400"
                />
              </div>

              <label className="flex items-center gap-2 pt-0.5 text-xs text-slate-300 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={dlgForce}
                  onChange={(e) => setDlgForce(e.target.checked)}
                  className="rounded border-white/20 bg-[#0d1016] text-blue-500 focus:ring-blue-500"
                />
                <span>Prisilno osveži podatke (zaobiđi 15-min keš)</span>
              </label>

              {dlgStatus && <p className="text-xs text-blue-300">{dlgStatus}</p>}
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setDialogOpen(false)}
                className="px-3.5 py-2 rounded-lg text-xs text-slate-300 hover:bg-white/[0.06]"
              >
                Otkaži
              </button>
              <button
                type="button"
                disabled={running}
                onClick={runAnalysis}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-60 text-white text-xs font-semibold"
              >
                <Play className="w-3.5 h-3.5" />
                <span>Pokreni analizu</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
