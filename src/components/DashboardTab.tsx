import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  Bitcoin,
  Brain,
  Check,
  ExternalLink,
  Flame,
  Gauge,
  LineChart,
  PieChart,
  Plus,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Target,
  TrendingUp,
  X,
} from 'lucide-react';
import type {
  AssetType,
  GlobalMarketResponse,
  MarketAsset,
  ScreenerAsset,
  StatCard,
  TrackedSnapshot,
} from '../types.ts';
import {
  getLocalTracked,
  getLocalWatchlist,
  removeLocalWatchlist,
  upsertLocalTracked,
} from '../utils/localPersistence.ts';
import { buildExternalResearchLinks, buildTradingViewUrl } from '../utils/tradingView.ts';

interface DashboardTabProps {
  selectedAssetType: AssetType;
  watchlistRefreshKey: number;
  trackerRefreshKey: number;
  onChangeAssetType: (type: AssetType) => void;
  onSelectAsset: (asset: MarketAsset) => void;
  onContextUpdate: (firstAsset?: MarketAsset) => void;
  onOpenPicker: () => void;
  onWatchlistChanged: (msg?: string) => void;
  onTrackedChange: () => void;
  onShowToast: (msg: string, isError?: boolean) => void;
}

type ScreenerFilter = 'ALL' | 'ACTIONABLE' | 'IN_ENTRY' | 'UPTREND' | 'DOWNTREND' | 'RR2' | 'EARNINGS';
type ScreenerSort = 'DEFAULT' | 'BEST_RR' | 'DIST_ASC' | 'CHANGE_DESC' | 'RSI_ASC';

const COLOR_MAP: Record<string, string> = {
  BLUE_400: 'text-blue-400',
  PURPLE_400: 'text-purple-400',
  ORANGE_400: 'text-orange-400',
  GREEN_400: 'text-green-400',
  RED_400: 'text-red-400',
  AMBER_400: 'text-amber-400',
  GREY_400: 'text-slate-400',
  WHITE: 'text-white',
};

function renderStatIcon(iconName: string, colorClass: string) {
  const cls = `w-4 h-4 ${colorClass}`;
  switch (iconName) {
    case 'PIE_CHART':
      return <PieChart className={cls} />;
    case 'BAR_CHART':
      return <BarChart3 className={cls} />;
    case 'CURRENCY_BITCOIN':
      return <Bitcoin className={cls} />;
    case 'LOCAL_FIRE_DEPARTMENT':
      return <Flame className={cls} />;
    case 'DONUT_SMALL':
      return <PieChart className={cls} />;
    case 'PSYCHOLOGY':
      return <Brain className={cls} />;
    case 'SHOW_CHART':
      return <TrendingUp className={cls} />;
    case 'SPEED':
      return <Gauge className={cls} />;
    default:
      return <LineChart className={cls} />;
  }
}

function formatStatValue(value: number, formatName: string): string {
  const val = Number.isFinite(value) ? value : 0;
  if (formatName === 'currency_trillion') return `$${(val / 1e12).toFixed(2)}T`;
  if (formatName === 'currency_billion') return `$${(val / 1e9).toFixed(1)}B`;
  if (formatName === 'currency') {
    return `$${val.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  }
  if (formatName === 'percent') return `${val.toFixed(1)}%`;
  if (formatName === 'percent_signed') return `${val >= 0 ? '+' : ''}${val.toFixed(2)}%`;
  if (formatName === 'integer') return `${Math.round(val)}`;
  return String(value);
}

function formatCompactMoney(val?: number): string {
  if (!val || val <= 0) return '—';
  if (val >= 1e12) return `$${(val / 1e12).toFixed(2)}T`;
  if (val >= 1e9) return `$${(val / 1e9).toFixed(2)}B`;
  if (val >= 1e6) return `$${(val / 1e6).toFixed(1)}M`;
  return `$${Math.round(val).toLocaleString('en-US')}`;
}

const SECTION_TITLES: Record<AssetType, string> = {
  crypto: 'Kripto Swing Skener',
  stock: 'Akcije Swing Skener',
  index: 'Indeksi Swing Skener',
  commodity: 'Robe & Fjučersi Skener',
};

export function DashboardTab({
  selectedAssetType,
  watchlistRefreshKey,
  trackerRefreshKey,
  onChangeAssetType,
  onSelectAsset,
  onContextUpdate,
  onOpenPicker,
  onWatchlistChanged,
  onTrackedChange,
  onShowToast,
}: DashboardTabProps) {
  const [cards, setCards] = useState<StatCard[]>([]);
  const [assets, setAssets] = useState<MarketAsset[]>([]);
  const [screenerMap, setScreenerMap] = useState<Record<string, ScreenerAsset>>({});
  const [screenerUpdatedAt, setScreenerUpdatedAt] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [screenerLoading, setScreenerLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filterQuery, setFilterQuery] = useState('');
  const [screenerFilter, setScreenerFilter] = useState<ScreenerFilter>('ALL');
  const [screenerSort, setScreenerSort] = useState<ScreenerSort>('DEFAULT');
  const [removingKey, setRemovingKey] = useState<string | null>(null);
  const [trackingId, setTrackingId] = useState<string | null>(null);
  const [trackedIds, setTrackedIds] = useState<Set<string>>(() => {
    return new Set(getLocalTracked().map((t) => t.asset_id.toLowerCase()));
  });

  useEffect(() => {
    let cancelled = false;
    const localSet = new Set(getLocalTracked().map((t) => t.asset_id.toLowerCase()));
    setTrackedIds(localSet);
    fetch('/api/tracker')
      .then((r) => (r.ok ? r.json() : []))
      .then((rows) => {
        if (cancelled || !Array.isArray(rows)) return;
        const merged = new Set(localSet);
        for (const row of rows as TrackedSnapshot[]) {
          if (row.asset_id) merged.add(String(row.asset_id).toLowerCase());
        }
        setTrackedIds(merged);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [trackerRefreshKey]);

  const loadScreener = useCallback(
    async (force = false, signalObj?: { cancelled: boolean }) => {
      setScreenerLoading(true);
      try {
        const res = await fetch(
          `/api/market/screener?limit=10&asset_type=${selectedAssetType}${force ? '&force=1' : ''}`
        );
        if (signalObj?.cancelled || !res.ok) return;
        const updatedHdr = Number(res.headers.get('X-Screener-Updated-At') || 0);
        const rows = (await res.json()) as ScreenerAsset[];
        if (signalObj?.cancelled || !Array.isArray(rows)) return;
        const nextMap: Record<string, ScreenerAsset> = {};
        for (const r of rows) {
          nextMap[r.id] = r;
        }
        setScreenerMap(nextMap);
        setScreenerUpdatedAt(updatedHdr > 0 ? updatedHdr : Date.now());
      } catch {
        // Non-fatal: base price list remains usable
      } finally {
        if (!signalObj?.cancelled) setScreenerLoading(false);
      }
    },
    [selectedAssetType]
  );

  useEffect(() => {
    const signalObj = { cancelled: false };
    async function load() {
      setLoading(true);
      setScreenerLoading(true);
      setScreenerMap({});
      setError(null);
      try {
        const localWatch = getLocalWatchlist();
        if (localWatch.length > 0) {
          await fetch('/api/watchlist/sync', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ items: localWatch }),
          }).catch(() => null);
        }
        const [globalRes, topRes] = await Promise.all([
          fetch(`/api/market/global?asset_type=${selectedAssetType}`),
          fetch(`/api/market/top?limit=10&asset_type=${selectedAssetType}`),
        ]);
        if (signalObj.cancelled) return;

        if (globalRes.ok) {
          const gData = (await globalRes.json()) as GlobalMarketResponse;
          setCards((gData.cards || []).slice(0, 4));
        }

        if (topRes.ok) {
          const list = (await topRes.json()) as MarketAsset[];
          setAssets(list);
          if (list.length > 0) {
            onContextUpdate(list[0]);
          }
          void loadScreener(false, signalObj);
        } else {
          setError(`Greška pri učitavanju liste (${topRes.status})`);
          setScreenerLoading(false);
        }
      } catch (err) {
        if (!signalObj.cancelled) {
          setError(err instanceof Error ? err.message : 'Mrežna greška');
          setScreenerLoading(false);
        }
      } finally {
        if (!signalObj.cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      signalObj.cancelled = true;
    };
  }, [selectedAssetType, watchlistRefreshKey, loadScreener]);

  async function handleRemoveCustom(
    e: React.MouseEvent,
    asset: MarketAsset
  ) {
    e.stopPropagation();
    const assetType = String(asset.asset_type || selectedAssetType);
    const key = `${assetType}:${asset.id}`;
    setRemovingKey(key);
    removeLocalWatchlist(asset.id, assetType);
    try {
      const res = await fetch(
        `/api/watchlist?asset_id=${encodeURIComponent(asset.id)}&asset_type=${encodeURIComponent(assetType)}`,
        { method: 'DELETE' }
      );
      if (res.ok || res.status === 404) {
        onWatchlistChanged(`${asset.ticker} uklonjen iz liste.`);
      }
    } catch {
      onWatchlistChanged('Greška pri uklanjanju instrumenta.');
    } finally {
      setRemovingKey(null);
    }
  }

  async function handleQuickTrack(e: React.MouseEvent, asset: MarketAsset, sc: ScreenerAsset | null) {
    e.stopPropagation();
    const idLower = asset.id.toLowerCase();
    if (
      trackedIds.has(idLower) ||
      !sc ||
      trackingId === asset.id ||
      sc.is_stablecoin ||
      sc.trend_regime === 'STABLECOIN'
    ) {
      return;
    }
    setTrackingId(asset.id);
    const price = sc.current_price || asset.current_price || 0;
    const isShort = sc.direction === 'SHORT';
    const payload = {
      asset_id: asset.id,
      asset_name: asset.name || asset.ticker,
      ticker: (asset.ticker || 'UNK').toUpperCase(),
      asset_type: String(asset.asset_type || selectedAssetType),
      current_price: price,
      expected_price_7d: sc.target_1,
      bull_case: isShort ? sc.stop_loss : sc.target_2 || sc.target_1,
      bear_case: isShort ? sc.target_2 || sc.target_1 : sc.stop_loss,
      stop_loss: sc.stop_loss,
      target_price: sc.target_1,
      risk_reward: sc.risk_reward,
      stance: sc.direction,
      model_confidence: sc.model_confidence || 65,
    };

    try {
      const res = await fetch('/api/tracker', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (res.ok) {
        const body = (await res.json().catch(() => ({}))) as {
          snapshot_id?: number;
          item?: TrackedSnapshot;
        };
        if (body.item) {
          upsertLocalTracked(body.item);
        } else {
          upsertLocalTracked({
            id: body.snapshot_id || Date.now(),
            ...payload,
            tracked_at: new Date().toISOString().slice(0, 16).replace('T', ' '),
          });
        }
        setTrackedIds((prev) => new Set([...prev, idLower]));
        onTrackedChange();
        onShowToast(`${payload.ticker} dodat u Tracker!`);
      } else {
        const errBody = await res.json().catch(() => ({}));
        onShowToast(errBody.detail || 'Instrument je već u Trackeru.', true);
      }
    } catch {
      onShowToast('Greška pri dodavanju u Tracker.', true);
    } finally {
      setTrackingId(null);
    }
  }

  const enrichedAssets = useMemo(
    () =>
      assets.map((a) => ({
        base: a,
        sc: screenerMap[a.id] || null,
      })),
    [assets, screenerMap]
  );

  const filteredAndSorted = useMemo(() => {
    const q = filterQuery.trim().toLowerCase();
    const filtered = enrichedAssets.filter(({ base, sc }) => {
      if (q && !base.name.toLowerCase().includes(q) && !base.ticker.toLowerCase().includes(q)) {
        return false;
      }
      if (screenerFilter === 'ALL') return true;
      if (!sc) return false;
      if (screenerFilter === 'ACTIONABLE') {
        const action = sc.trade_action || sc.recommendation;
        return action === 'BUY' || action === 'SELL';
      }
      if (screenerFilter === 'IN_ENTRY') {
        return !sc.is_stablecoin && sc.trend_regime !== 'STABLECOIN' && Boolean(sc.in_entry_zone);
      }
      if (screenerFilter === 'EARNINGS') {
        return Boolean(sc.earnings_alert);
      }
      if (screenerFilter === 'UPTREND') {
        return sc.trend_regime === 'UPTREND' || sc.trend_regime === 'STRONG_UPTREND';
      }
      if (screenerFilter === 'DOWNTREND') {
        return sc.trend_regime === 'DOWNTREND' || sc.trend_regime === 'STRONG_DOWNTREND';
      }
      if (screenerFilter === 'RR2') {
        return !sc.is_stablecoin && sc.trend_regime !== 'STABLECOIN' && sc.risk_reward >= 2.0;
      }
      return true;
    });

    if (screenerSort === 'DEFAULT') return filtered;

    return [...filtered].sort((x, y) => {
      if (screenerSort === 'BEST_RR') {
        const rrX = x.sc && !x.sc.is_stablecoin ? x.sc.risk_reward : -1;
        const rrY = y.sc && !y.sc.is_stablecoin ? y.sc.risk_reward : -1;
        return rrY - rrX;
      }
      if (screenerSort === 'DIST_ASC') {
        const dX = x.sc && !x.sc.is_stablecoin ? (x.sc.in_entry_zone ? 0 : Math.abs(x.sc.dist_to_entry_pct)) : 9999;
        const dY = y.sc && !y.sc.is_stablecoin ? (y.sc.in_entry_zone ? 0 : Math.abs(y.sc.dist_to_entry_pct)) : 9999;
        return dX - dY;
      }
      if (screenerSort === 'CHANGE_DESC') {
        return (y.base.change_24h || 0) - (x.base.change_24h || 0);
      }
      if (screenerSort === 'RSI_ASC') {
        const rX = x.sc?.rsi14 ?? 999;
        const rY = y.sc?.rsi14 ?? 999;
        return rX - rY;
      }
      return 0;
    });
  }, [enrichedAssets, filterQuery, screenerFilter, screenerSort]);

  const triageCounts = useMemo(() => {
    const vals = Object.values(screenerMap);
    let inEntry = 0;
    let rr2 = 0;
    let actionable = 0;
    let earnings = 0;
    for (const s of vals) {
      const stable = Boolean(s.is_stablecoin || s.trend_regime === 'STABLECOIN');
      if (!stable && s.in_entry_zone) inEntry += 1;
      if (!stable && s.risk_reward >= 2.0) rr2 += 1;
      const action = s.trade_action || s.recommendation;
      if (action === 'BUY' || action === 'SELL') actionable += 1;
      if (s.earnings_alert) earnings += 1;
    }
    return { inEntry, rr2, actionable, earnings };
  }, [screenerMap]);

  const rr2Count = triageCounts.rr2;

  return (
    <div className="space-y-5 pb-6">
      {/* Section Header & Class Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-white leading-tight">Pregled tržišta</h1>
          <p className="text-xs text-slate-400 mt-0.5">
            Žive cene, 200D kvantitativni skener i swing odnos rizika i prinosa (bez trošenja AI tokena)
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div className="inline-flex items-center bg-[#131720] border border-white/[0.08] rounded-lg p-0.5">
            {(
              [
                { key: 'crypto', label: 'Kripto' },
                { key: 'stock', label: 'Akcije' },
                { key: 'index', label: 'Indeksi' },
                { key: 'commodity', label: 'Robe' },
              ] as const
            ).map(({ key, label }) => (
              <button
                key={key}
                type="button"
                onClick={() => onChangeAssetType(key)}
                className={`px-2.5 py-1.5 rounded-md text-xs font-semibold whitespace-nowrap transition-colors ${
                  selectedAssetType === key
                    ? 'bg-blue-500/20 text-blue-300'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* 4-Column Metric Strip */}
      {loading ? (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="h-24 rounded-xl bg-[#131720] border border-white/[0.06]" />
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {cards.map((c, idx) => {
            const colorClass = COLOR_MAP[c.color] || 'text-white';
            return (
              <div
                key={`${c.title}-${idx}`}
                className="p-3.5 rounded-xl bg-[#131720] border border-white/[0.08] space-y-1"
              >
                <div className="flex items-center gap-1.5">
                  {renderStatIcon(c.icon, colorClass)}
                  <span className="text-[11px] font-medium text-slate-400 truncate">{c.title}</span>
                </div>
                <div className="text-lg font-bold text-white font-mono tabular-nums">
                  {formatStatValue(c.value, c.format)}
                </div>
                <div className={`text-[11px] ${colorClass} truncate`}>{c.subtitle}</div>
              </div>
            );
          })}
        </div>
      )}

      {/* Quick 1-Click Pre-Trade Triage Strip */}
      {!screenerLoading && Object.keys(screenerMap).length > 0 && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 tabular-nums">
          {(
            [
              {
                key: 'IN_ENTRY',
                label: 'U Entry zoni',
                count: triageCounts.inEntry,
                tone: 'text-emerald-300 border-emerald-400/25 bg-emerald-400/5',
              },
              {
                key: 'RR2',
                label: 'R:R ≥ 1:2.0',
                count: triageCounts.rr2,
                tone: 'text-blue-300 border-blue-400/25 bg-blue-400/5',
              },
              {
                key: 'ACTIONABLE',
                label: 'Akcionabilni (BUY/SELL)',
                count: triageCounts.actionable,
                tone: 'text-purple-300 border-purple-400/25 bg-purple-400/5',
              },
              {
                key: 'EARNINGS',
                label: 'Earnings <72h',
                count: triageCounts.earnings,
                tone: 'text-amber-300 border-amber-400/25 bg-amber-400/5',
              },
            ] as const
          ).map(({ key, label, count, tone }) => {
            const active = screenerFilter === key;
            return (
              <button
                key={key}
                type="button"
                onClick={() => setScreenerFilter((prev) => (prev === key ? 'ALL' : key))}
                className={`px-3 py-2 rounded-xl border text-left transition-colors flex items-center justify-between gap-2 ${
                  active
                    ? 'bg-blue-500/20 border-blue-400/50 text-white'
                    : `${tone} hover:bg-white/[0.06]`
                }`}
              >
                <span className="text-[11px] font-semibold truncate">{label}</span>
                <span className="text-sm font-bold font-mono shrink-0">{count}</span>
              </button>
            );
          })}
        </div>
      )}

      {/* High-Density Swing Screener Table */}
      <div className="rounded-xl bg-[#131720] border border-white/[0.08] overflow-hidden">
        <div className="px-4 py-3 border-b border-white/[0.07] space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <h2 className="text-sm font-bold text-white">
                {SECTION_TITLES[selectedAssetType] || 'Swing Skener'}
              </h2>
              {screenerLoading ? (
                <span className="text-[11px] font-mono text-slate-400">
                  Skeniranje 200D nivoa...
                </span>
              ) : (
                <span className="text-[11px] font-mono text-slate-400 tabular-nums">
                  {filteredAndSorted.length}/{assets.length} · R:R≥1:2.0 ({rr2Count})
                  {screenerUpdatedAt
                    ? (() => {
                        const mins = Math.max(0, Math.round((Date.now() - screenerUpdatedAt) / 60_000));
                        return mins < 1 ? ' · osveženo upravo' : ` · pre ${mins}m`;
                      })()
                    : ''}
                </span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
              <div className="relative flex-1 sm:w-48">
                <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={filterQuery}
                  onChange={(e) => setFilterQuery(e.target.value)}
                  placeholder="Filtriraj listu..."
                  className="w-full bg-[#0d1016] border border-white/[0.08] rounded-lg pl-8 pr-3 py-1.5 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-blue-400"
                />
              </div>
              <button
                type="button"
                onClick={() => void loadScreener(true)}
                disabled={screenerLoading}
                title="Osveži kvantitativni skener"
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-[#0d1016] text-slate-300 border border-white/[0.08] hover:text-white hover:border-white/[0.18] transition-colors disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${screenerLoading ? 'animate-spin' : ''}`} />
                <span className="hidden sm:inline">Osveži</span>
              </button>
              <button
                type="button"
                onClick={onOpenPicker}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-blue-500/15 text-blue-300 border border-blue-400/30 hover:bg-blue-500/25 transition-colors whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Dodaj instrument</span>
              </button>
            </div>
          </div>

          {/* Screener Filter & Sort Strip */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
            <div className="inline-flex flex-wrap items-center bg-[#0d1016] border border-white/[0.08] rounded-lg p-0.5 gap-0.5">
              {(
                [
                  { key: 'ALL', label: 'Svi' },
                  { key: 'ACTIONABLE', label: 'BUY / SELL' },
                  { key: 'UPTREND', label: 'UPTREND' },
                  { key: 'DOWNTREND', label: 'DOWNTREND' },
                  { key: 'RR2', label: 'R:R ≥ 1:2.0' },
                ] as const
              ).map(({ key, label }) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setScreenerFilter(key)}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-semibold whitespace-nowrap transition-colors ${
                    screenerFilter === key
                      ? 'bg-blue-500/20 text-blue-300'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1.5 text-xs">
              <SlidersHorizontal className="w-3.5 h-3.5 text-slate-500" />
              <select
                value={screenerSort}
                onChange={(e) => setScreenerSort(e.target.value as ScreenerSort)}
                aria-label="Sortiraj skener"
                className="bg-[#0d1016] border border-white/[0.08] rounded-lg px-2.5 py-1 text-[11px] font-medium text-slate-300 focus:outline-none focus:border-blue-400"
              >
                <option value="DEFAULT">Redosled: Podrazumevano</option>
                <option value="DIST_ASC">Sortiraj: Najbliže zoni ulaza</option>
                <option value="BEST_RR">Sortiraj: Najbolji R:R</option>
                <option value="CHANGE_DESC">Sortiraj: Promena 24h</option>
                <option value="RSI_ASC">Sortiraj: Najniži RSI</option>
              </select>
            </div>
          </div>
        </div>

        {error && <p className="px-4 py-3 text-xs text-red-400">{error}</p>}

        {!loading && !error && filteredAndSorted.length === 0 && (
          <p className="px-4 py-6 text-xs text-slate-400 text-center">
            {screenerLoading
              ? 'Učitavanje kvantitativnih signala skenera...'
              : 'Nema instrumenata za izabrani skener filter. Promenite filter ili dodajte instrument.'}
          </p>
        )}

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-white/[0.06] text-[11px] font-semibold text-slate-500 uppercase tracking-wider">
                <th className="py-2.5 px-4">Instrument</th>
                <th className="py-2.5 px-3 hidden md:table-cell">Režim &amp; RSI</th>
                <th className="py-2.5 px-3 hidden sm:table-cell">Signal &amp; R:R</th>
                <th className="py-2.5 px-3 text-right hidden xl:table-cell">Volumen 24h</th>
                <th className="py-2.5 px-3 text-right">Cena</th>
                <th className="py-2.5 px-4 text-right">Promena 24h</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.05]">
              {filteredAndSorted.map(({ base: a, sc }) => {
                const price = a.current_price || 0;
                const change = a.change_24h || 0;
                const isPositive = change >= 0;
                const hasHttpImage = Boolean(a.icon && a.icon.startsWith('http'));

                const isStable = Boolean(sc?.is_stablecoin || sc?.trend_regime === 'STABLECOIN');
                const displayAction = isStable ? 'HOLD' : sc?.trade_action || sc?.recommendation || 'WAIT';
                const recClass = isStable
                  ? 'text-cyan-300 bg-cyan-400/10'
                  : displayAction === 'BUY'
                    ? 'text-green-400 bg-green-400/10'
                    : displayAction === 'SELL'
                      ? 'text-red-400 bg-red-400/10'
                      : 'text-amber-300 bg-amber-400/10';

                const regimeClass =
                  sc?.trend_regime === 'STABLECOIN'
                    ? 'text-cyan-300'
                    : sc?.trend_regime === 'STRONG_UPTREND' || sc?.trend_regime === 'UPTREND'
                      ? 'text-green-400'
                      : sc?.trend_regime === 'STRONG_DOWNTREND' || sc?.trend_regime === 'DOWNTREND'
                        ? 'text-red-400'
                        : sc?.trend_regime === 'TRANSITION'
                          ? 'text-amber-400'
                          : 'text-slate-300';

                return (
                  <tr
                    key={a.id}
                    onClick={() => onSelectAsset(a)}
                    className="hover:bg-white/[0.04] cursor-pointer transition-colors"
                  >
                    <td className="py-2.5 px-4">
                      <div className="flex items-center gap-3 min-w-0">
                        {hasHttpImage ? (
                          <img
                            src={a.icon}
                            alt={a.name}
                            className="w-7 h-7 rounded-full object-cover shrink-0"
                          />
                        ) : (
                          <div className="w-7 h-7 rounded-full bg-blue-500/15 text-blue-300 font-semibold text-xs flex items-center justify-center shrink-0">
                            {(a.ticker || 'X')[0]}
                          </div>
                        )}
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="text-sm font-semibold text-white truncate">{a.name}</span>
                            {a.is_custom && (
                              <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-blue-500/15 text-blue-300 shrink-0">
                                Dodat
                              </span>
                            )}
                            {sc?.earnings_alert && (
                              <span
                                title="Earnings događaj u blizini (<72h)"
                                className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-amber-400 shrink-0"
                              >
                                <AlertTriangle className="w-3 h-3" />
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] font-mono text-slate-400 flex items-center gap-1.5">
                            <span>
                              {a.ticker || 'UNK'} · {(a.asset_type || selectedAssetType).toUpperCase()}
                            </span>
                            {sc && (
                              <span className="sm:hidden text-slate-300">
                                {isStable
                                  ? `· HOLD · Peg ${
                                      sc.stablecoin_metrics
                                        ? `${sc.stablecoin_metrics.peg_deviation_pct >= 0 ? '+' : ''}${sc.stablecoin_metrics.peg_deviation_pct}%`
                                        : '$1.00'
                                    }`
                                  : `· ${displayAction} Ind. 1:${sc.risk_reward.toFixed(2)}`}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                    </td>

                    <td className="py-2.5 px-3 hidden md:table-cell">
                      {sc ? (
                        <div className="space-y-0.5 font-mono tabular-nums">
                          <div className={`text-xs font-semibold ${regimeClass}`}>
                            {sc.trend_regime}
                          </div>
                          <div className="text-[11px] text-slate-400 flex items-center gap-1">
                            <span
                              className={
                                sc.rsi14 !== null && (sc.rsi14 < 30 || sc.rsi14 > 70)
                                  ? 'text-amber-400 font-semibold'
                                  : ''
                              }
                            >
                              RSI {sc.rsi14 !== null ? sc.rsi14.toFixed(1) : 'N/A'}
                              {sc.rsi14 !== null && sc.rsi14 < 30
                                ? ' (OS)'
                                : sc.rsi14 !== null && sc.rsi14 > 70
                                  ? ' (OB)'
                                  : ''}
                            </span>
                            <span>· ATR {sc.atr_pct.toFixed(1)}%</span>
                            {typeof sc.adx14 === 'number' && (
                              <span>· ADX {sc.adx14.toFixed(0)}</span>
                            )}
                          </div>
                        </div>
                      ) : (
                        <span className="text-[11px] font-mono text-slate-500">
                          {screenerLoading ? '...' : '—'}
                        </span>
                      )}
                    </td>

                    <td className="py-2.5 px-3 hidden sm:table-cell">
                      {sc ? (
                        isStable ? (
                          <div className="space-y-0.5 font-mono tabular-nums">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span
                                className={`px-1.5 py-0.5 rounded text-[11px] font-bold ${recClass}`}
                                title="Stablecoin vezan za $1.00 — ne daje se swing BUY/SELL signal"
                              >
                                HOLD
                              </span>
                              <span
                                className={`text-xs font-semibold ${
                                  sc.stablecoin_metrics?.peg_status === 'PEGGED'
                                    ? 'text-cyan-300'
                                    : 'text-amber-400'
                                }`}
                              >
                                Peg{' '}
                                {sc.stablecoin_metrics
                                  ? `${sc.stablecoin_metrics.peg_deviation_pct >= 0 ? '+' : ''}${sc.stablecoin_metrics.peg_deviation_pct}%`
                                  : '0.00%'}
                              </span>
                            </div>
                            <div className="text-[10px] text-slate-400">
                              Stablecoin · {sc.stablecoin_metrics?.peg_status || 'PEGGED'} · Bez swing signala
                            </div>
                          </div>
                        ) : (
                          <div className="space-y-0.5 font-mono tabular-nums">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span
                                className={`px-1.5 py-0.5 rounded text-[11px] font-bold ${recClass}`}
                                title={
                                  sc.market_outlook
                                    ? `Outlook: ${sc.market_outlook} · Akcija: ${displayAction} · Status: ${sc.setup_status || 'CONDITIONAL'}`
                                    : undefined
                                }
                              >
                                {displayAction}
                              </span>
                              <span
                                className={`text-xs font-semibold ${
                                  sc.risk_reward >= 2.0 ? 'text-emerald-400' : 'text-slate-300'
                                }`}
                                title={`Indikativni Spot R:R sa trenutne cene 1:${sc.risk_reward.toFixed(2)}${typeof sc.net_risk_reward === 'number' ? ` · Neto 1:${sc.net_risk_reward.toFixed(2)}` : ''}${sc.best_rr > sc.risk_reward + 0.05 ? ` · Uslovni R:R na ivici pullback zone 1:${sc.best_rr.toFixed(2)}` : ''}`}
                              >
                                Ind. 1:{sc.risk_reward.toFixed(2)}
                              </span>
                              {sc.best_rr > sc.risk_reward + 0.05 && (
                                <span
                                  className={`text-[11px] ${
                                    sc.best_rr >= 2.0 ? 'text-emerald-400/80' : 'text-slate-400'
                                  }`}
                                  title="Uslovni R:R ako cena uđe u pullback zonu ulaza"
                                >
                                  · Uslovni 1:{sc.best_rr.toFixed(2)}
                                </span>
                              )}
                              {sc.data_quality_status === 'INSUFFICIENT_DATA' && (
                                <span
                                  title="Nedovoljno istorijskih podataka za pouzdan swing signal"
                                  className="text-[10px] font-sans font-semibold text-red-400"
                                >
                                  Nedovoljno podataka
                                </span>
                              )}
                              {sc.entry_caution && (
                                <span
                                  title={
                                    sc.entry_caution_reason ||
                                    'Najbliži strukturni zid je bliže od 0.5×ATR — sačekati povlačenje ili potvrđen proboj'
                                  }
                                  className="text-[10px] font-sans font-semibold text-amber-400"
                                >
                                  Oprez zid
                                </span>
                              )}
                              {sc.rsi_caution && (
                                <span
                                  title={
                                    sc.rsi_caution === 'OVERSOLD_SELL'
                                      ? 'RSI < 30: Visok rizik kratkoročnog tehničkog odbitka uprkos SELL signalu'
                                      : 'RSI > 70: Prekupljeno stanje — visok rizik povlačenja uprkos BUY signalu'
                                  }
                                  className="text-[10px] font-sans font-semibold text-amber-400"
                                >
                                  {sc.rsi_caution === 'OVERSOLD_SELL' ? 'Oversold oprez' : 'Overbought oprez'}
                                </span>
                              )}
                            </div>
                            <div className="text-[10px] text-slate-400">
                              <span className={sc.in_entry_zone ? 'text-blue-300 font-semibold' : ''}>
                                {sc.in_entry_zone
                                  ? 'U zoni ulaza'
                                  : `${sc.dist_to_entry_pct >= 0 ? '+' : ''}${sc.dist_to_entry_pct.toFixed(1)}% do ulaza`}
                              </span>
                              {' · '}
                              <span>
                                T1 {sc.target_pct >= 0 ? '+' : ''}
                                {sc.target_pct.toFixed(1)}%
                              </span>
                            </div>
                          </div>
                        )
                      ) : (
                        <span className="text-[11px] font-mono text-slate-500">
                          {screenerLoading ? '...' : '—'}
                        </span>
                      )}
                    </td>

                    <td className="py-2.5 px-3 text-right text-xs text-slate-300 font-mono tabular-nums hidden xl:table-cell">
                      {formatCompactMoney(a.volume_24h)}
                    </td>

                    <td className="py-2.5 px-3 text-right text-sm font-semibold text-white font-mono tabular-nums">
                      ${price.toLocaleString('en-US', {
                        minimumFractionDigits: price > 0 && price < 1 ? 4 : 2,
                        maximumFractionDigits: price > 0 && price < 1 ? 4 : 2,
                      })}
                    </td>

                    <td className="py-2.5 px-4 text-right tabular-nums">
                      <div className="inline-flex items-center justify-end gap-1.5">
                        <span
                          className={`inline-block px-2 py-0.5 rounded text-xs font-semibold ${
                            isPositive
                              ? 'text-green-400 bg-green-400/10'
                              : 'text-red-400 bg-red-400/10'
                          }`}
                        >
                          {isPositive ? '+' : ''}
                          {change.toFixed(2)}%
                        </span>
                        <a
                          href={buildTradingViewUrl(a.ticker, String(a.asset_type || selectedAssetType), a.id)}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={(e) => e.stopPropagation()}
                          title={`Otvori ${a.ticker} na TradingView-u`}
                          aria-label={`Otvori ${a.ticker} na TradingView-u`}
                          className="p-1 rounded text-slate-400 hover:text-blue-300 hover:bg-blue-500/15 transition-colors"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                        </a>
                        {!isStable &&
                          String(a.asset_type || selectedAssetType).toLowerCase() === 'crypto' &&
                          (() => {
                            const binanceLink = buildExternalResearchLinks(a.ticker, 'crypto', a.id).find(
                              (l) => l.id === 'binance'
                            );
                            if (!binanceLink) return null;
                            return (
                              <a
                                href={binanceLink.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                onClick={(e) => e.stopPropagation()}
                                title={`Otvori ${a.ticker} na Binance Spot`}
                                aria-label={`Otvori ${a.ticker} na Binance Spot`}
                                className="px-1 py-0.5 rounded text-[10px] font-mono font-bold text-amber-400/80 hover:text-amber-300 hover:bg-amber-400/15 transition-colors"
                              >
                                BN
                              </a>
                            );
                          })()}
                        {sc && !isStable && (
                          <button
                            type="button"
                            disabled={trackedIds.has(a.id.toLowerCase()) || trackingId === a.id}
                            onClick={(e) => void handleQuickTrack(e, a, sc)}
                            title={
                              trackedIds.has(a.id.toLowerCase())
                                ? 'Već praćeno u Trackeru'
                                : 'Zaprati swing setup u Trackeru jednim klikom'
                            }
                            aria-label={`Zaprati ${a.ticker} u Trackeru`}
                            className={`p-1 rounded transition-colors ${
                              trackedIds.has(a.id.toLowerCase())
                                ? 'text-emerald-400 bg-emerald-500/10 cursor-default'
                                : 'text-slate-400 hover:text-blue-300 hover:bg-blue-500/15 disabled:opacity-40'
                            }`}
                          >
                            {trackedIds.has(a.id.toLowerCase()) ? (
                              <Check className="w-3.5 h-3.5" />
                            ) : (
                              <Target className="w-3.5 h-3.5" />
                            )}
                          </button>
                        )}
                        {a.is_custom && (
                          <button
                            type="button"
                            disabled={removingKey === `${a.asset_type || selectedAssetType}:${a.id}`}
                            onClick={(e) => void handleRemoveCustom(e, a)}
                            title="Ukloni dodat instrument"
                            aria-label={`Ukloni ${a.ticker}`}
                            className="p-1 rounded text-slate-500 hover:text-red-400 hover:bg-red-500/10 transition-colors disabled:opacity-40"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
