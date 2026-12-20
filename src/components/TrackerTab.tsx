import { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Database,
  ExternalLink,
  Radar,
  RefreshCw,
  Target,
  Trash2,
} from 'lucide-react';
import type {
  LiveTrackedItem,
  MarketAsset,
  PricePoint,
  TrackerLiveResponse,
} from '../types.ts';
import {
  getLocalTracked,
  removeLocalTracked,
  saveLocalTrackedList,
} from '../utils/localPersistence.ts';

interface TrackerTabProps {
  onShowToast: (msg: string, isError?: boolean) => void;
  onSelectAsset: (asset: MarketAsset) => void;
  onTrackedChange: () => void;
}

const STATUS_BADGE: Record<LiveTrackedItem['status'], { label: string; cls: string }> = {
  TARGET_HIT: { label: 'Cilj dostignut', cls: 'text-emerald-300 bg-emerald-400/15' },
  ON_TRACK: { label: 'U pravom smeru', cls: 'text-green-400 bg-green-400/10' },
  OFF_TRACK: { label: 'Suprotan smer', cls: 'text-amber-300 bg-amber-400/10' },
  STOP_HIT: { label: 'Stop-Loss probijen', cls: 'text-red-400 bg-red-400/15' },
};

function fmtPrice(v: number): string {
  return `$${v.toLocaleString('en-US', {
    minimumFractionDigits: v > 0 && v < 1 ? 4 : 2,
    maximumFractionDigits: v > 0 && v < 1 ? 4 : 2,
  })}`;
}

function computeTrackerSummary(items: LiveTrackedItem[]): TrackerLiveResponse['summary'] {
  const total = items.length;
  const onTrackCount = items.filter(
    (i) => i.status === 'TARGET_HIT' || i.status === 'ON_TRACK'
  ).length;
  const targetHits = items.filter((i) => i.status === 'TARGET_HIT').length;
  const winRatePct = total > 0 ? Math.round((onTrackCount / total) * 100) : 0;
  const avgReturnPct =
    total > 0
      ? Number((items.reduce((s, i) => s + (i.directed_return_pct || 0), 0) / total).toFixed(2))
      : 0;
  return {
    total,
    on_track_count: onTrackCount,
    target_hits: targetHits,
    win_rate_pct: winRatePct,
    avg_return_pct: avgReturnPct,
  };
}

export function TrackerTab({ onShowToast, onSelectAsset, onTrackedChange }: TrackerTabProps) {
  const [data, setData] = useState<TrackerLiveResponse | null>(null);
  const [histories, setHistories] = useState<Record<number, PricePoint[]>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [deletingKey, setDeletingKey] = useState<string | null>(null);
  const loadSeqRef = useRef(0);

  async function loadTracker(force = false) {
    const seq = ++loadSeqRef.current;
    setLoading(true);
    setError(null);
    try {
      const localSnapshots = getLocalTracked();
      const res = await fetch('/api/tracker/live', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ snapshots: localSnapshots, force }),
      });
      if (seq !== loadSeqRef.current) return;
      if (!res.ok) {
        setError('Greška pri učitavanju praćenih pozicija.');
        return;
      }
      const payload = (await res.json()) as TrackerLiveResponse;
      if (seq !== loadSeqRef.current) return;

      const isPersistent = payload.storage?.persistent !== false;
      let nextItems = payload.items || [];
      if (!isPersistent) {
        // On ephemeral serverless storage (e.g. Vercel), localStorage is the source of truth:
        // never resurrect items that were deleted locally while this request was in flight.
        const currentLocalKeys = new Set(
          getLocalTracked().map((s) => s.asset_id.toLowerCase())
        );
        nextItems = nextItems.filter((it) => currentLocalKeys.has(it.asset_id.toLowerCase()));
      } else {
        saveLocalTrackedList(nextItems);
      }

      setData({
        ...payload,
        items: nextItems,
        summary: computeTrackerSummary(nextItems),
      });

      const histEntries = await Promise.all(
        nextItems.map(async (it) => {
          try {
            const hr = await fetch(
              `/api/asset/${encodeURIComponent(it.asset_id)}/history?days=7&asset_type=${encodeURIComponent(
                it.asset_type || 'crypto'
              )}`
            );
            if (hr.ok) {
              const pts = (await hr.json()) as PricePoint[];
              return [it.id, pts] as const;
            }
          } catch {
            // ignore
          }
          return [it.id, [] as PricePoint[]] as const;
        })
      );
      if (seq !== loadSeqRef.current) return;
      setHistories(Object.fromEntries(histEntries));
    } catch (err) {
      if (seq !== loadSeqRef.current) return;
      setError(err instanceof Error ? err.message : 'Dogodila se greška');
    } finally {
      if (seq === loadSeqRef.current) {
        setLoading(false);
      }
    }
  }

  useEffect(() => {
    void loadTracker();
  }, []);

  async function handleDelete(id: number, assetId: string) {
    const itemKey = `${id}::${assetId.toLowerCase()}`;
    setDeletingKey(itemKey);
    // Invalidate any in-flight live fetch so stale data cannot bounce back
    loadSeqRef.current += 1;
    setLoading(false);

    const prevData = data;
    const prevLocal = getLocalTracked();
    removeLocalTracked(id, assetId);

    setData((curr) => {
      if (!curr) return curr;
      const filtered = curr.items.filter(
        (it) => it.id !== id && it.asset_id.toLowerCase() !== assetId.toLowerCase()
      );
      return {
        ...curr,
        items: filtered,
        summary: computeTrackerSummary(filtered),
      };
    });
    setHistories((curr) => {
      if (!(id in curr)) return curr;
      const next = { ...curr };
      delete next[id];
      return next;
    });
    onTrackedChange();

    try {
      const res = await fetch(
        `/api/tracker/${id}?asset_id=${encodeURIComponent(assetId)}`,
        { method: 'DELETE' }
      );
      if (res.ok || res.status === 404) {
        onShowToast('Pozicija uklonjena iz Trackera.');
        // Ensure persistent servers stay in sync if another tab changed something
        if (prevData?.storage?.persistent === true) {
          void loadTracker();
        }
      } else if (prevData?.storage?.persistent === true) {
        saveLocalTrackedList(prevLocal);
        setData(prevData);
        onTrackedChange();
        onShowToast('Greška pri brisanju pozicije.', true);
      } else {
        onShowToast('Pozicija uklonjena iz Trackera.');
      }
    } catch {
      if (prevData?.storage?.persistent === true) {
        saveLocalTrackedList(prevLocal);
        setData(prevData);
        onTrackedChange();
        onShowToast('Greška pri brisanju.', true);
      } else {
        onShowToast('Pozicija uklonjena iz Trackera.');
      }
    } finally {
      setDeletingKey((curr) => (curr === itemKey ? null : curr));
    }
  }

  const items = data?.items || [];
  const summary = data?.summary;
  const storage = data?.storage;

  return (
    <div className="space-y-4 pb-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="flex items-center gap-2">
            <Target className="w-5 h-5 text-blue-400" />
            <h1 className="text-xl font-bold text-white">Swing Tracker &amp; Tačnost</h1>
          </div>
          <p className="text-xs text-slate-400 mt-0.5">
            Praćenje sačuvanih swing postavki (Target 1 i Stop-Loss) prema trenutnim tržišnim cenama
          </p>
        </div>
        <div className="flex items-center gap-2">
          {storage && (
            <span className="inline-flex items-center gap-1.5 text-[11px] text-slate-400 font-mono">
              <Database className="w-3.5 h-3.5 text-emerald-400" />
              <span>{storage.engine.toUpperCase()}</span>
            </span>
          )}
          <button
            type="button"
            onClick={() => void loadTracker(true)}
            disabled={loading}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.09] text-xs font-medium text-slate-200 transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Osveži</span>
          </button>
        </div>
      </div>

      {/* Live Model Accuracy & P&L Summary Strip */}
      {summary && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 tabular-nums">
          <div className="p-3.5 rounded-xl bg-[#131720] border border-white/[0.08]">
            <div className="text-[11px] text-slate-400">Praćene pozicije</div>
            <div className="text-lg font-bold text-white font-mono mt-0.5">{summary.total}</div>
            <div className="text-[11px] text-slate-500">
              {storage?.persistent === false ? 'Sačuvano lokalno + sesija' : 'Sačuvano u SQLite'}
            </div>
          </div>
          <div className="p-3.5 rounded-xl bg-[#131720] border border-white/[0.08]">
            <div className="text-[11px] text-slate-400">Tačnost smera (Win-Rate)</div>
            <div className="text-lg font-bold text-emerald-400 font-mono mt-0.5">
              {summary.win_rate_pct}%
            </div>
            <div className="text-[11px] text-slate-500">
              {summary.on_track_count} / {summary.total} u smeru cilja
            </div>
          </div>
          <div className="p-3.5 rounded-xl bg-[#131720] border border-white/[0.08]">
            <div className="text-[11px] text-slate-400">Prosečan P&amp;L</div>
            <div
              className={`text-lg font-bold font-mono mt-0.5 ${
                summary.avg_return_pct >= 0 ? 'text-green-400' : 'text-red-400'
              }`}
            >
              {summary.avg_return_pct >= 0 ? '+' : ''}
              {summary.avg_return_pct.toFixed(2)}%
            </div>
            <div className="text-[11px] text-slate-500">Prosek svih pozicija</div>
          </div>
          <div className="p-3.5 rounded-xl bg-[#131720] border border-white/[0.08]">
            <div className="text-[11px] text-slate-400">Dostignuti ciljevi</div>
            <div className="text-lg font-bold text-blue-400 font-mono mt-0.5 inline-flex items-center gap-1.5">
              <CheckCircle2 className="w-4 h-4" />
              <span>{summary.target_hits}</span>
            </div>
            <div className="text-[11px] text-slate-500">Pogodak Target 1</div>
          </div>
        </div>
      )}

      {loading && !data && (
        <div className="flex justify-center py-12">
          <div className="w-7 h-7 border-2 border-blue-400 border-t-transparent rounded-full animate-spin" />
        </div>
      )}

      {!loading && error && <p className="text-xs text-red-400">{error}</p>}

      {!loading && !error && items.length === 0 && (
        <div className="p-8 rounded-xl bg-[#131720] border border-white/[0.08] text-center space-y-1.5">
          <p className="text-sm font-medium text-slate-300">
            Trenutno nema praćenih swing pozicija.
          </p>
          <p className="text-xs text-slate-500">
            Otvorite detalje bilo kog instrumenta i kliknite &ldquo;Zaprati u Trackeru&rdquo;.
          </p>
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        {items.map((item) => {
          const ticker = (item.ticker || 'UNK').toUpperCase();
          const entryPrice = item.current_price || 0;
          const targetPrice = item.target_price || item.expected_price_7d || 0;
          const stopLoss = item.stop_loss || item.bear_case || 0;
          const confidence = item.model_confidence || 0;
          const statusMeta = STATUS_BADGE[item.status] || STATUS_BADGE.ON_TRACK;
          const liveDelta = item.actual_change_pct;
          const isLivePos = liveDelta >= 0;

          let elapsedLabel = 'Danas';
          if (item.tracked_at) {
            const parsed = new Date(item.tracked_at.replace(' ', 'T') + 'Z');
            if (!Number.isNaN(parsed.getTime())) {
              const elapsedDays = Math.max(
                0,
                Math.floor((Date.now() - parsed.getTime()) / (1000 * 60 * 60 * 24))
              );
              elapsedLabel = elapsedDays === 0 ? 'Danas' : `Pre ${elapsedDays}d`;
            }
          }

          const histData = histories[item.id] || [];
          const recent = histData.slice(-7);

          return (
            <div
              key={item.id}
              className="p-4 rounded-xl bg-[#131720] border border-white/[0.08] space-y-3"
            >
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() =>
                    onSelectAsset({
                      id: item.asset_id,
                      name: item.asset_name,
                      ticker,
                      current_price: item.live_price || entryPrice,
                      change_24h: liveDelta,
                      asset_type: item.asset_type,
                    })
                  }
                  className="flex items-center gap-2.5 min-w-0 text-left group"
                >
                  <div className="w-8 h-8 rounded-full bg-blue-500/15 text-blue-300 flex items-center justify-center text-xs font-bold shrink-0">
                    {ticker[0]}
                  </div>
                  <div className="min-w-0">
                    <div className="text-sm font-bold text-white group-hover:text-blue-300 inline-flex items-center gap-1 truncate">
                      <span className="truncate">{item.asset_name}</span>
                      <ExternalLink className="w-3 h-3 shrink-0 opacity-60" />
                    </div>
                    <div className="flex items-center gap-2 mt-0.5 text-[11px] text-slate-400">
                      <span className="font-mono">{ticker}</span>
                      <span>·</span>
                      <span className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${statusMeta.cls}`}>
                        {statusMeta.label}
                      </span>
                      <span className="text-slate-500">{elapsedLabel}</span>
                    </div>
                  </div>
                </button>
                <button
                  type="button"
                  disabled={deletingKey === `${item.id}::${item.asset_id.toLowerCase()}`}
                  onClick={() => void handleDelete(item.id, item.asset_id)}
                  title="Ukloni iz Trackera"
                  className="p-1.5 rounded-lg text-slate-500 hover:text-red-400 hover:bg-white/[0.05] disabled:opacity-40 transition-colors shrink-0"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>

              <div className="p-3 rounded-lg bg-[#0d1016] border border-white/[0.06] space-y-2.5 tabular-nums">
                <div className="flex items-center justify-between text-[11px] font-semibold text-slate-400">
                  <span className="inline-flex items-center gap-1">
                    <Radar className="w-3.5 h-3.5" />
                    <span>{item.stance || 'SWING'} SETUP</span>
                  </span>
                  <span>
                    {item.risk_reward ? `R:R 1:${item.risk_reward} · ` : ''}Horizont 3–14d
                  </span>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                  <div>
                    <div className="text-[10px] text-slate-500">Ulaz</div>
                    <div className="font-mono font-semibold text-white">{fmtPrice(entryPrice)}</div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-500">Live cena</div>
                    <div className={`font-mono font-semibold ${isLivePos ? 'text-green-400' : 'text-red-400'}`}>
                      {fmtPrice(item.live_price)}{' '}
                      <span className="text-[10px]">
                        ({isLivePos ? '+' : ''}
                        {liveDelta.toFixed(2)}%)
                      </span>
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-500">Target (TP1)</div>
                    <div className="font-mono font-semibold text-emerald-400">{fmtPrice(targetPrice)}</div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-500">Stop-Loss</div>
                    <div className="font-mono font-semibold text-red-400">{fmtPrice(stopLoss)}</div>
                  </div>
                </div>
              </div>

              {recent.length > 0 && (
                <div className="flex gap-2 overflow-x-auto pb-1">
                  {recent.map((pt, i) => {
                    const dp = pt.price || 0;
                    const dc = entryPrice > 0 ? ((dp - entryPrice) / entryPrice) * 100 : 0;
                    const dColor = dc >= 0 ? 'text-green-400' : 'text-red-400';
                    return (
                      <div
                        key={`${pt.date}-${i}`}
                        className="shrink-0 w-[74px] p-1.5 rounded-lg bg-[#0d1016] border border-white/[0.06] text-center tabular-nums"
                      >
                        <div className="text-[10px] text-slate-500 truncate">{pt.date}</div>
                        <div className={`text-[11px] font-mono font-semibold ${dColor}`}>
                          {dp < 10000 ? `$${dp.toFixed(2)}` : `$${Math.round(dp).toLocaleString('en-US')}`}
                        </div>
                        <div className={`text-[10px] ${dColor}`}>
                          {dc >= 0 ? '+' : ''}
                          {dc.toFixed(1)}%
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
