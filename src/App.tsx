import { useEffect, useRef, useState } from 'react';
import {
  Activity,
  BarChart2,
  Home,
  MessageSquare,
  Search,
  Target,
  X,
} from 'lucide-react';
import { DashboardTab } from './components/DashboardTab.tsx';
import { DetailsView } from './components/DetailsView.tsx';
import { ExplorePanel } from './components/ExplorePanel.tsx';
import { InstrumentPickerModal } from './components/InstrumentPickerModal.tsx';
import { ReportsTab } from './components/ReportsTab.tsx';
import { SidebarWatchlist } from './components/SidebarWatchlist.tsx';
import { TrackerTab } from './components/TrackerTab.tsx';
import type {
  AssetType,
  DashboardContext,
  ExplorePromptTrigger,
  MarketAsset,
  SearchAssetResult,
} from './types.ts';

type TabKey = 'home' | 'tracker' | 'chat' | 'reports';

export default function App() {
  const [activeTab, setActiveTab] = useState<TabKey>('home');
  const [selectedAssetType, setSelectedAssetType] = useState<AssetType>('crypto');
  const [selectedAsset, setSelectedAsset] = useState<MarketAsset | null>(null);
  const [dashboardContext, setDashboardContext] = useState<DashboardContext>({
    asset_type: 'crypto',
    instrument_name: '',
    ticker: '',
  });
  const [toast, setToast] = useState<{ msg: string; isError: boolean } | null>(null);
  const [trackerRefreshKey, setTrackerRefreshKey] = useState(0);
  const [watchlistRefreshKey, setWatchlistRefreshKey] = useState(0);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [promptTrigger, setPromptTrigger] = useState<ExplorePromptTrigger | null>(null);

  // Global Search Bar state
  const [globalQuery, setGlobalQuery] = useState('');
  const [searchResults, setSearchResults] = useState<SearchAssetResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const searchWrapRef = useRef<HTMLDivElement>(null);

  function showToast(msg: string, isError = false) {
    setToast({ msg, isError });
    setTimeout(() => setToast(null), 3200);
  }

  function handleWatchlistChanged(msg?: string) {
    setWatchlistRefreshKey((k) => k + 1);
    if (msg) showToast(msg);
  }

  function handleSelectAsset(asset: MarketAsset) {
    setDashboardContext({
      asset_type: (asset.asset_type as AssetType) || selectedAssetType,
      instrument_name: asset.name || '',
      ticker: asset.ticker || '',
    });
    setSelectedAsset(asset);
    setActiveTab('home');
  }

  function handleContextUpdate(firstAsset?: MarketAsset) {
    setDashboardContext({
      asset_type: selectedAssetType,
      instrument_name: firstAsset?.name || '',
      ticker: firstAsset?.ticker || '',
    });
  }

  function switchTab(tab: TabKey) {
    if (tab !== 'home') {
      setSelectedAsset(null);
    }
    setActiveTab(tab);
  }

  function handleAskExplore(prompt: string) {
    setPromptTrigger({ id: Date.now(), prompt });
    if (typeof window !== 'undefined' && window.innerWidth < 1280) {
      setActiveTab('chat');
    }
  }

  // Live global search debounce
  useEffect(() => {
    const q = globalQuery.trim();
    if (q.length < 2) {
      setSearchResults([]);
      setSearching(false);
      return;
    }
    let cancelled = false;
    setSearching(true);
    const t = setTimeout(async () => {
      try {
        const res = await fetch(`/api/asset/search?q=${encodeURIComponent(q)}`);
        if (!cancelled && res.ok) {
          setSearchResults((await res.json()) as SearchAssetResult[]);
        }
      } catch {
        // ignore
      } finally {
        if (!cancelled) setSearching(false);
      }
    }, 260);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [globalQuery]);

  // Close search dropdown on outside click
  useEffect(() => {
    function onDocClick(e: MouseEvent) {
      if (searchWrapRef.current && !searchWrapRef.current.contains(e.target as Node)) {
        setSearchOpen(false);
      }
    }
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  async function openSearchedAsset(item: SearchAssetResult) {
    setSearchOpen(false);
    setGlobalQuery('');
    try {
      const res = await fetch(
        `/api/asset/${encodeURIComponent(item.id)}?asset_type=${encodeURIComponent(item.asset_type)}`
      );
      if (res.ok) {
        const full = (await res.json()) as MarketAsset;
        handleSelectAsset(full);
        return;
      }
    } catch {
      // fallback to basic object
    }
    handleSelectAsset({
      id: item.id,
      name: item.name,
      ticker: item.ticker,
      current_price: 0,
      change_24h: 0,
      asset_type: item.asset_type,
      icon: item.icon,
    });
  }

  async function handleSearchSubmit(e: React.FormEvent) {
    e.preventDefault();
    const q = globalQuery.trim();
    if (!q) return;
    if (searchResults.length > 0) {
      await openSearchedAsset(searchResults[0]);
      return;
    }
    try {
      const res = await fetch(`/api/asset/${encodeURIComponent(q)}?asset_type=stock`);
      if (res.ok) {
        const full = (await res.json()) as MarketAsset;
        setSearchOpen(false);
        setGlobalQuery('');
        handleSelectAsset(full);
      }
    } catch {
      showToast('Instrument nije pronađen.', true);
    }
  }

  return (
    <div className="min-h-screen bg-[#0d1016] text-slate-100 flex flex-col">
      {/* Single-Row Top Bar (Top Bar Contract) */}
      <header className="h-14 border-b border-white/[0.08] bg-[#10141c] sticky top-0 z-40 px-4 flex items-center justify-between gap-4">
        {/* Left: Brand Wordmark */}
        <button
          type="button"
          onClick={() => {
            setSelectedAsset(null);
            setActiveTab('home');
          }}
          className="flex items-center gap-2 text-left shrink-0 whitespace-nowrap"
        >
          <div className="w-7 h-7 rounded-lg bg-blue-600/20 border border-blue-400/30 flex items-center justify-center text-blue-400">
            <Activity className="w-4 h-4" />
          </div>
          <span className="text-sm font-bold tracking-tight text-white">Market Pulse</span>
        </button>

        {/* Center: Global Asset Search */}
        <div ref={searchWrapRef} className="relative flex-1 max-w-md">
          <form onSubmit={handleSearchSubmit}>
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={globalQuery}
              onFocus={() => setSearchOpen(true)}
              onChange={(e) => {
                setGlobalQuery(e.target.value);
                setSearchOpen(true);
              }}
              placeholder="Pretraži ticker ili instrument (NVDA, TSLA, BTC, ^GSPC, GC=F)..."
              className="w-full bg-[#161b26] border border-white/[0.09] rounded-lg pl-9 pr-8 py-1.5 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-blue-400"
            />
            {globalQuery && (
              <button
                type="button"
                onClick={() => {
                  setGlobalQuery('');
                  setSearchResults([]);
                }}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </form>

          {searchOpen && globalQuery.trim().length >= 2 && (
            <div className="absolute left-0 right-0 top-10 rounded-xl bg-[#151a24] border border-white/[0.12] shadow-2xl overflow-hidden z-50">
              {searching ? (
                <div className="px-3.5 py-3 text-xs text-slate-400">Pretraga tržišta...</div>
              ) : searchResults.length === 0 ? (
                <div className="px-3.5 py-3 text-xs text-slate-500">
                  Nema rezultata. Pritisnite Enter za direktno otvaranje tikera.
                </div>
              ) : (
                <div className="divide-y divide-white/[0.05]">
                  {searchResults.map((item) => (
                    <button
                      key={`${item.asset_type}-${item.id}`}
                      type="button"
                      onClick={() => openSearchedAsset(item)}
                      className="w-full px-3.5 py-2.5 flex items-center justify-between text-left hover:bg-white/[0.05] transition-colors"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-white truncate">{item.name}</div>
                        <div className="text-[11px] font-mono text-slate-400">
                          {item.ticker} · {item.asset_type.toUpperCase()}
                        </div>
                      </div>
                      <span className="text-[11px] text-blue-400 shrink-0 ml-2">Otvori</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Right: Concise Top Nav Controls (desktop) */}
        <nav className="hidden lg:flex items-center gap-1 shrink-0">
          {(
            [
              { key: 'home', label: 'Tržište', hideXl: false },
              { key: 'tracker', label: 'Tracker', hideXl: false },
              { key: 'chat', label: 'Istraži', hideXl: true },
              { key: 'reports', label: 'Izveštaji', hideXl: false },
            ] as const
          ).map(({ key, label, hideXl }) => {
            const active = activeTab === key;
            return (
              <button
                key={key}
                type="button"
                onClick={() => switchTab(key)}
                className={`${hideXl ? 'xl:hidden ' : ''}px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                  active
                    ? 'bg-blue-500/20 text-blue-300'
                    : 'text-slate-300 hover:bg-white/[0.05] hover:text-white'
                }`}
              >
                {label}
              </button>
            );
          })}
        </nav>
      </header>

      {/* 3-Column Desktop Workspace */}
      <div className="flex-1 flex min-w-0">
        {/* Left Sidebar: Watchlist & Markets */}
        <SidebarWatchlist
          selectedAssetType={selectedAssetType}
          selectedAssetId={selectedAsset?.id}
          onChangeAssetType={(t) => {
            setSelectedAssetType(t);
            setDashboardContext((prev) => ({ ...prev, asset_type: t }));
            if (activeTab !== 'home') setActiveTab('home');
            setSelectedAsset(null);
          }}
          onSelectAsset={handleSelectAsset}
          onOpenTracker={() => switchTab('tracker')}
          onOpenPicker={() => setPickerOpen(true)}
          trackerRefreshKey={trackerRefreshKey}
          watchlistRefreshKey={watchlistRefreshKey}
        />

        {/* Center Workspace */}
        <main className="flex-1 min-w-0 px-4 lg:px-6 pt-5 pb-20 lg:pb-8">
          <div className="max-w-5xl mx-auto">
            {activeTab === 'home' && selectedAsset && (
              <DetailsView
                key={`${selectedAsset.asset_type || 'asset'}:${selectedAsset.id}`}
                asset={selectedAsset}
                onBack={() => setSelectedAsset(null)}
                onShowToast={showToast}
                onTrackedChange={() => setTrackerRefreshKey((k) => k + 1)}
                onAskExplore={handleAskExplore}
              />
            )}

            {activeTab === 'home' && !selectedAsset && (
              <DashboardTab
                selectedAssetType={selectedAssetType}
                watchlistRefreshKey={watchlistRefreshKey}
                trackerRefreshKey={trackerRefreshKey}
                onChangeAssetType={(t) => {
                  setSelectedAssetType(t);
                  setDashboardContext((prev) => ({ ...prev, asset_type: t }));
                }}
                onSelectAsset={handleSelectAsset}
                onContextUpdate={handleContextUpdate}
                onOpenPicker={() => setPickerOpen(true)}
                onWatchlistChanged={handleWatchlistChanged}
                onTrackedChange={() => setTrackerRefreshKey((k) => k + 1)}
                onShowToast={showToast}
              />
            )}

            {activeTab === 'tracker' && (
              <TrackerTab
                onShowToast={showToast}
                onSelectAsset={handleSelectAsset}
                onTrackedChange={() => setTrackerRefreshKey((k) => k + 1)}
              />
            )}

            {activeTab === 'chat' && (
              <ExplorePanel
                selectedAsset={selectedAsset}
                promptTrigger={promptTrigger}
                isMobileView
              />
            )}

            {activeTab === 'reports' && <ReportsTab dashboardContext={dashboardContext} />}
          </div>
        </main>

        {/* Right Contextual AI Panel ("Istražite") on xl+ desktop */}
        <ExplorePanel selectedAsset={selectedAsset} promptTrigger={promptTrigger} />
      </div>

      {/* Instrument Discovery & Picker Modal */}
      <InstrumentPickerModal
        isOpen={pickerOpen}
        initialAssetType={selectedAssetType}
        onClose={() => setPickerOpen(false)}
        onWatchlistChanged={handleWatchlistChanged}
        onSelectAsset={(asset) => {
          setPickerOpen(false);
          handleSelectAsset(asset);
        }}
      />

      {/* Snackbar Toast */}
      {toast && (
        <div
          className={`fixed bottom-20 lg:bottom-6 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-lg text-xs font-semibold text-white shadow-lg ${
            toast.isError ? 'bg-red-700' : 'bg-emerald-700'
          }`}
        >
          {toast.msg}
        </div>
      )}

      {/* Mobile Bottom Navigation Bar */}
      <nav className="lg:hidden fixed bottom-0 left-0 right-0 bg-[#10141c] border-t border-white/[0.08] px-2 py-1.5 grid grid-cols-4 z-40">
        {(
          [
            { key: 'home', label: 'Tržište', Icon: Home },
            { key: 'tracker', label: 'Tracker', Icon: Target },
            { key: 'chat', label: 'Istraži', Icon: MessageSquare },
            { key: 'reports', label: 'Izveštaji', Icon: BarChart2 },
          ] as const
        ).map(({ key, label, Icon }) => {
          const active = activeTab === key;
          return (
            <button
              key={key}
              type="button"
              onClick={() => switchTab(key)}
              className="flex flex-col items-center justify-center gap-0.5 py-1 text-[11px] transition-colors"
            >
              <Icon className={`w-4 h-4 ${active ? 'text-blue-400' : 'text-slate-400'}`} />
              <span className={active ? 'text-white font-semibold' : 'text-slate-400'}>
                {label}
              </span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}
