import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Analytics } from '@vercel/analytics/react';
import {
  Activity,
  BarChart2,
  Home,
  MessageSquare,
  Search,
  Sparkles,
  Target,
  X,
} from 'lucide-react';
import { DashboardTab } from './components/DashboardTab.tsx';
import { DetailsView } from './components/DetailsView.tsx';
import { InstrumentPickerModal } from './components/InstrumentPickerModal.tsx';
import { OfflineIndicator } from './components/OfflineIndicator.tsx';
import { PWAInstallButton } from './components/PWAInstallButton.tsx';
import { SidebarWatchlist } from './components/SidebarWatchlist.tsx';
import { TrackerTab } from './components/TrackerTab.tsx';

const ExplorePanel = lazy(() =>
  import('./components/ExplorePanel.tsx').then((m) => ({ default: m.ExplorePanel }))
);
const ReportsTab = lazy(() =>
  import('./components/ReportsTab.tsx').then((m) => ({ default: m.ReportsTab }))
);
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
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [trackerRefreshKey, setTrackerRefreshKey] = useState(0);
  const [watchlistRefreshKey, setWatchlistRefreshKey] = useState(0);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [aiDrawerOpen, setAiDrawerOpen] = useState(false);
  const [promptTrigger, setPromptTrigger] = useState<ExplorePromptTrigger | null>(null);

  // Global Search Bar state
  const [globalQuery, setGlobalQuery] = useState('');
  const [searchResults, setSearchResults] = useState<SearchAssetResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const searchWrapRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, []);

  // Keyboard shortcuts for fast pre-trade triage: '/' focus search, 'A' toggle AI drawer, 'Esc' close/back
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      const target = e.target as HTMLElement | null;
      const isTyping =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      if (e.key === 'Escape') {
        if (searchOpen) {
          setSearchOpen(false);
          searchInputRef.current?.blur();
        } else if (aiDrawerOpen) {
          setAiDrawerOpen(false);
        } else if (activeTab === 'home' && selectedAsset) {
          setSelectedAsset(null);
        }
        return;
      }

      if (isTyping || e.ctrlKey || e.metaKey || e.altKey) return;

      if (e.key === '/') {
        e.preventDefault();
        searchInputRef.current?.focus();
        setSearchOpen(true);
      } else if (e.key === 'a' || e.key === 'A') {
        e.preventDefault();
        if (typeof window !== 'undefined' && window.innerWidth < 1024) {
          setActiveTab((prev) => (prev === 'chat' ? 'home' : 'chat'));
        } else {
          setAiDrawerOpen((v) => !v);
        }
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [searchOpen, aiDrawerOpen, activeTab, selectedAsset]);

  function showToast(msg: string, isError = false) {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToast({ msg, isError });
    toastTimerRef.current = setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, 3200);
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
    if (typeof window !== 'undefined' && window.innerWidth < 1024) {
      setActiveTab('chat');
    } else {
      setAiDrawerOpen(true);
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
      <header className="h-14 border-b border-white/[0.08] bg-[#10141c] sticky top-0 z-40 px-2.5 sm:px-4 flex items-center justify-between gap-2 sm:gap-4">
        {/* Left: Brand Wordmark */}
        <button
          type="button"
          onClick={() => {
            setSelectedAsset(null);
            setActiveTab('home');
          }}
          aria-label="Market Pulse početna"
          className="flex items-center gap-2 text-left shrink-0 whitespace-nowrap min-h-[36px]"
        >
          <div className="w-8 h-8 sm:w-7 sm:h-7 rounded-lg bg-blue-600/20 border border-blue-400/30 flex items-center justify-center text-blue-400">
            <Activity className="w-4 h-4" />
          </div>
          <span className="hidden sm:inline text-sm font-bold tracking-tight text-white">
            Market Pulse
          </span>
        </button>

        {/* Center: Global Asset Search */}
        <div ref={searchWrapRef} className="relative flex-1 min-w-0 max-w-md">
          <form onSubmit={handleSearchSubmit}>
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              ref={searchInputRef}
              type="text"
              value={globalQuery}
              onFocus={() => setSearchOpen(true)}
              onChange={(e) => {
                setGlobalQuery(e.target.value);
                setSearchOpen(true);
              }}
              placeholder="Pretraži ticker (NVDA, BTC, ^GSPC)..."
              className="w-full h-9 sm:h-8 bg-[#161b26] border border-white/[0.09] rounded-lg pl-9 pr-8 text-[16px] sm:text-xs text-white placeholder-slate-500 focus:outline-none focus:border-blue-400"
            />
            {globalQuery && (
              <button
                type="button"
                onClick={() => {
                  setGlobalQuery('');
                  setSearchResults([]);
                }}
                aria-label="Obriši pretragu"
                className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-white"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </form>

          {searchOpen && globalQuery.trim().length >= 2 && (
            <div className="fixed left-2.5 right-2.5 top-[3.75rem] sm:absolute sm:left-0 sm:right-0 sm:top-10 rounded-xl bg-[#151a24] border border-white/[0.12] shadow-2xl overflow-hidden z-50">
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

        {/* Right: Concise Top Nav Controls + PWA Install */}
        <div className="flex items-center gap-1.5 shrink-0">
          <nav className="hidden lg:flex items-center gap-1 shrink-0">
            {(
              [
                { key: 'home', label: 'Tržište' },
                { key: 'tracker', label: 'Tracker' },
                { key: 'reports', label: 'Izveštaji' },
              ] as const
            ).map(({ key, label }) => {
              const active = activeTab === key;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => switchTab(key)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                    active
                      ? 'bg-blue-500/20 text-blue-300'
                      : 'text-slate-300 hover:bg-white/[0.05] hover:text-white'
                  }`}
                >
                  {label}
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => setAiDrawerOpen((v) => !v)}
              className={`ml-1 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 border transition-colors ${
                aiDrawerOpen
                  ? 'bg-blue-500/20 text-blue-300 border-blue-400/35'
                  : 'bg-[#161b26] text-slate-200 border-white/[0.09] hover:bg-white/[0.06]'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5 text-blue-400" />
              <span>Pitaj AI</span>
            </button>
          </nav>
          <PWAInstallButton
            variant="header"
            onInstalled={() => showToast('Market Pulse je instaliran na uređaj!')}
          />
        </div>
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
        <main
          className={`flex-1 min-w-0 px-3 sm:px-4 lg:px-6 lg:pt-5 lg:pb-8 ${
            activeTab === 'chat'
              ? 'pt-2.5 pb-[calc(4.25rem+env(safe-area-inset-bottom))]'
              : 'pt-4 pb-[calc(5.25rem+env(safe-area-inset-bottom))]'
          }`}
        >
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
              <Suspense
                fallback={
                  <div className="p-6 text-xs text-slate-400">Učitavanje AI asistenta...</div>
                }
              >
                <ExplorePanel
                  selectedAsset={selectedAsset}
                  promptTrigger={promptTrigger}
                  isMobileView
                />
              </Suspense>
            )}

            {activeTab === 'reports' && (
              <Suspense
                fallback={
                  <div className="p-6 text-xs text-slate-400">Učitavanje izveštaja...</div>
                }
              >
                <ReportsTab dashboardContext={dashboardContext} />
              </Suspense>
            )}
          </div>
        </main>

        {/* Right Collapsible Contextual AI Drawer on desktop */}
        {aiDrawerOpen && (
          <div className="hidden lg:block shrink-0">
            <Suspense
              fallback={
                <div className="w-[360px] p-4 border-l border-white/[0.08] bg-[#10141c] text-xs text-slate-400">
                  Učitavanje AI panela...
                </div>
              }
            >
              <ExplorePanel
                selectedAsset={selectedAsset}
                promptTrigger={promptTrigger}
                isOpen={aiDrawerOpen}
                onClose={() => setAiDrawerOpen(false)}
              />
            </Suspense>
          </div>
        )}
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
          className={`fixed bottom-[calc(4.5rem+env(safe-area-inset-bottom))] lg:bottom-6 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-lg text-xs font-semibold text-white shadow-lg max-w-[calc(100vw-2rem)] text-center ${
            toast.isError ? 'bg-red-700' : 'bg-emerald-700'
          }`}
        >
          {toast.msg}
        </div>
      )}

      {/* Mobile Install Prompt Banner & Offline Status (hidden on Chat tab so it never covers input) */}
      {activeTab !== 'chat' && !pickerOpen && (
        <PWAInstallButton
          variant="mobile-banner"
          onInstalled={() => showToast('Market Pulse je instaliran na uređaj!')}
        />
      )}
      <OfflineIndicator />

      {/* Mobile Bottom Navigation Bar */}
      <nav className="lg:hidden fixed bottom-0 left-0 right-0 bg-[#10141c] border-t border-white/[0.08] px-2 pt-1.5 pb-[calc(0.375rem+env(safe-area-inset-bottom))] grid grid-cols-4 z-40">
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
      <Analytics />
    </div>
  );
}
