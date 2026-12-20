import { useEffect, useState } from 'react';
import { ArrowDownRight, ArrowUpRight, Eye, Plus, TrendingUp } from 'lucide-react';
import type { AssetType, MarketAsset, TrackedSnapshot } from '../types.ts';
import {
  getLocalTracked,
  getLocalWatchlist,
  saveLocalTrackedList,
} from '../utils/localPersistence.ts';

interface SidebarWatchlistProps {
  selectedAssetType: AssetType;
  selectedAssetId?: string;
  onChangeAssetType: (t: AssetType) => void;
  onSelectAsset: (asset: MarketAsset) => void;
  onOpenTracker: () => void;
  onOpenPicker: () => void;
  trackerRefreshKey: number;
  watchlistRefreshKey: number;
}

const ASSET_CLASSES: Array<{ key: AssetType; label: string }> = [
  { key: 'crypto', label: 'Kripto' },
  { key: 'stock', label: 'Akcije' },
  { key: 'index', label: 'Indeksi' },
  { key: 'commodity', label: 'Robe' },
];

export function SidebarWatchlist({
  selectedAssetType,
  selectedAssetId,
  onChangeAssetType,
  onSelectAsset,
  onOpenTracker,
  onOpenPicker,
  trackerRefreshKey,
  watchlistRefreshKey,
}: SidebarWatchlistProps) {
  const [tracked, setTracked] = useState<TrackedSnapshot[]>([]);
  const [quickAssets, setQuickAssets] = useState<MarketAsset[]>([]);
  const [loadingQuick, setLoadingQuick] = useState(true);

  useEffect(() => {
    let cancelled = false;
    const localSnapshots = getLocalTracked();
    setTracked(localSnapshots);
    fetch('/api/tracker/sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ snapshots: localSnapshots }),
    })
      .then(async (r) => {
        if (!r.ok) return null;
        const isPersistent = r.headers.get('X-Storage-Persistent') !== 'false';
        const data = await r.json();
        return { isPersistent, data };
      })
      .then((res) => {
        if (cancelled || !res || !Array.isArray(res.data)) return;
        const rows = res.data as TrackedSnapshot[];
        if (res.isPersistent) {
          setTracked(rows);
          saveLocalTrackedList(rows);
        } else {
          const currentLocal = getLocalTracked();
          setTracked(currentLocal);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [trackerRefreshKey]);

  useEffect(() => {
    let cancelled = false;
    setLoadingQuick(true);
    const localWatch = getLocalWatchlist();
    const syncPromise = fetch('/api/watchlist/sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items: localWatch }),
    }).catch(() => null);

    syncPromise
      .then(() => fetch(`/api/market/top?limit=8&asset_type=${selectedAssetType}`))
      .then((r) => (r.ok ? r.json() : []))
      .then((data) => {
        if (!cancelled && Array.isArray(data)) setQuickAssets(data);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoadingQuick(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedAssetType, watchlistRefreshKey]);

  return (
    <aside className="hidden lg:flex lg:flex-col w-[264px] shrink-0 border-r border-white/[0.08] bg-[#10141c] h-[calc(100vh-56px)] sticky top-14 overflow-y-auto">
      {/* Swing Tracker Section */}
      <div className="p-3.5 border-b border-white/[0.07] space-y-2.5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-400">
            <Eye className="w-3.5 h-3.5 text-blue-400" />
            <span>Swing Tracker</span>
          </div>
          <button
            type="button"
            onClick={onOpenTracker}
            className="text-[11px] font-medium text-blue-400 hover:text-blue-300 transition-colors"
          >
            Sve ({tracked.length})
          </button>
        </div>

        {tracked.length === 0 ? (
          <div className="p-3 rounded-lg bg-white/[0.02] border border-white/[0.06] space-y-1.5">
            <p className="text-xs text-slate-400 leading-relaxed">
              Zaprati swing postavku sa skenera ili detalja instrumenta da pratiš Target 1 i Stop-Loss u realnom vremenu.
            </p>
            <button
              type="button"
              onClick={onOpenTracker}
              className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-400 hover:text-blue-300"
            >
              <Plus className="w-3 h-3" />
              <span>Otvori Tracker</span>
            </button>
          </div>
        ) : (
          <div className="space-y-1">
            {tracked.slice(0, 6).map((item) => {
              const targetPx = item.target_price || item.expected_price_7d || 0;
              const delta =
                item.current_price > 0 && targetPx > 0
                  ? ((targetPx - item.current_price) / item.current_price) * 100
                  : 0;
              const isPos = delta >= 0;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() =>
                    onSelectAsset({
                      id: item.asset_id,
                      name: item.asset_name,
                      ticker: item.ticker,
                      current_price: item.current_price,
                      change_24h: delta,
                      asset_type: item.asset_type,
                    })
                  }
                  className={`w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-left transition-colors ${
                    selectedAssetId === item.asset_id
                      ? 'bg-blue-500/15 border border-blue-400/30'
                      : 'hover:bg-white/[0.04] border border-transparent'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-slate-100 truncate">{item.ticker}</div>
                    <div className="text-[11px] text-slate-500 truncate">{item.asset_name}</div>
                  </div>
                  <div className="text-right shrink-0 ml-2 tabular-nums">
                    <div className="text-xs font-mono font-medium text-slate-200">
                      ${item.current_price.toLocaleString('en-US', { maximumFractionDigits: 2 })}
                    </div>
                    <div className={`text-[10px] font-semibold ${isPos ? 'text-green-400' : 'text-red-400'}`}>
                      TP1 {isPos ? '+' : ''}
                      {delta.toFixed(1)}%
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Watchlist / Market Quick Switcher */}
      <div className="p-3.5 space-y-3 flex-1">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-400">
            <TrendingUp className="w-3.5 h-3.5 text-emerald-400" />
            <span>Watchlist</span>
          </div>
          <button
            type="button"
            onClick={onOpenPicker}
            className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-400 hover:text-blue-300 transition-colors"
            title="Dodaj instrumente na listu ili istraži tržišta"
          >
            <Plus className="w-3 h-3" />
            <span>Dodaj</span>
          </button>
        </div>

        <div className="grid grid-cols-2 gap-1 bg-[#0d1016] p-1 rounded-lg border border-white/[0.06]">
          {ASSET_CLASSES.map(({ key, label }) => {
            const active = selectedAssetType === key;
            return (
              <button
                key={key}
                type="button"
                onClick={() => onChangeAssetType(key)}
                className={`py-1.5 rounded-md text-[11px] font-semibold transition-colors ${
                  active ? 'bg-white/[0.09] text-white' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {label}
              </button>
            );
          })}
        </div>

        {loadingQuick ? (
          <div className="space-y-1.5 pt-1">
            {Array.from({ length: 5 }).map((_, idx) => (
              <div key={idx} className="h-11 rounded-lg bg-white/[0.03]" />
            ))}
          </div>
        ) : (
          <div className="space-y-1">
            {quickAssets.map((a) => {
              const chg = a.change_24h || 0;
              const isPos = chg >= 0;
              const isSelected = selectedAssetId === a.id;
              return (
                <button
                  key={a.id}
                  type="button"
                  onClick={() => onSelectAsset(a)}
                  className={`w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-left transition-colors ${
                    isSelected
                      ? 'bg-blue-500/15 border border-blue-400/30'
                      : 'hover:bg-white/[0.04] border border-transparent'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-slate-100 truncate">{a.ticker}</div>
                    <div className="text-[11px] text-slate-500 truncate">{a.name}</div>
                  </div>
                  <div className="text-right shrink-0 ml-2 tabular-nums">
                    <div className="text-xs font-mono font-medium text-slate-200">
                      ${a.current_price.toLocaleString('en-US', {
                        minimumFractionDigits: a.current_price > 0 && a.current_price < 1 ? 4 : 2,
                        maximumFractionDigits: a.current_price > 0 && a.current_price < 1 ? 4 : 2,
                      })}
                    </div>
                    <div
                      className={`inline-flex items-center gap-0.5 text-[10px] font-semibold ${
                        isPos ? 'text-green-400' : 'text-red-400'
                      }`}
                    >
                      {isPos ? (
                        <ArrowUpRight className="w-3 h-3" />
                      ) : (
                        <ArrowDownRight className="w-3 h-3" />
                      )}
                      {isPos ? '+' : ''}
                      {chg.toFixed(2)}%
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </aside>
  );
}
