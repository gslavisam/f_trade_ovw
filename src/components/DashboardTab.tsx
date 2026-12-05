import { useEffect, useState } from 'react';
import {
  BarChart3,
  Bitcoin,
  Brain,
  Flame,
  Gauge,
  LineChart,
  PieChart,
  Plus,
  Search,
  TrendingUp,
  X,
} from 'lucide-react';
import type { AssetType, GlobalMarketResponse, MarketAsset, StatCard } from '../types.ts';
import { getLocalWatchlist, removeLocalWatchlist } from '../utils/localPersistence.ts';

interface DashboardTabProps {
  selectedAssetType: AssetType;
  watchlistRefreshKey: number;
  onChangeAssetType: (type: AssetType) => void;
  onSelectAsset: (asset: MarketAsset) => void;
  onContextUpdate: (firstAsset?: MarketAsset) => void;
  onOpenPicker: () => void;
  onWatchlistChanged: (msg?: string) => void;
}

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
  crypto: 'Vodeće kriptovalute',
  stock: 'Vodeće akcije',
  index: 'Berzanski indeksi',
  commodity: 'Robe i fjučersi',
};

export function DashboardTab({
  selectedAssetType,
  watchlistRefreshKey,
  onChangeAssetType,
  onSelectAsset,
  onContextUpdate,
  onOpenPicker,
  onWatchlistChanged,
}: DashboardTabProps) {
  const [cards, setCards] = useState<StatCard[]>([]);
  const [assets, setAssets] = useState<MarketAsset[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filterQuery, setFilterQuery] = useState('');
  const [removingKey, setRemovingKey] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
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
        if (cancelled) return;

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
        } else {
          setError(`Greška pri učitavanju liste (${topRes.status})`);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Mrežna greška');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [selectedAssetType, watchlistRefreshKey]);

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

  const filteredAssets = filterQuery.trim()
    ? assets.filter(
        (a) =>
          a.name.toLowerCase().includes(filterQuery.toLowerCase()) ||
          a.ticker.toLowerCase().includes(filterQuery.toLowerCase())
      )
    : assets;

  return (
    <div className="space-y-5 pb-6">
      {/* Section Header & Class Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-white leading-tight">Pregled tržišta</h1>
          <p className="text-xs text-slate-400 mt-0.5">
            Žive cene, tržišni sentiment i kvantitativni indikatori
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

      {/* High-Density Market Table */}
      <div className="rounded-xl bg-[#131720] border border-white/[0.08] overflow-hidden">
        <div className="px-4 py-3 border-b border-white/[0.07] flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-bold text-white">
            {SECTION_TITLES[selectedAssetType] || 'Instrumenti'}
          </h2>
          <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
            <div className="relative flex-1 sm:w-52">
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
              onClick={onOpenPicker}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-blue-500/15 text-blue-300 border border-blue-400/30 hover:bg-blue-500/25 transition-colors whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Dodaj instrument</span>
            </button>
          </div>
        </div>

        {error && <p className="px-4 py-3 text-xs text-red-400">{error}</p>}

        {!loading && !error && filteredAssets.length === 0 && (
          <p className="px-4 py-6 text-xs text-slate-400 text-center">
            Nema instrumenata za zadati filter. Koristite globalnu pretragu iznad za bilo koji ticker.
          </p>
        )}

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-white/[0.06] text-[11px] font-semibold text-slate-500 uppercase tracking-wider">
                <th className="py-2.5 px-4">Instrument</th>
                <th className="py-2.5 px-3 text-right hidden md:table-cell">Volumen 24h</th>
                <th className="py-2.5 px-3 text-right hidden xl:table-cell">Trž. kap.</th>
                <th className="py-2.5 px-3 text-right">Cena</th>
                <th className="py-2.5 px-4 text-right">Promena 24h</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.05]">
              {filteredAssets.map((a) => {
                const price = a.current_price || 0;
                const change = a.change_24h || 0;
                const isPositive = change >= 0;
                const hasHttpImage = Boolean(a.icon && a.icon.startsWith('http'));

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
                          </div>
                          <div className="text-[11px] font-mono text-slate-400">
                            {a.ticker || 'UNK'} · {(a.asset_type || selectedAssetType).toUpperCase()}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className="py-2.5 px-3 text-right text-xs text-slate-300 font-mono tabular-nums hidden md:table-cell">
                      {formatCompactMoney(a.volume_24h)}
                    </td>
                    <td className="py-2.5 px-3 text-right text-xs text-slate-300 font-mono tabular-nums hidden xl:table-cell">
                      {formatCompactMoney(a.market_cap)}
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
