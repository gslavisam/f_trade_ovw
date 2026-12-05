import { useEffect, useState } from 'react';
import { ExternalLink, Radar, Target, Trash2 } from 'lucide-react';
import type { MarketAsset, PricePoint, TrackedSnapshot } from '../types.ts';

interface TrackerTabProps {
  onShowToast: (msg: string, isError?: boolean) => void;
  onSelectAsset: (asset: MarketAsset) => void;
  onTrackedChange: () => void;
}

export function TrackerTab({ onShowToast, onSelectAsset, onTrackedChange }: TrackerTabProps) {
  const [items, setItems] = useState<TrackedSnapshot[]>([]);
  const [histories, setHistories] = useState<Record<number, PricePoint[]>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  async function loadTracker() {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/tracker');
      if (!res.ok) {
        setError('Greška pri učitavanju praćenih instrumenata.');
        return;
      }
      const list = (await res.json()) as TrackedSnapshot[];
      setItems(list);

      const histEntries = await Promise.all(
        list.map(async (it) => {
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
      setHistories(Object.fromEntries(histEntries));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Dogodila se greška');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadTracker();
  }, []);

  async function handleDelete(id: number) {
    try {
      const res = await fetch(`/api/tracker/${id}`, { method: 'DELETE' });
      if (res.ok) {
        onShowToast('Uklonjeno iz Trackera.');
        onTrackedChange();
        await loadTracker();
      }
    } catch {
      onShowToast('Greška pri brisanju.', true);
    }
  }

  return (
    <div className="space-y-4 pb-6">
      {/* Header */}
      <div className="flex items-center justify-between gap-2">
        <div>
          <div className="flex items-center gap-2">
            <Target className="w-5 h-5 text-blue-400" />
            <h1 className="text-xl font-bold text-white">Forecast Tracker</h1>
          </div>
          <p className="text-xs text-slate-400 mt-0.5">
            Poređenje sačuvanih 7D AI prognoza sa realnim kretanjem cena
          </p>
        </div>
        <span className="text-xs font-semibold text-blue-300 tabular-nums">
          Praćeno: {items.length}
        </span>
      </div>

      {loading && (
        <div className="flex justify-center py-12">
          <div className="w-7 h-7 border-2 border-blue-400 border-t-transparent rounded-full animate-spin" />
        </div>
      )}

      {!loading && error && <p className="text-xs text-red-400">{error}</p>}

      {!loading && !error && items.length === 0 && (
        <div className="p-8 rounded-xl bg-[#131720] border border-white/[0.08] text-center space-y-1.5">
          <p className="text-sm font-medium text-slate-300">
            Trenutno nema praćenih instrumenata.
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
          const targetPrice = item.expected_price_7d || 0;
          const bullVal = item.bull_case || 0;
          const bearVal = item.bear_case || 0;
          const confidence = item.model_confidence || 0;
          const expDelta = entryPrice > 0 ? ((targetPrice - entryPrice) / entryPrice) * 100 : 0;
          const deltaColor = expDelta >= 0 ? 'text-green-400' : 'text-red-400';

          let daysRemaining = 7;
          if (item.tracked_at) {
            const parsed = new Date(item.tracked_at.replace(' ', 'T') + 'Z');
            if (!Number.isNaN(parsed.getTime())) {
              const elapsedDays = Math.floor((Date.now() - parsed.getTime()) / (1000 * 60 * 60 * 24));
              daysRemaining = Math.max(0, 7 - elapsedDays);
            }
          }
          const daysColor =
            daysRemaining > 2
              ? 'text-green-400 bg-green-400/10'
              : daysRemaining > 0
                ? 'text-amber-400 bg-amber-400/10'
                : 'text-red-400 bg-red-400/10';
          const daysLabel = daysRemaining > 0 ? `${daysRemaining}d preostalo` : 'Isteklo';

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
                      current_price: entryPrice,
                      change_24h: expDelta,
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
                      <span className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${daysColor}`}>
                        {daysLabel}
                      </span>
                    </div>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => handleDelete(item.id)}
                  title="Ukloni iz Trackera"
                  className="p-1.5 rounded-lg text-slate-500 hover:text-red-400 hover:bg-white/[0.05] transition-colors shrink-0"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>

              <div className="p-3 rounded-lg bg-[#0d1016] border border-white/[0.06] space-y-2 tabular-nums">
                <div className="flex items-center justify-between text-[11px] font-semibold text-slate-400">
                  <span className="inline-flex items-center gap-1">
                    <Radar className="w-3.5 h-3.5" />
                    <span>7D PROGNOZA</span>
                  </span>
                  <span>Pouzdanost {confidence}%</span>
                </div>

                <div className="grid grid-cols-3 gap-2 pt-1 text-xs">
                  <div>
                    <div className="text-[11px] text-slate-500">Ulazna cena</div>
                    <div className="font-mono font-semibold text-white">
                      ${entryPrice.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500">Cilj (7D)</div>
                    <div className="font-mono font-semibold text-blue-400">
                      ${targetPrice.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="text-[11px] text-slate-500">Očekivano Δ</div>
                    <div className={`font-mono font-semibold ${deltaColor}`}>
                      {expDelta >= 0 ? '+' : ''}
                      {expDelta.toFixed(2)}%
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2 pt-1">
                  <div className="p-2 rounded bg-green-400/5 border border-green-400/20 text-center">
                    <div className="text-[10px] text-green-400">BULL</div>
                    <div className="text-xs font-mono font-bold text-white">
                      ${bullVal.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </div>
                  </div>
                  <div className="p-2 rounded bg-red-400/5 border border-red-400/20 text-center">
                    <div className="text-[10px] text-red-400">BEAR</div>
                    <div className="text-xs font-mono font-bold text-white">
                      ${bearVal.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </div>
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
