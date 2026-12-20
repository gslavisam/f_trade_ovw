import { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  ArrowUpRight,
  Check,
  Flame,
  Layers,
  Plus,
  Search,
  Trash2,
  TrendingUp,
  X,
} from 'lucide-react';
import {
  isEtfAsset,
  type AssetType,
  type DiscoveryMode,
  type MarketAsset,
  type SearchAssetResult,
} from '../types.ts';
import {
  getLocalWatchlist,
  removeLocalWatchlist,
  saveLocalWatchlist,
  upsertLocalWatchlist,
} from '../utils/localPersistence.ts';

interface InstrumentPickerModalProps {
  isOpen: boolean;
  initialAssetType: AssetType;
  onClose: () => void;
  onWatchlistChanged: (msg?: string) => void;
  onSelectAsset: (asset: MarketAsset) => void;
}

interface WatchlistEntry {
  id: number;
  asset_id: string;
  asset_name: string;
  ticker: string;
  asset_type: string;
  icon: string;
}

const ASSET_TABS: Array<{ key: AssetType; label: string }> = [
  { key: 'crypto', label: 'Kripto' },
  { key: 'stock', label: 'Akcije' },
  { key: 'index', label: 'Indeksi' },
  { key: 'commodity', label: 'Robe' },
];

const DISCOVERY_MODES: Array<{
  key: DiscoveryMode;
  label: string;
  Icon: typeof Flame;
  stockOnly?: boolean;
}> = [
  { key: 'trending', label: 'U trendu', Icon: Flame },
  { key: 'most_traded', label: 'Najviše se trguje', Icon: Activity },
  { key: 'movers', label: 'Najveći skokovi', Icon: TrendingUp },
  { key: 'etf', label: 'Sektorski ETF-ovi', Icon: Layers, stockOnly: true },
];

function formatCompactVolume(val?: number): string {
  if (!val || val <= 0) return '—';
  if (val >= 1e12) return `$${(val / 1e12).toFixed(2)}T`;
  if (val >= 1e9) return `$${(val / 1e9).toFixed(2)}B`;
  if (val >= 1e6) return `$${(val / 1e6).toFixed(1)}M`;
  return `${Math.round(val).toLocaleString('en-US')}`;
}

export function InstrumentPickerModal({
  isOpen,
  initialAssetType,
  onClose,
  onWatchlistChanged,
  onSelectAsset,
}: InstrumentPickerModalProps) {
  const [activeType, setActiveType] = useState<AssetType>(initialAssetType);
  const [mode, setMode] = useState<DiscoveryMode>('trending');
  const [query, setQuery] = useState('');
  const [searchAllClasses, setSearchAllClasses] = useState(false);

  const [discoverItems, setDiscoverItems] = useState<MarketAsset[]>([]);
  const [loadingDiscover, setLoadingDiscover] = useState(false);
  const [discoverError, setDiscoverError] = useState<string | null>(null);

  const [searchResults, setSearchResults] = useState<SearchAssetResult[]>([]);
  const [searching, setSearching] = useState(false);

  const [customWatchlist, setCustomWatchlist] = useState<WatchlistEntry[]>([]);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [openingKey, setOpeningKey] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setActiveType(initialAssetType);
      if (initialAssetType !== 'stock') {
        setMode((prev) => (prev === 'etf' ? 'trending' : prev));
      }
      setQuery('');
      setSearchResults([]);
    }
  }, [isOpen, initialAssetType]);

  useEffect(() => {
    if (activeType !== 'stock' && mode === 'etf') {
      setMode('trending');
    }
  }, [activeType, mode]);

  // Close on Escape
  useEffect(() => {
    if (!isOpen) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose();
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  async function refreshCustomWatchlist() {
    try {
      const localWatch = getLocalWatchlist();
      const res = await fetch('/api/watchlist/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items: localWatch }),
      });
      if (res.ok) {
        const isPersistent = res.headers.get('X-Storage-Persistent') !== 'false';
        const list = (await res.json()) as WatchlistEntry[];
        if (Array.isArray(list)) {
          if (isPersistent) {
            setCustomWatchlist(list);
            saveLocalWatchlist(list);
          } else {
            const currentLocalKeys = new Set(
              getLocalWatchlist().map(
                (w) => `${w.asset_id.toLowerCase()}::${w.asset_type.toLowerCase()}`
              )
            );
            setCustomWatchlist(
              list.filter((w) =>
                currentLocalKeys.has(`${w.asset_id.toLowerCase()}::${w.asset_type.toLowerCase()}`)
              )
            );
          }
        }
      }
    } catch {
      // ignore
    }
  }

  useEffect(() => {
    if (isOpen) {
      void refreshCustomWatchlist();
    }
  }, [isOpen]);

  // Fetch discovery feed when modal open & no search query
  useEffect(() => {
    if (!isOpen || query.trim().length >= 2) return;
    let cancelled = false;
    setLoadingDiscover(true);
    setDiscoverError(null);
    fetch(`/api/market/discover?asset_type=${activeType}&mode=${mode}`)
      .then(async (res) => {
        if (!res.ok) throw new Error('Greška pri učitavanju tržišnih trendova.');
        return (await res.json()) as MarketAsset[];
      })
      .then((data) => {
        if (!cancelled) setDiscoverItems(Array.isArray(data) ? data : []);
      })
      .catch((err) => {
        if (!cancelled) {
          setDiscoverError(err instanceof Error ? err.message : 'Greška pri učitavanju.');
          setDiscoverItems([]);
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingDiscover(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, activeType, mode, query]);

  // Live search debounce inside modal
  useEffect(() => {
    if (!isOpen) return;
    const q = query.trim();
    if (q.length < 2) {
      setSearchResults([]);
      setSearching(false);
      return;
    }
    let cancelled = false;
    setSearching(true);
    const t = setTimeout(async () => {
      try {
        const url = searchAllClasses
          ? `/api/asset/search?q=${encodeURIComponent(q)}`
          : `/api/asset/search?q=${encodeURIComponent(q)}&asset_type=${encodeURIComponent(activeType)}`;
        const res = await fetch(url);
        if (!cancelled && res.ok) {
          const data = (await res.json()) as SearchAssetResult[];
          setSearchResults(Array.isArray(data) ? data : []);
        }
      } catch {
        // ignore
      } finally {
        if (!cancelled) setSearching(false);
      }
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [isOpen, query, activeType, searchAllClasses]);

  const customSet = useMemo(() => {
    const s = new Set<string>();
    for (const w of customWatchlist) {
      s.add(`${w.asset_type.toLowerCase()}:${w.asset_id.toLowerCase()}`);
    }
    return s;
  }, [customWatchlist]);

  if (!isOpen) return null;

  const isSearchMode = query.trim().length >= 2;

  async function handleAdd(item: {
    id: string;
    name: string;
    ticker: string;
    asset_type: string;
    icon?: string;
  }) {
    const key = `${item.asset_type.toLowerCase()}:${item.id.toLowerCase()}`;
    setBusyKey(key);
    try {
      const res = await fetch('/api/watchlist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          asset_id: item.id,
          asset_name: item.name,
          ticker: item.ticker,
          asset_type: item.asset_type,
          icon: item.icon || '',
        }),
      });
      if (res.ok) {
        upsertLocalWatchlist({
          asset_id: item.id,
          asset_name: item.name,
          ticker: item.ticker,
          asset_type: item.asset_type,
          icon: item.icon || '',
        });
        await refreshCustomWatchlist();
        onWatchlistChanged(`${item.ticker} je dodat u kategoriju.`);
      } else {
        const err = (await res.json().catch(() => ({}))) as { detail?: string };
        onWatchlistChanged(err.detail || 'Instrument je već na listi.');
      }
    } catch {
      onWatchlistChanged('Greška pri dodavanju instrumenta.');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleRemove(assetId: string, assetType: string, ticker: string) {
    const key = `${assetType.toLowerCase()}:${assetId.toLowerCase()}`;
    setBusyKey(key);
    removeLocalWatchlist(assetId, assetType);
    try {
      const res = await fetch(
        `/api/watchlist?asset_id=${encodeURIComponent(assetId)}&asset_type=${encodeURIComponent(assetType)}`,
        { method: 'DELETE' }
      );
      if (res.ok || res.status === 404) {
        await refreshCustomWatchlist();
        onWatchlistChanged(`${ticker} uklonjen iz liste.`);
      }
    } catch {
      onWatchlistChanged('Greška pri uklanjanju instrumenta.');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleOpen(item: {
    id: string;
    name: string;
    ticker: string;
    asset_type: string;
    icon?: string;
    current_price?: number;
    change_24h?: number;
    market_cap?: number;
    volume_24h?: number;
  }) {
    if (typeof item.current_price === 'number' && item.current_price > 0) {
      onSelectAsset({
        id: item.id,
        name: item.name,
        ticker: item.ticker,
        current_price: item.current_price,
        change_24h: item.change_24h || 0,
        market_cap: item.market_cap,
        volume_24h: item.volume_24h,
        icon: item.icon,
        asset_type: item.asset_type,
      });
      return;
    }
    const key = `${item.asset_type.toLowerCase()}:${item.id.toLowerCase()}`;
    setOpeningKey(key);
    try {
      const res = await fetch(
        `/api/asset/${encodeURIComponent(item.id)}?asset_type=${encodeURIComponent(item.asset_type)}`
      );
      if (res.ok) {
        const full = (await res.json()) as MarketAsset;
        onSelectAsset(full);
        return;
      }
    } catch {
      // fallback below
    } finally {
      setOpeningKey(null);
    }
    onSelectAsset({
      id: item.id,
      name: item.name,
      ticker: item.ticker,
      current_price: 0,
      change_24h: 0,
      icon: item.icon,
      asset_type: item.asset_type,
    });
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-2.5 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-3xl max-h-[90dvh] sm:max-h-[86vh] flex flex-col rounded-2xl bg-[#131720] border border-white/[0.1] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div className="px-4 py-3 sm:px-5 sm:py-4 border-b border-white/[0.08] flex items-start sm:items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-sm sm:text-base font-bold text-white">
              Dodaj instrument & Otkrij tržište
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Pronađite instrumente koji su u trendu, najtrgovaniji ili pretražite bilo koji svetski ticker
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Zatvori"
            className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.06] transition-colors shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Controls: Class Tabs + Search + Discovery Mode */}
        <div className="px-4 py-3 sm:px-5 sm:py-3.5 border-b border-white/[0.07] space-y-2.5 sm:space-y-3 bg-[#10141c]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap sm:inline-flex items-center gap-1 bg-[#0d1016] border border-white/[0.08] rounded-lg p-1 w-full sm:w-auto">
              {ASSET_TABS.map(({ key, label }) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setActiveType(key)}
                  className={`flex-1 sm:flex-initial text-center whitespace-nowrap px-2.5 sm:px-3 py-1.5 rounded-md text-xs font-semibold transition-colors ${
                    activeType === key
                      ? 'bg-blue-500/20 text-blue-300'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {!isSearchMode && (
              <div className="flex flex-wrap sm:inline-flex items-center gap-1 bg-[#0d1016] border border-white/[0.08] rounded-lg p-1 w-full sm:w-auto">
                {DISCOVERY_MODES.filter((m) => !m.stockOnly || activeType === 'stock').map(
                  ({ key, label, Icon }) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setMode(key)}
                      className={`flex-1 sm:flex-initial justify-center inline-flex items-center gap-1.5 whitespace-nowrap px-2.5 py-1.5 rounded-md text-xs font-semibold transition-colors ${
                        mode === key
                          ? 'bg-emerald-500/15 text-emerald-300'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5 shrink-0" />
                      <span>{label}</span>
                    </button>
                  )
                )}
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative w-full sm:flex-1 min-w-0">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Pretraži ticker ili naziv (TSLA, AMD, PEPE, ^N225)..."
                className="w-full bg-[#0d1016] border border-white/[0.09] rounded-lg pl-9 pr-8 py-2 text-[16px] sm:text-xs text-white placeholder-slate-500 focus:outline-none focus:border-blue-400"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  aria-label="Obriši pretragu"
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-white"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {isSearchMode && (
              <button
                type="button"
                onClick={() => setSearchAllClasses((prev) => !prev)}
                className={`px-3 py-2 rounded-lg text-xs font-semibold border whitespace-nowrap transition-colors ${
                  searchAllClasses
                    ? 'bg-blue-500/15 border-blue-400/30 text-blue-300'
                    : 'bg-[#0d1016] border-white/[0.08] text-slate-400 hover:text-slate-200'
                }`}
              >
                {searchAllClasses ? 'Sve klase' : `Samo: ${ASSET_TABS.find((t) => t.key === activeType)?.label}`}
              </button>
            )}
          </div>
        </div>

        {/* Body List */}
        <div className="flex-1 overflow-y-auto divide-y divide-white/[0.05]">
          {isSearchMode ? (
            searching ? (
              <div className="px-5 py-10 text-center text-xs text-slate-400">
                Pretraga globalnih berzi...
              </div>
            ) : searchResults.length === 0 ? (
              <div className="px-5 py-10 text-center text-xs text-slate-500">
                Nema rezultata za &ldquo;{query.trim()}&rdquo;. Probajte drugi ticker ili uključite pretragu kroz sve klase.
              </div>
            ) : (
              searchResults.map((item) => {
                const key = `${item.asset_type.toLowerCase()}:${item.id.toLowerCase()}`;
                const isAdded = customSet.has(key);
                const isBusy = busyKey === key;
                const isOpening = openingKey === key;
                const hasHttp = Boolean(item.icon && item.icon.startsWith('http'));

                return (
                  <div
                    key={key}
                    className="px-3.5 sm:px-5 py-3 flex items-center justify-between gap-2 sm:gap-3 hover:bg-white/[0.03] transition-colors"
                  >
                    <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
                      {hasHttp ? (
                        <img
                          src={item.icon}
                          alt={item.name}
                          className="w-8 h-8 rounded-full object-cover shrink-0"
                        />
                      ) : (
                        <div className="w-8 h-8 rounded-full bg-blue-500/15 text-blue-300 font-semibold text-xs flex items-center justify-center shrink-0">
                          {(item.ticker || 'X')[0]}
                        </div>
                      )}
                      <div className="min-w-0">
                        <div className="text-sm font-semibold text-white truncate">{item.name}</div>
                        <div className="text-[11px] font-mono text-slate-400 truncate">
                          {item.ticker} ·{' '}
                          {item.instrument_kind === 'etf' ||
                          isEtfAsset(item.ticker, item.name, item.asset_type)
                            ? 'ETF'
                            : item.asset_type.toUpperCase()}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
                      {isAdded ? (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleRemove(item.id, item.asset_type, item.ticker)}
                          className="inline-flex items-center gap-1 px-2 sm:px-2.5 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap bg-emerald-500/15 text-emerald-300 border border-emerald-400/25 hover:bg-red-500/15 hover:text-red-300 hover:border-red-400/30 transition-colors"
                          title="Kliknite da uklonite iz liste"
                        >
                          <Check className="w-3.5 h-3.5 shrink-0" />
                          <span>Dodato</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleAdd(item)}
                          className="inline-flex items-center gap-1 px-2 sm:px-2.5 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap bg-blue-500/15 text-blue-300 border border-blue-400/30 hover:bg-blue-500/25 transition-colors disabled:opacity-50"
                        >
                          <Plus className="w-3.5 h-3.5 shrink-0" />
                          <span>{isBusy ? 'Dodajem...' : 'Dodaj'}</span>
                        </button>
                      )}

                      <button
                        type="button"
                        disabled={isOpening}
                        onClick={() => void handleOpen(item)}
                        className="inline-flex items-center gap-1 px-2 sm:px-2.5 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap bg-white/[0.05] text-slate-200 hover:bg-white/[0.1] transition-colors disabled:opacity-50"
                      >
                        <span>{isOpening ? '...' : 'Otvori'}</span>
                        <ArrowUpRight className="w-3.5 h-3.5 shrink-0" />
                      </button>
                    </div>
                  </div>
                );
              })
            )
          ) : loadingDiscover ? (
            <div className="p-5 space-y-2">
              {Array.from({ length: 6 }).map((_, idx) => (
                <div key={idx} className="h-12 rounded-xl bg-white/[0.03]" />
              ))}
            </div>
          ) : discoverError ? (
            <div className="px-5 py-10 text-center text-xs text-red-400">{discoverError}</div>
          ) : discoverItems.length === 0 ? (
            <div className="px-5 py-10 text-center text-xs text-slate-500">
              Trenutno nema dostupnih instrumenata za ovaj filter. Koristite polje za pretragu iznad.
            </div>
          ) : (
            discoverItems.map((item) => {
              const key = `${(item.asset_type || activeType).toLowerCase()}:${item.id.toLowerCase()}`;
              const isAdded = customSet.has(key);
              const isBusy = busyKey === key;
              const hasHttp = Boolean(item.icon && item.icon.startsWith('http'));
              const price = item.current_price || 0;
              const chg = item.change_24h || 0;
              const isPos = chg >= 0;

              return (
                <div
                  key={key}
                  className="px-3.5 sm:px-5 py-3 flex items-center justify-between gap-2 sm:gap-3 hover:bg-white/[0.03] transition-colors"
                >
                  <button
                    type="button"
                    onClick={() => void handleOpen(item)}
                    className="flex items-center gap-2.5 sm:gap-3 min-w-0 flex-1 text-left"
                  >
                    {hasHttp ? (
                      <img
                        src={item.icon}
                        alt={item.name}
                        className="w-8 h-8 rounded-full object-cover shrink-0"
                      />
                    ) : (
                      <div className="w-8 h-8 rounded-full bg-blue-500/15 text-blue-300 font-semibold text-xs flex items-center justify-center shrink-0">
                        {(item.ticker || 'X')[0]}
                      </div>
                    )}
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-white truncate">{item.name}</div>
                      <div className="text-[11px] font-mono text-slate-400 truncate">
                        {item.ticker}
                        {(item.instrument_kind === 'etf' ||
                          isEtfAsset(item.ticker, item.name, String(item.asset_type || activeType))) &&
                          ' · ETF'}
                        {item.volume_24h && item.volume_24h > 0
                          ? ` · Vol ${formatCompactVolume(item.volume_24h)}`
                          : ''}
                      </div>
                    </div>
                  </button>

                  <div className="flex items-center gap-1.5 sm:gap-3 shrink-0">
                    {price > 0 && (
                      <div className="text-right tabular-nums hidden sm:block">
                        <div className="text-xs font-mono font-semibold text-white">
                          $
                          {price.toLocaleString('en-US', {
                            minimumFractionDigits: price > 0 && price < 1 ? 4 : 2,
                            maximumFractionDigits: price > 0 && price < 1 ? 4 : 2,
                          })}
                        </div>
                        <div
                          className={`text-[11px] font-semibold ${
                            isPos ? 'text-green-400' : 'text-red-400'
                          }`}
                        >
                          {isPos ? '+' : ''}
                          {chg.toFixed(2)}%
                        </div>
                      </div>
                    )}

                    {isAdded ? (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() =>
                          void handleRemove(
                            item.id,
                            String(item.asset_type || activeType),
                            item.ticker
                          )
                        }
                        className="inline-flex items-center gap-1 px-2 sm:px-2.5 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap bg-emerald-500/15 text-emerald-300 border border-emerald-400/25 hover:bg-red-500/15 hover:text-red-300 hover:border-red-400/30 transition-colors"
                        title="Kliknite da uklonite iz kategorije"
                      >
                        {isBusy ? (
                          <Trash2 className="w-3.5 h-3.5 shrink-0" />
                        ) : (
                          <Check className="w-3.5 h-3.5 shrink-0" />
                        )}
                        <span>Dodato</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() =>
                          void handleAdd({
                            id: item.id,
                            name: item.name,
                            ticker: item.ticker,
                            asset_type: String(item.asset_type || activeType),
                            icon: item.icon,
                          })
                        }
                        className="inline-flex items-center gap-1 px-2 sm:px-2.5 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap bg-blue-500/15 text-blue-300 border border-blue-400/30 hover:bg-blue-500/25 transition-colors disabled:opacity-50"
                      >
                        <Plus className="w-3.5 h-3.5 shrink-0" />
                        <span>{isBusy ? '...' : 'Dodaj'}</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => void handleOpen(item)}
                      className="inline-flex items-center gap-1 px-2 sm:px-2.5 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap bg-white/[0.05] text-slate-200 hover:bg-white/[0.1] transition-colors"
                    >
                      <span>Otvori</span>
                      <ArrowUpRight className="w-3.5 h-3.5 shrink-0" />
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Footer */}
        <div className="px-4 sm:px-5 py-2.5 border-t border-white/[0.07] bg-[#10141c] flex items-center justify-between gap-3 text-[11px] text-slate-400">
          <span className="min-w-0">
            Dodati instrumenti ostaju trajno sačuvani u vašoj kategoriji ({customWatchlist.length} dodatih).
          </span>
          <button
            type="button"
            onClick={onClose}
            className="font-semibold text-slate-300 hover:text-white transition-colors shrink-0 py-1 px-2"
          >
            Zatvori
          </button>
        </div>
      </div>
    </div>
  );
}
