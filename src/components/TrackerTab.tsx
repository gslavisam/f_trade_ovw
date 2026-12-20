import { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Database,
  ExternalLink,
  Pencil,
  Radar,
  RefreshCw,
  Target,
  Trash2,
} from 'lucide-react';
import type {
  LiveTrackedItem,
  MarketAsset,
  PricePoint,
  TrackedSnapshot,
  TrackerLiveResponse,
} from '../types.ts';
import {
  getLocalTracked,
  removeLocalTracked,
  saveLocalTrackedList,
  upsertLocalTracked,
} from '../utils/localPersistence.ts';
import {
  normalizeStrategyLabel,
  TradePlanModal,
  type TradePlanPayload,
} from './TradePlanModal.tsx';

interface TrackerTabProps {
  onShowToast: (msg: string, isError?: boolean) => void;
  onSelectAsset: (asset: MarketAsset) => void;
  onTrackedChange: () => void;
}

type StatusFilter = 'ALL' | 'OPEN' | 'CLOSED';

const STATUS_BADGE: Record<LiveTrackedItem['status'], { label: string; cls: string }> = {
  TARGET_HIT: { label: 'Cilj dostignut', cls: 'text-emerald-300 bg-emerald-400/15' },
  ON_TRACK: { label: 'U pravom smeru', cls: 'text-green-400 bg-green-400/10' },
  OFF_TRACK: { label: 'Suprotan smer', cls: 'text-amber-300 bg-amber-400/10' },
  STOP_HIT: { label: 'Stop-Loss probijen', cls: 'text-red-400 bg-red-400/15' },
  CLOSED: { label: 'Zatvoreno', cls: 'text-slate-200 bg-white/[0.1]' },
};

function fmtPrice(v: number): string {
  return `$${v.toLocaleString('en-US', {
    minimumFractionDigits: v > 0 && v < 1 ? 4 : 2,
    maximumFractionDigits: v > 0 && v < 1 ? 4 : 2,
  })}`;
}

function fmtUsdSigned(v: number): string {
  const abs = Math.abs(v).toLocaleString('en-US', {
    minimumFractionDigits: Math.abs(v) < 10 ? 2 : 0,
    maximumFractionDigits: Math.abs(v) < 10 ? 2 : 0,
  });
  return `${v >= 0 ? '+' : '-'}$${abs}`;
}

function enrichItemLocally(base: TrackedSnapshot, livePrice: number): LiveTrackedItem {
  const entry = (base.current_price || 0) > 0 ? base.current_price : livePrice;
  const target = (base.target_price || 0) > 0 ? base.target_price || 0 : base.expected_price_7d || 0;
  const stop = (base.stop_loss || 0) > 0 ? base.stop_loss || 0 : base.bear_case || 0;
  const isClosed = base.position_status === 'CLOSED';
  const evalPrice = isClosed && Number(base.exit_price || 0) > 0 ? Number(base.exit_price) : livePrice;
  const actualPct = entry > 0 ? ((evalPrice - entry) / entry) * 100 : 0;
  const expectedPct = entry > 0 ? ((target - entry) / entry) * 100 : 0;
  const stanceUpper = String(base.stance || 'NEUTRAL').toUpperCase();
  const isShort =
    stanceUpper === 'SHORT' ||
    stanceUpper === 'BEARISH' ||
    (entry > 0 && target > 0 && target < entry);

  let status: LiveTrackedItem['status'] = 'ON_TRACK';
  if (isClosed) {
    status = 'CLOSED';
  } else if (isShort) {
    if (livePrice <= target && target > 0) status = 'TARGET_HIT';
    else if (livePrice >= stop && stop > 0) status = 'STOP_HIT';
    else if (livePrice <= entry) status = 'ON_TRACK';
    else status = 'OFF_TRACK';
  } else {
    if (livePrice >= target && target > 0) status = 'TARGET_HIT';
    else if (livePrice <= stop && stop > 0) status = 'STOP_HIT';
    else if (livePrice >= entry) status = 'ON_TRACK';
    else status = 'OFF_TRACK';
  }

  const directedReturnPct = isShort ? -actualPct : actualPct;
  const sizeUsd = Number(base.position_size_usd || 0);
  const pnlUsd = sizeUsd > 0 ? Number(((sizeUsd * directedReturnPct) / 100).toFixed(2)) : undefined;

  return {
    ...base,
    live_price: livePrice,
    actual_change_pct: Number(actualPct.toFixed(2)),
    directed_return_pct: Number(directedReturnPct.toFixed(2)),
    expected_change_pct: Number(expectedPct.toFixed(2)),
    pnl_usd: pnlUsd,
    status,
  };
}

function computeTrackerSummary(items: LiveTrackedItem[]): TrackerLiveResponse['summary'] {
  const total = items.length;
  const openCount = items.filter((i) => i.status !== 'CLOSED').length;
  const closedCount = items.filter((i) => i.status === 'CLOSED').length;
  const onTrackCount = items.filter((i) =>
    i.status === 'CLOSED'
      ? i.directed_return_pct > 0
      : i.status === 'TARGET_HIT' || i.status === 'ON_TRACK'
  ).length;
  const targetHits = items.filter((i) => i.status === 'TARGET_HIT').length;
  const winRatePct = total > 0 ? Math.round((onTrackCount / total) * 100) : 0;
  const avgReturnPct =
    total > 0
      ? Number((items.reduce((s, i) => s + (i.directed_return_pct || 0), 0) / total).toFixed(2))
      : 0;
  const totalPnlUsd = Number(
    items.reduce((s, i) => s + (typeof i.pnl_usd === 'number' ? i.pnl_usd : 0), 0).toFixed(2)
  );
  return {
    total,
    open_count: openCount,
    closed_count: closedCount,
    on_track_count: onTrackCount,
    target_hits: targetHits,
    win_rate_pct: winRatePct,
    avg_return_pct: avgReturnPct,
    total_pnl_usd: totalPnlUsd,
  };
}

export function TrackerTab({ onShowToast, onSelectAsset, onTrackedChange }: TrackerTabProps) {
  const [data, setData] = useState<TrackerLiveResponse | null>(null);
  const [histories, setHistories] = useState<Record<number, PricePoint[]>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [deletingKey, setDeletingKey] = useState<string | null>(null);
  const [editingItem, setEditingItem] = useState<LiveTrackedItem | null>(null);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('ALL');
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

  async function handleSaveEdit(plan: TradePlanPayload) {
    if (!editingItem) return;
    const prevData = data;
    const prevLocal = getLocalTracked();
    loadSeqRef.current += 1;
    setLoading(false);

    const optimisticSnapshot: TrackedSnapshot = {
      ...editingItem,
      current_price: plan.current_price,
      stop_loss: plan.stop_loss,
      target_price: plan.target_price,
      target_price_2: plan.target_price_2,
      risk_reward: plan.risk_reward,
      stance: plan.stance,
      strategy_label: plan.strategy_label,
      position_size_pct: plan.position_size_pct,
      position_size_usd: plan.position_size_usd,
      notes: plan.notes,
      position_status: plan.position_status,
      exit_price: plan.exit_price,
      closed_at:
        plan.position_status === 'CLOSED'
          ? editingItem.closed_at || new Date().toISOString().slice(0, 16).replace('T', ' ')
          : '',
    };

    const nextLiveItem = enrichItemLocally(optimisticSnapshot, editingItem.live_price);
    upsertLocalTracked(optimisticSnapshot);
    setData((curr) => {
      if (!curr) return curr;
      const updated = curr.items.map((it) =>
        it.id === editingItem.id || it.asset_id.toLowerCase() === editingItem.asset_id.toLowerCase()
          ? nextLiveItem
          : it
      );
      return {
        ...curr,
        items: updated,
        summary: computeTrackerSummary(updated),
      };
    });
    onTrackedChange();

    try {
      const res = await fetch(`/api/tracker/${editingItem.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          asset_id: editingItem.asset_id,
          current_price: plan.current_price,
          stop_loss: plan.stop_loss,
          target_price: plan.target_price,
          target_price_2: plan.target_price_2,
          risk_reward: plan.risk_reward,
          stance: plan.stance,
          strategy_label: plan.strategy_label,
          position_size_pct: plan.position_size_pct,
          position_size_usd: plan.position_size_usd,
          notes: plan.notes,
          position_status: plan.position_status,
          exit_price: plan.exit_price,
        }),
      });

      if (res.ok) {
        const body = (await res.json().catch(() => ({}))) as { item?: TrackedSnapshot };
        if (body.item) {
          upsertLocalTracked(body.item);
          const serverEnriched = enrichItemLocally(body.item, editingItem.live_price);
          setData((curr) => {
            if (!curr) return curr;
            const updated = curr.items.map((it) =>
              it.id === editingItem.id || it.asset_id.toLowerCase() === editingItem.asset_id.toLowerCase()
                ? serverEnriched
                : it
            );
            return {
              ...curr,
              items: updated,
              summary: computeTrackerSummary(updated),
            };
          });
        }
        onShowToast(
          plan.position_status === 'CLOSED'
            ? 'Paper pozicija je zatvorena i sačuvana.'
            : 'Plan pozicije je ažuriran.'
        );
      } else if (prevData?.storage?.persistent === true) {
        saveLocalTrackedList(prevLocal);
        setData(prevData);
        onTrackedChange();
        const errBody = await res.json().catch(() => ({}));
        throw new Error(errBody.detail || 'Greška pri čuvanju izmena.');
      } else {
        onShowToast(
          plan.position_status === 'CLOSED'
            ? 'Paper pozicija je zatvorena (sačuvano lokalno).'
            : 'Plan pozicije je ažuriran (sačuvano lokalno).'
        );
      }
    } catch (err) {
      if (prevData?.storage?.persistent === true) {
        saveLocalTrackedList(prevLocal);
        setData(prevData);
        onTrackedChange();
        throw err instanceof Error ? err : new Error('Mrežna greška pri čuvanju.');
      }
      onShowToast('Plan pozicije je ažuriran lokalno.');
    }
  }

  async function handleDelete(id: number, assetId: string) {
    const itemKey = `${id}::${assetId.toLowerCase()}`;
    setDeletingKey(itemKey);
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

  const allItems = data?.items || [];
  const summary = data?.summary;
  const storage = data?.storage;
  const closedCount = summary?.closed_count ?? allItems.filter((i) => i.status === 'CLOSED').length;
  const openCount = summary?.open_count ?? allItems.length - closedCount;
  const visibleItems = allItems.filter((it) => {
    if (statusFilter === 'OPEN') return it.status !== 'CLOSED';
    if (statusFilter === 'CLOSED') return it.status === 'CLOSED';
    return true;
  });
  const hasUsdSizing = allItems.some((i) => Number(i.position_size_usd || 0) > 0);

  return (
    <div className="space-y-4 pb-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="flex items-center gap-2">
            <Target className="w-5 h-5 text-blue-400" />
            <h1 className="text-xl font-bold text-white">Swing Tracker &amp; Paper Trading</h1>
          </div>
          <p className="text-xs text-slate-400 mt-0.5">
            Prati prilagođene paper strategije (Entry, SL, TP1/TP2, veličina pozicije i beleške) prema live cenama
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
              {closedCount > 0
                ? `${openCount} otvorenih · ${closedCount} zatvorenih`
                : storage?.persistent === false
                  ? 'Sačuvano lokalno + sesija'
                  : 'Sačuvano u SQLite'}
            </div>
          </div>
          <div className="p-3.5 rounded-xl bg-[#131720] border border-white/[0.08]">
            <div className="text-[11px] text-slate-400">Tačnost smera (Win-Rate)</div>
            <div className="text-lg font-bold text-emerald-400 font-mono mt-0.5">
              {summary.win_rate_pct}%
            </div>
            <div className="text-[11px] text-slate-500">
              {summary.on_track_count} / {summary.total} u profitu / smeru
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
            <div className="text-[11px] text-slate-500">
              {hasUsdSizing && typeof summary.total_pnl_usd === 'number'
                ? `Ukupno ${fmtUsdSigned(summary.total_pnl_usd)}`
                : 'Usmereni prinos (LONG/SHORT)'}
            </div>
          </div>
          <div className="p-3.5 rounded-xl bg-[#131720] border border-white/[0.08]">
            <div className="text-[11px] text-slate-400">Dostignuti ciljevi</div>
            <div className="text-lg font-bold text-blue-400 font-mono mt-0.5 inline-flex items-center gap-1.5">
              <CheckCircle2 className="w-4 h-4" />
              <span>{summary.target_hits}</span>
            </div>
            <div className="text-[11px] text-slate-500">Pogodak Target 1 (otvorene)</div>
          </div>
        </div>
      )}

      {closedCount > 0 && (
        <div className="flex items-center gap-1.5">
          {(
            [
              { key: 'ALL', label: `Sve (${allItems.length})` },
              { key: 'OPEN', label: `Otvorene (${openCount})` },
              { key: 'CLOSED', label: `Zatvorene (${closedCount})` },
            ] as const
          ).map((tab) => (
            <button
              key={tab.key}
              type="button"
              onClick={() => setStatusFilter(tab.key)}
              className={`px-2.5 py-1 rounded-lg text-xs font-medium transition-colors ${
                statusFilter === tab.key
                  ? 'bg-blue-500/20 text-blue-300 border border-blue-400/30'
                  : 'bg-[#131720] text-slate-400 hover:text-white border border-white/[0.08]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      )}

      {loading && !data && (
        <div className="flex justify-center py-12">
          <div className="w-7 h-7 border-2 border-blue-400 border-t-transparent rounded-full animate-spin" />
        </div>
      )}

      {!loading && error && <p className="text-xs text-red-400">{error}</p>}

      {!loading && !error && allItems.length === 0 && (
        <div className="p-8 rounded-xl bg-[#131720] border border-white/[0.08] text-center space-y-1.5">
          <p className="text-sm font-medium text-slate-300">
            Trenutno nema praćenih paper pozicija.
          </p>
          <p className="text-xs text-slate-500">
            Otvorite detalje bilo kog instrumenta i kliknite &ldquo;Zaprati u Trackeru&rdquo; da uštimate strategiju.
          </p>
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        {visibleItems.map((item) => {
          const ticker = (item.ticker || 'UNK').toUpperCase();
          const entryPrice = item.current_price || 0;
          const targetPrice = item.target_price || item.expected_price_7d || 0;
          const targetPrice2 = Number(item.target_price_2 || 0);
          const stopLoss = item.stop_loss || item.bear_case || 0;
          const isClosed = item.status === 'CLOSED';
          const evalPrice =
            isClosed && Number(item.exit_price || 0) > 0 ? Number(item.exit_price) : item.live_price;
          const statusMeta = STATUS_BADGE[item.status] || STATUS_BADGE.ON_TRACK;
          const directedDelta = item.directed_return_pct;
          const isWin = directedDelta >= 0;
          const stanceUpper = String(item.stance || 'LONG').toUpperCase();
          const isShort = stanceUpper === 'SHORT' || stanceUpper === 'BEARISH';
          const strategyName = normalizeStrategyLabel(item.strategy_label);
          const sizeUsd = Number(item.position_size_usd || 0);
          const sizePct = Number(item.position_size_pct || 0);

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
              className={`p-4 rounded-xl bg-[#131720] border space-y-3 ${
                isClosed ? 'border-white/[0.06] opacity-90' : 'border-white/[0.08]'
              }`}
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
                      change_24h: item.actual_change_pct,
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
                    <div className="flex flex-wrap items-center gap-1.5 mt-0.5 text-[11px] text-slate-400">
                      <span className="font-mono">{ticker}</span>
                      <span>·</span>
                      <span className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${statusMeta.cls}`}>
                        {statusMeta.label}
                      </span>
                      <span className="text-slate-500">
                        {isClosed && item.closed_at ? `Zatvoreno ${item.closed_at.slice(0, 10)}` : elapsedLabel}
                      </span>
                    </div>
                  </div>
                </button>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => setEditingItem(item)}
                    title="Uredi strategiju / zatvori poziciju"
                    className="p-1.5 rounded-lg text-slate-400 hover:text-blue-300 hover:bg-white/[0.06] transition-colors"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={deletingKey === `${item.id}::${item.asset_id.toLowerCase()}`}
                    onClick={() => void handleDelete(item.id, item.asset_id)}
                    title="Ukloni iz Trackera"
                    className="p-1.5 rounded-lg text-slate-500 hover:text-red-400 hover:bg-white/[0.05] disabled:opacity-40 transition-colors"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>

              <div className="p-3 rounded-lg bg-[#0d1016] border border-white/[0.06] space-y-2.5 tabular-nums">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-semibold text-slate-400">
                  <span className="inline-flex items-center gap-1.5">
                    <Radar className="w-3.5 h-3.5" />
                    <span className={isShort ? 'text-red-300' : 'text-green-300'}>
                      {isShort ? 'SHORT' : 'LONG'}
                    </span>
                    <span className="px-1.5 py-0.5 rounded bg-white/[0.06] text-[10px] text-slate-300 font-medium">
                      {strategyName}
                    </span>
                  </span>
                  <span className="font-mono text-slate-400">
                    {item.risk_reward ? `R:R 1:${item.risk_reward}` : 'R:R —'}
                    {sizeUsd > 0 || sizePct > 0
                      ? ` · ${sizeUsd > 0 ? `$${Math.round(sizeUsd).toLocaleString('en-US')}` : ''}${sizeUsd > 0 && sizePct > 0 ? ' ' : ''}${sizePct > 0 ? `(${sizePct}%)` : ''}`
                      : ''}
                  </span>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                  <div>
                    <div className="text-[10px] text-slate-500">Ulaz</div>
                    <div className="font-mono font-semibold text-white">{fmtPrice(entryPrice)}</div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-500">{isClosed ? 'Izlaz (Exit)' : 'Live cena'}</div>
                    <div className={`font-mono font-semibold ${isWin ? 'text-green-400' : 'text-red-400'}`}>
                      {fmtPrice(evalPrice)}{' '}
                      <span className="text-[10px]">
                        ({isWin ? '+' : ''}
                        {directedDelta.toFixed(2)}%)
                      </span>
                    </div>
                    {typeof item.pnl_usd === 'number' && (
                      <div className={`text-[10px] font-mono ${isWin ? 'text-green-400/90' : 'text-red-400/90'}`}>
                        P&amp;L {fmtUsdSigned(item.pnl_usd)}
                      </div>
                    )}
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-500">
                      {targetPrice2 > 0 ? 'TP1 / TP2' : 'Target (TP1)'}
                    </div>
                    <div className="font-mono font-semibold text-emerald-400">
                      {fmtPrice(targetPrice)}
                      {targetPrice2 > 0 && (
                        <span className="text-emerald-300/80 text-[11px]"> / {fmtPrice(targetPrice2)}</span>
                      )}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-500">Stop-Loss</div>
                    <div className="font-mono font-semibold text-red-400">{fmtPrice(stopLoss)}</div>
                  </div>
                </div>

                {item.notes && (
                  <div className="pt-2 border-t border-white/[0.06] text-[11px] text-slate-300 leading-relaxed whitespace-pre-line">
                    {item.notes}
                  </div>
                )}
              </div>

              {recent.length > 0 && !isClosed && (
                <div className="flex gap-2 overflow-x-auto pb-1">
                  {recent.map((pt, i) => {
                    const dp = pt.price || 0;
                    const rawDc = entryPrice > 0 ? ((dp - entryPrice) / entryPrice) * 100 : 0;
                    const dc = isShort ? -rawDc : rawDc;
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

      <TradePlanModal
        isOpen={Boolean(editingItem)}
        mode="edit"
        asset={
          editingItem
            ? {
                id: editingItem.asset_id,
                name: editingItem.asset_name,
                ticker: editingItem.ticker,
                asset_type: editingItem.asset_type,
                current_price: editingItem.live_price || editingItem.current_price,
              }
            : { id: '', name: '', ticker: '', asset_type: 'crypto', current_price: 0 }
        }
        existingSnapshot={editingItem}
        onClose={() => setEditingItem(null)}
        onSave={handleSaveEdit}
      />
    </div>
  );
}
