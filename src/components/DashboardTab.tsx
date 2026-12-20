import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  Bitcoin,
  BookOpen,
  Check,
  ExternalLink,
  Flame,
  Globe,
  PieChart,
  Plus,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Target,
  TrendingUp,
  X,
} from 'lucide-react';
import { AppGuideModal } from './AppGuideModal.tsx';
import {
  isEtfAsset,
  type AssetType,
  type GlobalMarketResponse,
  type MacroContextInfo,
  type MarketAsset,
  type ScreenerAsset,
  type TrackedSnapshot,
} from '../types.ts';
import {
  computeScreenerHeaderCards,
  type CryptoGlobalSummary,
  type ScreenerHeaderCard,
  type ScreenerHeaderTone,
} from '../../shared/screenerStats.ts';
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
type EquitySubFilter = 'ALL' | 'EQUITY' | 'ETF';
type SetupStatusFilter = 'ALL' | 'CONFIRMED' | 'CONDITIONAL';
type DataQualityFilter = 'ALL' | 'VERIFIED' | 'STALE';
type ConfirmationStatusFilter = 'ALL' | 'CONFIRMED' | 'BREAKOUT_WAIT' | 'WALL_CAUTION';

const TONE_COLOR_MAP: Record<ScreenerHeaderTone, string> = {
  positive: 'text-emerald-400',
  negative: 'text-red-400',
  neutral: 'text-amber-400',
  info: 'text-blue-400',
};

function renderHeaderCardIcon(cardId: ScreenerHeaderCard['id'], colorClass: string) {
  const cls = `w-4 h-4 shrink-0 ${colorClass}`;
  switch (cardId) {
    case 'regime_200d':
      return <TrendingUp className={cls} />;
    case 'top_mover':
      return <Flame className={cls} />;
    case 'best_rr':
      return <Target className={cls} />;
    case 'crypto_global':
      return <Bitcoin className={cls} />;
    case 'breadth_24h':
    default:
      return <PieChart className={cls} />;
  }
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
  const [cryptoGlobal, setCryptoGlobal] = useState<CryptoGlobalSummary | null>(null);
  const [macroContext, setMacroContext] = useState<MacroContextInfo | null>(null);
  const [macroLoading, setMacroLoading] = useState(true);
  const [assets, setAssets] = useState<MarketAsset[]>([]);
  const [screenerMap, setScreenerMap] = useState<Record<string, ScreenerAsset>>({});
  const [screenerUpdatedAt, setScreenerUpdatedAt] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [screenerLoading, setScreenerLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filterQuery, setFilterQuery] = useState('');
  const [equitySubFilter, setEquitySubFilter] = useState<EquitySubFilter>('ALL');
  const [screenerFilter, setScreenerFilter] = useState<ScreenerFilter>('ALL');
  const [setupStatusFilter, setSetupStatusFilter] = useState<SetupStatusFilter>('ALL');
  const [dataQualityFilter, setDataQualityFilter] = useState<DataQualityFilter>('ALL');
  const [confirmationFilter, setConfirmationFilter] = useState<ConfirmationStatusFilter>('ALL');
  const [screenerSort, setScreenerSort] = useState<ScreenerSort>('DEFAULT');
  const [removingKey, setRemovingKey] = useState<string | null>(null);
  const [trackingId, setTrackingId] = useState<string | null>(null);
  const [appGuideOpen, setAppGuideOpen] = useState(false);
  const [trackedIds, setTrackedIds] = useState<Set<string>>(() => {
    return new Set(getLocalTracked().map((t) => t.asset_id.toLowerCase()));
  });

  useEffect(() => {
    if (selectedAssetType !== 'stock') {
      setEquitySubFilter('ALL');
    }
  }, [selectedAssetType]);

  useEffect(() => {
    let cancelled = false;
    const localSet = new Set(getLocalTracked().map((t) => t.asset_id.toLowerCase()));
    setTrackedIds(localSet);
    fetch('/api/tracker')
      .then(async (r) => {
        if (!r.ok) return null;
        const isPersistent = r.headers.get('X-Storage-Persistent') === 'true';
        if (!isPersistent) return null;
        return r.json();
      })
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

  const loadMacro = useCallback(async (force = false, signalObj?: { cancelled: boolean }) => {
    try {
      const res = await fetch(`/api/market/macro${force ? '?force=1' : ''}`);
      if (signalObj?.cancelled || !res.ok) return;
      const data = (await res.json()) as MacroContextInfo;
      if (!signalObj?.cancelled && data) {
        setMacroContext(data);
      }
    } catch {
      // non-fatal macro strip
    } finally {
      if (!signalObj?.cancelled) setMacroLoading(false);
    }
  }, []);

  useEffect(() => {
    const signalObj = { cancelled: false };
    void loadMacro(false, signalObj);
    return () => {
      signalObj.cancelled = true;
    };
  }, [loadMacro]);

  const fetchLimit = selectedAssetType === 'stock' ? 25 : 10;

  const loadScreener = useCallback(
    async (force = false, signalObj?: { cancelled: boolean }) => {
      setScreenerLoading(true);
      try {
        const res = await fetch(
          `/api/market/screener?limit=${fetchLimit}&asset_type=${selectedAssetType}${force ? '&force=1' : ''}`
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
    [selectedAssetType, fetchLimit]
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
        await fetch('/api/watchlist/sync', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ items: localWatch }),
        }).catch(() => null);
        if (selectedAssetType !== 'crypto') {
          setCryptoGlobal(null);
        }
        const [globalRes, topRes] = await Promise.all([
          selectedAssetType === 'crypto'
            ? fetch('/api/market/global?asset_type=crypto').catch(() => null)
            : Promise.resolve(null),
          fetch(`/api/market/top?limit=${fetchLimit}&asset_type=${selectedAssetType}`),
        ]);
        if (signalObj.cancelled) return;

        if (globalRes && globalRes.ok) {
          const gData = (await globalRes.json()) as GlobalMarketResponse;
          const gCards = gData.cards || [];
          const domCard = gCards.find((c) => c.title === 'BTC Dom');
          const fgCard = gCards.find((c) => c.title === 'Fear & Greed');
          setCryptoGlobal({
            btcDominance: domCard ? domCard.value : null,
            fearGreedValue: fgCard ? fgCard.value : null,
            fearGreedLabel: fgCard ? fgCard.subtitle : null,
          });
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
        if (!signalObj?.cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      signalObj.cancelled = true;
    };
  }, [selectedAssetType, watchlistRefreshKey, fetchLimit, loadScreener]);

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
      sc.trend_regime === 'STABLECOIN' ||
      sc.is_tokenized_rwa ||
      sc.trend_regime === 'TOKENIZED_RWA'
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
      assets.map((a) => {
        const sc = screenerMap[a.id] || null;
        const isEtf =
          selectedAssetType === 'stock' &&
          (a.instrument_kind === 'etf' ||
            sc?.instrument_kind === 'etf' ||
            isEtfAsset(a.ticker, a.name, String(a.asset_type || selectedAssetType)));
        return {
          base: a,
          sc,
          isEtf,
        };
      }),
    [assets, screenerMap, selectedAssetType]
  );

  const equityCounts = useMemo(() => {
    let equities = 0;
    let etfs = 0;
    for (const item of enrichedAssets) {
      if (item.isEtf) etfs += 1;
      else equities += 1;
    }
    return { all: enrichedAssets.length, equities, etfs };
  }, [enrichedAssets]);

  const classScopedAssets = useMemo(() => {
    if (selectedAssetType !== 'stock' || equitySubFilter === 'ALL') {
      return enrichedAssets;
    }
    return enrichedAssets.filter((item) =>
      equitySubFilter === 'ETF' ? item.isEtf : !item.isEtf
    );
  }, [enrichedAssets, selectedAssetType, equitySubFilter]);

  const filteredAndSorted = useMemo(() => {
    const q = filterQuery.trim().toLowerCase();
    const filtered = classScopedAssets.filter(({ base, sc }) => {
      if (q && !base.name.toLowerCase().includes(q) && !base.ticker.toLowerCase().includes(q)) {
        return false;
      }
      if (setupStatusFilter !== 'ALL') {
        if (!sc || (sc.setup_status || 'CONDITIONAL') !== setupStatusFilter) return false;
      }
      if (dataQualityFilter !== 'ALL') {
        if (!sc || (sc.data_quality_status || 'VERIFIED') !== dataQualityFilter) return false;
      }
      if (confirmationFilter !== 'ALL') {
        if (!sc) return false;
        const derivedConf =
          sc.confirmation_status ||
          (sc.entry_caution ? 'WALL_CAUTION' : sc.setup_status === 'CONFIRMED' ? 'CONFIRMED' : 'BREAKOUT_WAIT');
        if (derivedConf !== confirmationFilter) return false;
      }
      if (screenerFilter === 'ALL') return true;
      if (!sc) return false;
      const nonSwing = Boolean(
        sc.is_stablecoin ||
          sc.trend_regime === 'STABLECOIN' ||
          sc.is_tokenized_rwa ||
          sc.trend_regime === 'TOKENIZED_RWA'
      );
      if (screenerFilter === 'ACTIONABLE') {
        const action = sc.trade_action || sc.recommendation;
        return !nonSwing && (action === 'BUY' || action === 'SELL');
      }
      if (screenerFilter === 'IN_ENTRY') {
        return !nonSwing && Boolean(sc.in_entry_zone);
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
        return !nonSwing && sc.risk_reward >= 2.0;
      }
      return true;
    });

    if (screenerSort === 'DEFAULT') return filtered;

    return [...filtered].sort((x, y) => {
      if (screenerSort === 'BEST_RR') {
        const rrX = x.sc && !x.sc.is_stablecoin && !x.sc.is_tokenized_rwa ? x.sc.risk_reward : -1;
        const rrY = y.sc && !y.sc.is_stablecoin && !y.sc.is_tokenized_rwa ? y.sc.risk_reward : -1;
        return rrY - rrX;
      }
      if (screenerSort === 'DIST_ASC') {
        const dX =
          x.sc && !x.sc.is_stablecoin && !x.sc.is_tokenized_rwa
            ? x.sc.in_entry_zone
              ? 0
              : Math.abs(x.sc.dist_to_entry_pct)
            : 9999;
        const dY =
          y.sc && !y.sc.is_stablecoin && !y.sc.is_tokenized_rwa
            ? y.sc.in_entry_zone
              ? 0
              : Math.abs(y.sc.dist_to_entry_pct)
            : 9999;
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
  }, [
    classScopedAssets,
    filterQuery,
    screenerFilter,
    setupStatusFilter,
    dataQualityFilter,
    confirmationFilter,
    screenerSort,
  ]);

  const triageCounts = useMemo(() => {
    let inEntry = 0;
    let rr2 = 0;
    let actionable = 0;
    let earnings = 0;
    for (const { sc } of classScopedAssets) {
      if (!sc) continue;
      const nonSwing = Boolean(
        sc.is_stablecoin ||
          sc.trend_regime === 'STABLECOIN' ||
          sc.is_tokenized_rwa ||
          sc.trend_regime === 'TOKENIZED_RWA'
      );
      if (!nonSwing && sc.in_entry_zone) inEntry += 1;
      if (!nonSwing && sc.risk_reward >= 2.0) rr2 += 1;
      const action = sc.trade_action || sc.recommendation;
      if (!nonSwing && (action === 'BUY' || action === 'SELL')) actionable += 1;
      if (sc.earnings_alert) earnings += 1;
    }
    return { inEntry, rr2, actionable, earnings };
  }, [classScopedAssets]);

  const rr2Count = triageCounts.rr2;

  const assetById = useMemo(() => {
    const map = new Map<string, MarketAsset>();
    for (const a of assets) {
      map.set(a.id, a);
    }
    return map;
  }, [assets]);

  const headerCards = useMemo(() => {
    const scopeLabel =
      selectedAssetType === 'stock'
        ? equitySubFilter === 'ETF'
          ? 'ETF-ova'
          : equitySubFilter === 'EQUITY'
            ? 'akcija'
            : undefined
        : undefined;

    return computeScreenerHeaderCards({
      assetType: selectedAssetType,
      items: classScopedAssets.map(({ base, sc, isEtf }) => ({
        id: base.id,
        ticker: base.ticker,
        name: base.name,
        current_price: base.current_price,
        change_24h: base.change_24h,
        isEtf,
        screener: sc
          ? {
              trend_regime: sc.trend_regime,
              direction: sc.direction,
              risk_reward: sc.risk_reward,
              in_entry_zone: sc.in_entry_zone,
              is_stablecoin: sc.is_stablecoin,
              is_tokenized_rwa: sc.is_tokenized_rwa,
              trade_action: sc.trade_action || sc.recommendation,
              setup_status: sc.setup_status,
              data_quality_status: sc.data_quality_status,
              confirmation_status: sc.confirmation_status,
            }
          : null,
      })),
      screenerLoading,
      scopeLabel,
      cryptoGlobal,
    });
  }, [selectedAssetType, equitySubFilter, classScopedAssets, screenerLoading, cryptoGlobal]);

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

        <div className="flex items-center gap-2 flex-wrap">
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
                className={`px-2.5 py-1.5 rounded-md text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                  selectedAssetType === key
                    ? 'bg-blue-500/20 text-blue-300'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => setAppGuideOpen(true)}
            title="Kako koristiti Market Pulse aplikaciju"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#131720] border border-white/[0.08] hover:border-white/[0.18] hover:text-white text-xs font-medium text-slate-300 whitespace-nowrap shrink-0 transition-colors"
          >
            <BookOpen className="w-3.5 h-3.5 text-blue-400" />
            <span>Vodič</span>
          </button>
        </div>
      </div>

      {/* 4-Column Screener Metric Strip */}
      {loading ? (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="h-24 rounded-xl bg-[#131720] border border-white/[0.06]" />
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {headerCards.map((c) => {
            const colorClass = TONE_COLOR_MAP[c.tone] || 'text-white';
            const targetAsset = c.targetAssetId ? assetById.get(c.targetAssetId) : undefined;
            if (targetAsset) {
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => onSelectAsset(targetAsset)}
                  title={`Otvori detalje za ${targetAsset.ticker}`}
                  className="p-3.5 rounded-xl bg-[#131720] border border-white/[0.08] hover:border-white/[0.18] hover:bg-[#171c28] text-left space-y-1 transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-blue-400"
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <div className="flex items-center gap-1.5 min-w-0">
                      {renderHeaderCardIcon(c.id, colorClass)}
                      <span className="text-[11px] font-medium text-slate-400 truncate">
                        {c.title}
                      </span>
                    </div>
                    <ArrowUpRight className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                  </div>
                  <div className="text-lg font-bold text-white font-mono tabular-nums">
                    {c.value}
                  </div>
                  <div className={`text-[11px] ${colorClass} truncate`}>{c.subtitle}</div>
                </button>
              );
            }
            return (
              <div
                key={c.id}
                className="p-3.5 rounded-xl bg-[#131720] border border-white/[0.08] space-y-1"
              >
                <div className="flex items-center gap-1.5">
                  {renderHeaderCardIcon(c.id, colorClass)}
                  <span className="text-[11px] font-medium text-slate-400 truncate">{c.title}</span>
                </div>
                <div className="text-lg font-bold text-white font-mono tabular-nums">
                  {c.value}
                </div>
                <div className={`text-[11px] ${colorClass} truncate`}>{c.subtitle}</div>
              </div>
            );
          })}
        </div>
      )}

      {/* Compact Makro Traka (US10Y, DXY, VIX & Risk Mood) */}
      {(macroLoading || macroContext) && (
        <div className="rounded-xl bg-[#131720] border border-white/[0.08] px-3.5 py-2.5 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <div className="inline-flex items-center gap-1.5 font-semibold text-slate-300">
              <Globe className="w-3.5 h-3.5 text-blue-400 shrink-0" />
              <span>Makro traka · Obveznice, Dolar &amp; Volatilnost</span>
            </div>
            {macroContext && (
              <span className="text-slate-400 truncate max-w-full sm:max-w-[65%]" title={macroContext.regime}>
                {macroContext.regime}
              </span>
            )}
          </div>

          {macroLoading && !macroContext ? (
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
              {Array.from({ length: 4 }).map((_, idx) => (
                <div key={idx} className="h-11 rounded-lg bg-[#0d1016] border border-white/[0.05]" />
              ))}
            </div>
          ) : (
            macroContext && (
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 tabular-nums">
                <div className="px-2.5 py-2 rounded-lg bg-[#0d1016] border border-white/[0.06] flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-[10px] font-medium text-slate-400 truncate">US 10Y Prinos</div>
                    <div className="text-xs font-mono font-bold text-white">
                      {macroContext.us10y ? `${macroContext.us10y.value.toFixed(2)}%` : '—'}
                    </div>
                  </div>
                  {macroContext.us10y && (
                    <div className="text-right font-mono text-[10px] shrink-0">
                      <div className={macroContext.us10y.change_1d_pct >= 0 ? 'text-amber-400' : 'text-emerald-400'}>
                        1D {macroContext.us10y.change_1d_pct >= 0 ? '+' : ''}
                        {macroContext.us10y.change_1d_pct.toFixed(2)}%
                      </div>
                      <div className="text-slate-500">
                        20D {macroContext.us10y.change_20d_pct >= 0 ? '+' : ''}
                        {macroContext.us10y.change_20d_pct.toFixed(1)}%
                      </div>
                    </div>
                  )}
                </div>

                <div className="px-2.5 py-2 rounded-lg bg-[#0d1016] border border-white/[0.06] flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-[10px] font-medium text-slate-400 truncate">US Dollar (DXY)</div>
                    <div className="text-xs font-mono font-bold text-white">
                      {macroContext.dxy ? macroContext.dxy.value.toFixed(2) : '—'}
                    </div>
                  </div>
                  {macroContext.dxy && (
                    <div className="text-right font-mono text-[10px] shrink-0">
                      <div className={macroContext.dxy.change_1d_pct >= 0 ? 'text-amber-400' : 'text-emerald-400'}>
                        1D {macroContext.dxy.change_1d_pct >= 0 ? '+' : ''}
                        {macroContext.dxy.change_1d_pct.toFixed(2)}%
                      </div>
                      <div className="text-slate-500">
                        20D {macroContext.dxy.change_20d_pct >= 0 ? '+' : ''}
                        {macroContext.dxy.change_20d_pct.toFixed(1)}%
                      </div>
                    </div>
                  )}
                </div>

                <div className="px-2.5 py-2 rounded-lg bg-[#0d1016] border border-white/[0.06] flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-[10px] font-medium text-slate-400 truncate">VIX Strah</div>
                    <div
                      className={`text-xs font-mono font-bold ${
                        macroContext.vix && macroContext.vix.value >= 25
                          ? 'text-red-400'
                          : macroContext.vix && macroContext.vix.value >= 20
                            ? 'text-amber-400'
                            : 'text-emerald-400'
                      }`}
                    >
                      {macroContext.vix ? macroContext.vix.value.toFixed(2) : '—'}
                    </div>
                  </div>
                  {macroContext.vix && (
                    <div className="text-right font-mono text-[10px] shrink-0">
                      <div className={macroContext.vix.change_1d_pct >= 0 ? 'text-red-400' : 'text-emerald-400'}>
                        1D {macroContext.vix.change_1d_pct >= 0 ? '+' : ''}
                        {macroContext.vix.change_1d_pct.toFixed(2)}%
                      </div>
                      <div className="text-slate-500">
                        20D {macroContext.vix.change_20d_pct >= 0 ? '+' : ''}
                        {macroContext.vix.change_20d_pct.toFixed(1)}%
                      </div>
                    </div>
                  )}
                </div>

                <div className="px-2.5 py-2 rounded-lg bg-[#0d1016] border border-white/[0.06] flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-[10px] font-medium text-slate-400 truncate">Makro Risk Mood</div>
                    <div
                      className={`text-xs font-mono font-bold ${
                        macroContext.risk_mood === 'RISK_ON'
                          ? 'text-emerald-400'
                          : macroContext.risk_mood === 'RISK_OFF'
                            ? 'text-red-400'
                            : 'text-amber-300'
                      }`}
                    >
                      {macroContext.risk_mood_label || 'NEUTRAL'}
                    </div>
                  </div>
                  <div className="text-right text-[10px] text-slate-400 leading-tight shrink-0">
                    {macroContext.risk_mood === 'RISK_ON'
                      ? 'Podrška riziku'
                      : macroContext.risk_mood === 'RISK_OFF'
                        ? 'Defanzivan režim'
                        : 'Uravnotežen'}
                  </div>
                </div>
              </div>
            )
          )}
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
                  {filteredAndSorted.length}/{classScopedAssets.length} · R:R≥1:2.0 ({rr2Count})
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
                onClick={() => {
                  void loadScreener(true);
                  void loadMacro(true);
                }}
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
            <div className="flex flex-wrap items-center gap-2">
              {selectedAssetType === 'stock' && (
                <div className="inline-flex items-center bg-[#0d1016] border border-white/[0.08] rounded-lg p-0.5 gap-0.5">
                  {(
                    [
                      { key: 'ALL', label: `Sve (${equityCounts.all})` },
                      { key: 'EQUITY', label: `Akcije (${equityCounts.equities})` },
                      { key: 'ETF', label: `ETF-ovi (${equityCounts.etfs})` },
                    ] as const
                  ).map(({ key, label }) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setEquitySubFilter(key)}
                      className={`px-2.5 py-1 rounded-md text-[11px] font-semibold whitespace-nowrap transition-colors ${
                        equitySubFilter === key
                          ? 'bg-emerald-500/20 text-emerald-300'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              )}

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
            </div>

            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              <select
                value={setupStatusFilter}
                onChange={(e) => setSetupStatusFilter(e.target.value as SetupStatusFilter)}
                aria-label="Filter Setup Status"
                title="Filtriraj po statusu postavke (CONFIRMED / CONDITIONAL)"
                className="bg-[#0d1016] border border-white/[0.08] rounded-lg px-2 py-1 text-[11px] font-medium text-slate-300 focus:outline-none focus:border-blue-400"
              >
                <option value="ALL">Setup: Svi</option>
                <option value="CONFIRMED">Setup: CONFIRMED</option>
                <option value="CONDITIONAL">Setup: CONDITIONAL</option>
              </select>

              <select
                value={dataQualityFilter}
                onChange={(e) => setDataQualityFilter(e.target.value as DataQualityFilter)}
                aria-label="Filter Kvalitet Podataka"
                title="Filtriraj po svežini podataka (VERIFIED / STALE)"
                className="bg-[#0d1016] border border-white/[0.08] rounded-lg px-2 py-1 text-[11px] font-medium text-slate-300 focus:outline-none focus:border-blue-400"
              >
                <option value="ALL">Podaci: Svi</option>
                <option value="VERIFIED">Podaci: VERIFIED</option>
                <option value="STALE">Podaci: STALE</option>
              </select>

              <select
                value={confirmationFilter}
                onChange={(e) => setConfirmationFilter(e.target.value as ConfirmationStatusFilter)}
                aria-label="Filter Status Potvrde"
                title="Filtriraj po potvrdi ulaza i zoni otpora/podrške"
                className="bg-[#0d1016] border border-white/[0.08] rounded-lg px-2 py-1 text-[11px] font-medium text-slate-300 focus:outline-none focus:border-blue-400"
              >
                <option value="ALL">Potvrda: Sva stanja</option>
                <option value="CONFIRMED">Potvrđen setup</option>
                <option value="BREAKOUT_WAIT">Čekanje proboja / ulaza</option>
                <option value="WALL_CAUTION">Oprez zid (&lt;0.5×ATR)</option>
              </select>

              <div className="flex items-center gap-1.5">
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
                <th className="py-2.5 pl-4 pr-2 sm:w-[195px] md:w-[210px] lg:w-[225px]">Instrument</th>
                <th className="py-2.5 px-3 hidden md:table-cell">Režim &amp; Indikatori</th>
                <th
                  className="py-2.5 px-3 sm:px-4 hidden sm:table-cell sm:min-w-[220px] lg:min-w-[260px]"
                  title="Ind. R:R = odnos rizika i nagrade sa trenutne cene; Uslovni R:R = odnos na ivici pullback zone; REDUCE/SELL važe za postojeću poziciju."
                >
                  Signal &amp; R:R
                </th>
                <th className="py-2.5 px-3 text-right hidden xl:table-cell">
                  {selectedAssetType === 'crypto' ? 'Volumen 24h' : 'Obim sesije'}
                </th>
                <th className="py-2.5 px-3 text-right">Cena</th>
                <th className="py-2.5 px-4 text-right">
                  {selectedAssetType === 'crypto' ? 'Promena 24h' : 'Promena'}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.05]">
              {filteredAndSorted.map(({ base: a, sc, isEtf }) => {
                const price = a.current_price || 0;
                const change = a.change_24h || 0;
                const isPositive = change >= 0;
                const hasHttpImage = Boolean(a.icon && a.icon.startsWith('http'));

                const isStable = Boolean(sc?.is_stablecoin || sc?.trend_regime === 'STABLECOIN');
                const isRwa = Boolean(sc?.is_tokenized_rwa || sc?.trend_regime === 'TOKENIZED_RWA');
                const isNonSwing = isStable || isRwa;
                const assetTypeNorm = String(a.asset_type || selectedAssetType).toLowerCase();
                const isIndexRow = sc?.asset_class_key === 'INDEX' || assetTypeNorm === 'index';
                const isCommodityRow =
                  sc?.asset_class_key === 'COMMODITY_FUTURES' || assetTypeNorm === 'commodity';

                const displayAction = isNonSwing
                  ? 'HOLD'
                  : sc?.trade_action || sc?.recommendation || 'WAIT';
                const recClass = isStable
                  ? 'text-cyan-300 bg-cyan-400/10'
                  : isRwa
                    ? 'text-indigo-300 bg-indigo-400/10'
                    : displayAction === 'BUY'
                      ? 'text-green-400 bg-green-400/10'
                      : displayAction === 'SELL' || displayAction === 'REDUCE'
                        ? 'text-red-400 bg-red-400/10'
                        : 'text-amber-300 bg-amber-400/10';

                const regimeClass =
                  sc?.trend_regime === 'STABLECOIN'
                    ? 'text-cyan-300'
                    : sc?.trend_regime === 'TOKENIZED_RWA'
                      ? 'text-indigo-300'
                      : sc?.trend_regime === 'STRONG_UPTREND' || sc?.trend_regime === 'UPTREND'
                        ? 'text-green-400'
                        : sc?.trend_regime === 'STRONG_DOWNTREND' || sc?.trend_regime === 'DOWNTREND'
                          ? 'text-red-400'
                          : sc?.trend_regime === 'TRANSITION'
                            ? 'text-amber-400'
                            : 'text-slate-300';

                const subTypeLabel = isRwa
                  ? 'RWA'
                  : isStable
                    ? 'STABLE'
                    : isEtf
                      ? 'ETF'
                      : isIndexRow
                        ? 'INDEKS'
                        : isCommodityRow
                          ? 'FJUČERS'
                          : (a.asset_type || selectedAssetType).toUpperCase();

                const actionTooltip = isStable
                  ? 'Stablecoin vezan za $1.00 — ne daje se swing BUY/SELL signal'
                  : isRwa
                    ? 'Tokenizovani RWA / kreditni instrument — bez smernih swing BUY/SELL signala'
                    : isIndexRow
                      ? `Teorijski indeksni scenario · Bias: ${sc?.market_outlook || 'NEUTRAL'} · Portfolio akcija: ${sc?.portfolio_action || 'N/A — proxy ETF/fjučers'}`
                      : displayAction === 'REDUCE' || displayAction === 'SELL'
                        ? `${displayAction} važi ako već držiš poziciju (N/A ako nema pozicije) · Bias: ${sc?.market_outlook || 'NEUTRAL'} · Setup: ${sc?.setup_status || 'CONDITIONAL'}`
                        : sc?.market_outlook
                          ? `Bias: ${sc.market_outlook} · Akcija: ${displayAction} · Status: ${sc.setup_status || 'CONDITIONAL'}`
                          : undefined;

                return (
                  <tr
                    key={a.id}
                    onClick={() => onSelectAsset(a)}
                    className="hover:bg-white/[0.04] cursor-pointer transition-colors"
                  >
                    <td className="py-2.5 pl-4 pr-2 sm:max-w-[195px] md:max-w-[210px] lg:max-w-[225px]">
                      <div className="flex items-center gap-2.5 min-w-0">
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
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span
                              className="text-sm font-semibold text-white truncate"
                              title={a.name}
                            >
                              {a.name}
                            </span>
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
                          <div className="text-[11px] font-mono text-slate-400 flex items-center gap-1.5 truncate">
                            <span>
                              {a.ticker || 'UNK'} · {subTypeLabel}
                            </span>
                            {sc && (
                              <span className="sm:hidden text-slate-300">
                                {isStable
                                  ? `· HOLD · Peg ${
                                      sc.stablecoin_metrics
                                        ? `${sc.stablecoin_metrics.peg_deviation_pct >= 0 ? '+' : ''}${sc.stablecoin_metrics.peg_deviation_pct}%`
                                        : '$1.00'
                                    }`
                                  : isRwa
                                    ? '· HOLD · RWA kredit'
                                    : `· ${displayAction} Ind. 1:${sc.risk_reward.toFixed(2)}`}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                    </td>

                    <td className="py-2.5 px-3 hidden md:table-cell">
                      {sc ? (
                        isStable ? (
                          <div className="space-y-0.5 font-mono tabular-nums">
                            <div className="text-xs font-semibold text-cyan-300">
                              STABLECOIN
                            </div>
                            <div className="text-[11px] text-slate-400">
                              Peg{' '}
                              {sc.stablecoin_metrics
                                ? `${sc.stablecoin_metrics.peg_deviation_pct >= 0 ? '+' : ''}${sc.stablecoin_metrics.peg_deviation_pct}%`
                                : '0.00%'}
                              {' · '}Obim {formatCompactMoney(sc.stablecoin_metrics?.volume_24h_usd || a.volume_24h)}
                              {' · '}
                              <span
                                className={
                                  sc.stablecoin_metrics?.peg_status === 'PEGGED'
                                    ? 'text-cyan-300'
                                    : 'text-amber-400'
                                }
                              >
                                {sc.stablecoin_metrics?.peg_status || 'PEGGED'}
                              </span>
                            </div>
                          </div>
                        ) : isRwa ? (
                          <div className="space-y-0.5 font-mono tabular-nums">
                            <div className="text-xs font-semibold text-indigo-300">
                              TOKENIZED_RWA
                            </div>
                            <div className="text-[11px] text-slate-400">
                              Kredit / RWA token · Obim {formatCompactMoney(a.volume_24h)}
                            </div>
                          </div>
                        ) : (
                          <div className="space-y-0.5 font-mono tabular-nums">
                            <div className={`text-xs font-semibold ${regimeClass}`}>
                              {sc.trend_regime}
                            </div>
                            <div className="text-[11px] text-slate-400 flex items-center gap-1 flex-wrap">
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
                              {isCommodityRow && sc.futures_contract && (
                                <span
                                  className="text-slate-500"
                                  title={`${sc.futures_contract.series_label} · ${sc.futures_contract.contract_size.toLocaleString('en-US')} ${sc.futures_contract.contract_unit}`}
                                >
                                  · Front-Month
                                </span>
                              )}
                            </div>
                          </div>
                        )
                      ) : (
                        <span className="text-[11px] font-mono text-slate-500">
                          {screenerLoading ? '...' : '—'}
                        </span>
                      )}
                    </td>

                    <td className="py-2.5 px-3 sm:px-4 hidden sm:table-cell sm:min-w-[220px] lg:min-w-[260px]">
                      {sc ? (
                        isStable ? (
                          <div className="space-y-0.5 font-mono tabular-nums">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span
                                className={`px-1.5 py-0.5 rounded text-[11px] font-bold ${recClass}`}
                                title={actionTooltip}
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
                        ) : isRwa ? (
                          <div className="space-y-0.5 font-mono tabular-nums">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span
                                className={`px-1.5 py-0.5 rounded text-[11px] font-bold ${recClass}`}
                                title={actionTooltip}
                              >
                                HOLD
                              </span>
                              <span className="text-xs font-semibold text-indigo-300">
                                Tokenizovani RWA / kredit
                              </span>
                            </div>
                            <div className="text-[10px] text-slate-400">
                              Bez swing BUY/SELL ciljeva · Praćenje likvidnosti
                            </div>
                          </div>
                        ) : (
                          <div className="space-y-0.5 font-mono tabular-nums">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span
                                className={`px-1.5 py-0.5 rounded text-[11px] font-bold ${recClass}`}
                                title={actionTooltip}
                              >
                                {displayAction}
                              </span>
                              {isIndexRow && (
                                <span
                                  className="text-[10px] font-sans text-slate-400"
                                  title={sc.portfolio_action || 'Indeks nije direktno trgovljiv'}
                                >
                                  Bias {sc.market_outlook || 'NEUTRAL'} · Teor. {sc.direction}
                                </span>
                              )}
                              <span
                                className={`text-xs font-semibold ${
                                  sc.risk_reward >= 2.0 ? 'text-emerald-400' : 'text-slate-300'
                                }`}
                                title={`Indikativni R:R sa trenutne cene 1:${sc.risk_reward.toFixed(2)}${typeof sc.net_risk_reward === 'number' ? ` · Neto 1:${sc.net_risk_reward.toFixed(2)}` : ''}${sc.best_rr > sc.risk_reward + 0.05 ? ` · Uslovni R:R na ivici pullback zone 1:${sc.best_rr.toFixed(2)}` : ''}`}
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
                              {sc.data_quality_status === 'STALE' && (
                                <span
                                  title="Tržišni podaci nisu sa najnovijeg zatvaranja — proveriti svežinu pre odluke"
                                  className="text-[10px] font-sans font-semibold text-amber-400"
                                >
                                  STALE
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
                            <div className="text-[10px] text-slate-400 truncate">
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
                              {isIndexRow && sc.index_proxy_hint && (
                                <span className="text-slate-500"> · Proxy: {sc.index_proxy_hint}</span>
                              )}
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
                      {String(a.asset_type || selectedAssetType).toLowerCase() === 'index' ? '' : '$'}
                      {price.toLocaleString('en-US', {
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
                        {!isNonSwing &&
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
                        {sc && !isNonSwing && (
                          <button
                            type="button"
                            disabled={trackedIds.has(a.id.toLowerCase()) || trackingId === a.id}
                            onClick={(e) => void handleQuickTrack(e, a, sc)}
                            title={
                              trackedIds.has(a.id.toLowerCase())
                                ? 'Već praćeno u Trackeru'
                                : isIndexRow
                                  ? 'Zaprati teorijske indeksne nivoe u Trackeru'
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

      <AppGuideModal isOpen={appGuideOpen} onClose={() => setAppGuideOpen(false)} />
    </div>
  );
}
