import { useEffect, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { ArrowLeft, BarChart2, Download, Play, Plus, RefreshCw, Trash2 } from 'lucide-react';
import type { AssetType, DashboardContext, FullReport } from '../types.ts';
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

  function openDialog() {
    setDlgType(dashboardContext.asset_type || 'crypto');
    setDlgInstrument(dashboardContext.instrument_name || '');
    setDlgTicker(dashboardContext.ticker || '');
    setDlgForce(false);
    setDlgStatus('');
    setDialogOpen(true);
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
          <div className="w-full max-w-sm rounded-xl bg-[#151a24] border border-white/[0.1] p-5 space-y-3 shadow-2xl">
            <h2 className="text-base font-bold text-white">Novi finansijski izveštaj</h2>

            <div className="space-y-2.5">
              <div>
                <label className="block text-xs text-slate-400 mb-1">Tip instrumenta</label>
                <select
                  value={dlgType}
                  onChange={(e) => setDlgType(e.target.value as AssetType)}
                  className="w-full bg-[#0d1016] border border-white/[0.12] rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-blue-400"
                >
                  <option value="crypto">Kriptovaluta</option>
                  <option value="stock">Akcija (Stock)</option>
                  <option value="index">Berzanski indeks</option>
                  <option value="commodity">Roba / Futures</option>
                </select>
              </div>

              <div>
                <label className="block text-xs text-slate-400 mb-1">
                  Naziv (npr. Nvidia, Bitcoin, Gold, S&amp;P 500)
                </label>
                <input
                  type="text"
                  value={dlgInstrument}
                  onChange={(e) => setDlgInstrument(e.target.value)}
                  className="w-full bg-[#0d1016] border border-white/[0.12] rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-blue-400"
                />
              </div>

              <div>
                <label className="block text-xs text-slate-400 mb-1">
                  Ticker / ID (npr. NVDA, bitcoin, GC=F, ^GSPC)
                </label>
                <input
                  type="text"
                  value={dlgTicker}
                  onChange={(e) => setDlgTicker(e.target.value)}
                  className="w-full bg-[#0d1016] border border-white/[0.12] rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-blue-400"
                />
              </div>

              <label className="flex items-center gap-2 pt-1 text-xs text-slate-300 cursor-pointer select-none">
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
