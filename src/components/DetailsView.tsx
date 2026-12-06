import { useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  Calculator,
  ChevronRight,
  Coins,
  Crosshair,
  ExternalLink,
  Globe,
  Lightbulb,
  Newspaper,
  Plus,
  RefreshCw,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import { PriceChart } from './PriceChart.tsx';
import type {
  AIAnalysisResult,
  AssetTelemetry,
  MarketAsset,
  PricePoint,
  TrackedSnapshot,
} from '../types.ts';
import {
  getCachedAssetDetails,
  getCachedChartHistory,
  saveCachedAssetDetails,
  saveCachedChartHistory,
  upsertLocalTracked,
} from '../utils/localPersistence.ts';

interface DetailsViewProps {
  asset: MarketAsset;
  onBack: () => void;
  onShowToast: (msg: string, isError?: boolean) => void;
  onTrackedChange: () => void;
  onAskExplore: (prompt: string) => void;
}

type DetailTab = 'overview' | 'indicators' | 'news';

const ASSET_TYPE_LABELS: Record<string, string> = {
  crypto: 'CRYPTO',
  stock: 'STOCK',
  index: 'INDEX',
  commodity: 'FUTURES',
};

function fmtPrice(v: number): string {
  return `$${v.toLocaleString('en-US', {
    minimumFractionDigits: v > 0 && v < 1 ? 4 : 2,
    maximumFractionDigits: v > 0 && v < 1 ? 4 : 2,
  })}`;
}

function fmtCompactUsd(v: number): string {
  if (v >= 1e9) return `$${(v / 1e9).toFixed(2)}B`;
  if (v >= 1e6) return `$${(v / 1e6).toFixed(2)}M`;
  if (v >= 1e3) return `$${(v / 1e3).toFixed(1)}K`;
  return `$${v.toFixed(0)}`;
}

export function DetailsView({
  asset,
  onBack,
  onShowToast,
  onTrackedChange,
  onAskExplore,
}: DetailsViewProps) {
  const [chartDays, setChartDays] = useState<7 | 30 | 90 | 180 | 365>(30);
  const [history, setHistory] = useState<PricePoint[]>([]);
  const [historyLoading, setHistoryLoading] = useState(true);

  const [loading, setLoading] = useState(true);
  const [analysis, setAnalysis] = useState<AIAnalysisResult | null>(null);
  const [telemetry, setTelemetry] = useState<AssetTelemetry | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tracking, setTracking] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [activeSubTab, setActiveSubTab] = useState<DetailTab>('overview');

  // Position size calculator state
  const [capitalInput, setCapitalInput] = useState<string>('10000');
  const [riskPct, setRiskPct] = useState<number>(1);

  const ticker = (asset.ticker || 'UNK').toUpperCase();
  const assetId = asset.id || asset.name.toLowerCase();
  const assetType = asset.asset_type || 'crypto';
  const [livePrice, setLivePrice] = useState<number>(asset.current_price || 0);
  const [liveChange, setLiveChange] = useState<number>(asset.change_24h || 0);

  useEffect(() => {
    const cached = getCachedAssetDetails(assetId, assetType);
    if (cached && cached.livePrice > 0) {
      setLivePrice(cached.livePrice);
      setLiveChange(cached.liveChange);
    } else {
      setLivePrice(asset.current_price || 0);
      setLiveChange(asset.change_24h || 0);
    }
  }, [assetId, assetType, asset.current_price, asset.change_24h]);

  const currentPrice = livePrice || asset.current_price || 0;
  const change = liveChange;
  const isPositive = change >= 0;

  useEffect(() => {
    const cachedPts = getCachedChartHistory(assetId, assetType, chartDays);
    if (cachedPts && cachedPts.length > 0) {
      setHistory(cachedPts);
      setHistoryLoading(false);
      return;
    }
    let cancelled = false;
    setHistoryLoading(true);
    fetch(
      `/api/asset/${encodeURIComponent(assetId)}/history?days=${chartDays}&asset_type=${encodeURIComponent(
        assetType
      )}`
    )
      .then((r) => (r.ok ? r.json() : []))
      .then((pts) => {
        if (!cancelled && Array.isArray(pts)) {
          setHistory(pts);
          saveCachedChartHistory(assetId, assetType, chartDays, pts);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setHistoryLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [assetId, assetType, chartDays]);

  useEffect(() => {
    const cached = getCachedAssetDetails(assetId, assetType);
    if (cached?.telemetry && cached?.analysis) {
      setTelemetry(cached.telemetry);
      setAnalysis(cached.analysis);
      if (cached.livePrice > 0) {
        setLivePrice(cached.livePrice);
        setLiveChange(cached.liveChange);
      }
      setError(null);
      setLoading(false);
      return;
    }

    let cancelled = false;
    async function load() {
      setLoading(true);
      setError(null);
      setActiveSubTab('overview');
      if (cached?.telemetry) {
        setTelemetry(cached.telemetry);
      } else {
        setTelemetry(null);
      }
      setAnalysis(null);

      try {
        const cachedHist30 = getCachedChartHistory(assetId, assetType, 30);
        const [histRes, telRes] = await Promise.all([
          cachedHist30
            ? Promise.resolve(null)
            : fetch(
                `/api/asset/${encodeURIComponent(assetId)}/history?days=30&asset_type=${encodeURIComponent(
                  assetType
                )}`
              ),
          cached?.telemetry
            ? Promise.resolve(null)
            : fetch(
                `/api/asset/${encodeURIComponent(assetId)}/telemetry?asset_type=${encodeURIComponent(
                  assetType
                )}&name=${encodeURIComponent(asset.name)}&ticker=${encodeURIComponent(ticker)}`
              ),
        ]);

        let hist30: PricePoint[] = cachedHist30 || [];
        if (histRes && histRes.ok) {
          hist30 = (await histRes.json()) as PricePoint[];
          if (Array.isArray(hist30) && hist30.length > 0) {
            saveCachedChartHistory(assetId, assetType, 30, hist30);
          }
        }

        let nextTelemetry: AssetTelemetry | null = cached?.telemetry ?? null;
        if (telRes && telRes.ok) {
          nextTelemetry = (await telRes.json()) as AssetTelemetry;
          if (!cancelled) {
            setTelemetry(nextTelemetry);
            saveCachedAssetDetails(assetId, assetType, {
              telemetry: nextTelemetry,
              livePrice: asset.current_price || 0,
              liveChange: asset.change_24h || 0,
            });
          }
        }

        const aiRes = await fetch('/api/ai/analysis', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            asset_name: asset.name || 'Nepoznato',
            ticker,
            asset_type: assetType,
            current_price: asset.current_price || 0,
            change_24h: asset.change_24h || 0,
            history: hist30,
          }),
        });

        if (cancelled) return;
        if (!aiRes.ok) {
          const errBody = await aiRes.json().catch(() => ({}));
          setError(errBody.detail || 'Analiza trenutno nije dostupna');
        } else {
          const nextAnalysis = (await aiRes.json()) as AIAnalysisResult;
          setAnalysis(nextAnalysis);
          saveCachedAssetDetails(assetId, assetType, {
            telemetry: nextTelemetry,
            analysis: nextAnalysis,
            livePrice: asset.current_price || 0,
            liveChange: asset.change_24h || 0,
          });
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Neočekivana greška');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [assetId, asset.name, assetType, ticker]);

  async function handleForceRefresh() {
    if (refreshing) return;
    setRefreshing(true);
    setError(null);
    try {
      const [detRes, chartRes, hist30Res, telRes] = await Promise.all([
        fetch(`/api/asset/${encodeURIComponent(assetId)}?asset_type=${encodeURIComponent(assetType)}`),
        fetch(
          `/api/asset/${encodeURIComponent(assetId)}/history?days=${chartDays}&asset_type=${encodeURIComponent(
            assetType
          )}&force=1`
        ),
        chartDays === 30
          ? Promise.resolve(null)
          : fetch(
              `/api/asset/${encodeURIComponent(assetId)}/history?days=30&asset_type=${encodeURIComponent(
                assetType
              )}&force=1`
            ),
        fetch(
          `/api/asset/${encodeURIComponent(assetId)}/telemetry?asset_type=${encodeURIComponent(
            assetType
          )}&name=${encodeURIComponent(asset.name)}&ticker=${encodeURIComponent(ticker)}&force=1`
        ),
      ]);

      let freshPrice = currentPrice;
      let freshChange = change;
      if (detRes.ok) {
        const det = (await detRes.json()) as Partial<MarketAsset>;
        if (typeof det.current_price === 'number' && det.current_price > 0) {
          freshPrice = det.current_price;
          setLivePrice(det.current_price);
        }
        if (typeof det.change_24h === 'number') {
          freshChange = det.change_24h;
          setLiveChange(det.change_24h);
        }
      }
      let freshChartPts: PricePoint[] = [];
      if (chartRes.ok) {
        const pts = (await chartRes.json()) as PricePoint[];
        if (Array.isArray(pts)) {
          freshChartPts = pts;
          setHistory(pts);
          saveCachedChartHistory(assetId, assetType, chartDays, pts);
        }
      }
      let hist30: PricePoint[] = chartDays === 30 ? freshChartPts : [];
      if (hist30Res && hist30Res.ok) {
        hist30 = (await hist30Res.json()) as PricePoint[];
        if (Array.isArray(hist30)) {
          saveCachedChartHistory(assetId, assetType, 30, hist30);
        }
      }
      let freshTelemetry: AssetTelemetry | null = telemetry;
      if (telRes.ok) {
        freshTelemetry = (await telRes.json()) as AssetTelemetry;
        setTelemetry(freshTelemetry);
      }

      const aiRes = await fetch('/api/ai/analysis', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          asset_name: asset.name || 'Nepoznato',
          ticker,
          asset_type: assetType,
          current_price: freshPrice,
          change_24h: freshChange,
          history: hist30,
          force: true,
        }),
      });
      if (aiRes.ok) {
        const freshAnalysis = (await aiRes.json()) as AIAnalysisResult;
        setAnalysis(freshAnalysis);
        saveCachedAssetDetails(assetId, assetType, {
          telemetry: freshTelemetry,
          analysis: freshAnalysis,
          livePrice: freshPrice,
          liveChange: freshChange,
        });
        onShowToast(`${ticker} osvežen sa živim podacima!`);
      } else {
        const errBody = await aiRes.json().catch(() => ({}));
        onShowToast(errBody.detail || 'Greška pri osvežavanju analize.', true);
      }
    } catch (err) {
      onShowToast(`Greška pri osvežavanju: ${err instanceof Error ? err.message : String(err)}`, true);
    } finally {
      setRefreshing(false);
    }
  }

  const saneForecast = (val: unknown, fallback: number) => {
    const v = Number(val || 0);
    if (currentPrice > 0 && (v < currentPrice * 0.5 || v > currentPrice * 2.0)) {
      return fallback;
    }
    return v > 0 ? v : fallback;
  };

  const forecast = analysis?.forecast || {};
  const expPrice = saneForecast(forecast.expected, Number((currentPrice * 1.03).toFixed(2)));
  const bullPrice = saneForecast(forecast.bull, Number((currentPrice * 1.1).toFixed(2)));
  const bearPrice = saneForecast(forecast.bear, Number((currentPrice * 0.92).toFixed(2)));
  const tradeSetup = analysis?.trade_setup || telemetry?.trade_setup || null;

  async function handleTrack() {
    setTracking(true);
    try {
      const isSaneLevel = (v: unknown) => {
        const n = Number(v || 0);
        if (n <= 0) return false;
        if (currentPrice <= 0) return true;
        return n >= currentPrice * 0.25 && n <= currentPrice * 4.0;
      };
      const safeStop = isSaneLevel(tradeSetup?.stop_loss) ? Number(tradeSetup?.stop_loss) : bearPrice;
      const safeTarget = isSaneLevel(tradeSetup?.target_1) ? Number(tradeSetup?.target_1) : expPrice;
      const payload = {
        asset_id: assetId,
        asset_name: asset.name || 'Nepoznato',
        ticker,
        asset_type: assetType,
        current_price: currentPrice,
        expected_price_7d: expPrice,
        bull_case: bullPrice,
        bear_case: bearPrice,
        stop_loss: safeStop,
        target_price: safeTarget,
        risk_reward: tradeSetup?.risk_reward ?? 0,
        stance: tradeSetup?.direction || analysis?.stance || 'NEUTRAL',
        model_confidence: Number(forecast.confidence || 65),
      };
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
        onShowToast(`${asset.name} i Swing Setup su sačuvani u Tracker!`);
        onTrackedChange();
      } else {
        const err = await res.json().catch(() => ({}));
        onShowToast(err.detail || 'Instrument je već u Trackeru.', true);
      }
    } catch (err) {
      onShowToast(`Mrežna greška: ${err instanceof Error ? err.message : String(err)}`, true);
    } finally {
      setTracking(false);
    }
  }

  const stanceVal = (analysis?.stance || 'NEUTRAL').toUpperCase();
  const stanceColor = stanceVal.includes('BULL')
    ? 'text-green-400'
    : stanceVal.includes('BEAR')
      ? 'text-red-400'
      : 'text-slate-300';

  const recVal = (analysis?.recommendation || 'HOLD').toUpperCase();
  const recColor = recVal.includes('BUY')
    ? 'text-green-400 bg-green-400/10 border-green-400/20'
    : recVal.includes('SELL')
      ? 'text-red-400 bg-red-400/10 border-red-400/20'
      : 'text-amber-400 bg-amber-400/10 border-amber-400/20';

  const ind = telemetry?.indicators || {};
  const rsi = typeof ind.RSI_14 === 'number' ? ind.RSI_14 : null;
  const sma20 = typeof ind.SMA_20 === 'number' ? ind.SMA_20 : null;
  const sma50 = typeof ind.SMA_50 === 'number' ? ind.SMA_50 : null;
  const sma200 = typeof ind.SMA_200 === 'number' ? ind.SMA_200 : null;
  const ema20 = typeof ind.EMA_20 === 'number' ? ind.EMA_20 : null;
  const macd = typeof ind.MACD === 'number' ? ind.MACD : null;
  const macdSig = typeof ind.MACD_signal === 'number' ? ind.MACD_signal : null;
  const bbUp = typeof ind.BB_upper === 'number' ? ind.BB_upper : null;
  const bbLow = typeof ind.BB_lower === 'number' ? ind.BB_lower : null;
  const atr14 = typeof ind.ATR_14 === 'number' ? ind.ATR_14 : null;
  const atrPct = typeof ind.ATR_pct === 'number' ? ind.ATR_pct : null;
  const high52 = typeof ind.High_52W === 'number' ? ind.High_52W : null;
  const low52 = typeof ind.Low_52W === 'number' ? ind.Low_52W : null;
  const stochK = typeof ind.Stochastic_K === 'number' ? ind.Stochastic_K : null;
  const willR = typeof ind.Williams_R === 'number' ? ind.Williams_R : null;

  const trendRegime = analysis?.trend_regime || telemetry?.trend_regime;
  const rvol = analysis?.rvol ?? telemetry?.rvol ?? null;
  const obvTrend = analysis?.obv_trend || telemetry?.obv_trend;
  const relStrength = analysis?.relative_strength || telemetry?.relative_strength || null;
  const macroContext = analysis?.macro_context || telemetry?.macro_context || null;
  const l2Zones = analysis?.l2_zones || telemetry?.l2_zones || null;
  const futures = analysis?.futures || telemetry?.futures || null;
  const earningsAlert = Boolean(analysis?.earnings_alert || telemetry?.earnings_alert);
  const earningsHeadline = analysis?.earnings_headline || telemetry?.earnings_headline;

  // Risk & Position Sizing math
  const capital = Math.max(0, Number.parseFloat(capitalInput) || 0);
  const riskUsd = capital * (riskPct / 100);
  const stopDist = tradeSetup ? Math.abs(tradeSetup.entry_ref - tradeSetup.stop_loss) : 0;
  const rewardDist = tradeSetup ? Math.abs(tradeSetup.target_1 - tradeSetup.entry_ref) : 0;
  const posUnits = stopDist > 0 ? riskUsd / stopDist : 0;
  const posNotional = tradeSetup ? posUnits * tradeSetup.entry_ref : 0;
  const potentialProfitUsd = posUnits * rewardDist;

  return (
    <div className="space-y-4 pb-8">
      {/* Daily Move Banner */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-[#131720] border border-white/[0.08]">
        <div className="flex items-center gap-2 text-xs text-slate-200 min-w-0">
          <Sparkles className="w-4 h-4 text-blue-400 shrink-0" />
          <span className="truncate">
            Zašto se cena za <strong className="text-white">{ticker}</strong> pomerila{' '}
            <span className={isPositive ? 'text-green-400 font-semibold' : 'text-red-400 font-semibold'}>
              {isPositive ? '+' : ''}
              {change.toFixed(2)}%
            </span>
            ?
          </span>
        </div>
        <button
          type="button"
          onClick={() =>
            onAskExplore(
              `Zašto se cena za ${asset.name} (${ticker}) pomerila ${isPositive ? '+' : ''}${change.toFixed(
                2
              )}% danas? Analiziraj swing setup, volumen, vesti i nivoe podrške/otpora.`
            )
          }
          className="inline-flex items-center gap-1 text-xs font-semibold text-blue-400 hover:text-blue-300 whitespace-nowrap shrink-0 transition-colors"
        >
          <span>Istraži detaljnije</span>
          <ChevronRight className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Earnings Window Warning Banner */}
      {earningsAlert && (
        <div className="flex items-start gap-2.5 px-3.5 py-2.5 rounded-xl bg-amber-400/5 border border-amber-400/25 text-xs">
          <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
          <div className="space-y-0.5 min-w-0">
            <div className="font-semibold text-amber-300">
              Detektovan Earnings prozor (&lt;72h) — povišen rizik gap volatilnosti
            </div>
            {earningsHeadline && (
              <div className="text-slate-300 truncate">{earningsHeadline}</div>
            )}
          </div>
        </div>
      )}

      {/* Breadcrumb + Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1.5 min-w-0">
          <div className="flex items-center gap-2 text-xs text-slate-400">
            <button
              type="button"
              onClick={onBack}
              className="inline-flex items-center gap-1 hover:text-white transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Početna</span>
            </button>
            <span>/</span>
            <span className="font-mono text-slate-300">
              {ticker} · {ASSET_TYPE_LABELS[assetType] || assetType.toUpperCase()}
            </span>
          </div>

          <div className="flex items-center gap-2.5">
            {asset.icon && asset.icon.startsWith('http') ? (
              <img src={asset.icon} alt={asset.name} className="w-8 h-8 rounded-full shrink-0" />
            ) : (
              <div className="w-8 h-8 rounded-full bg-blue-500/15 text-blue-300 flex items-center justify-center shrink-0">
                <Coins className="w-4 h-4" />
              </div>
            )}
            <h1 className="text-2xl font-bold text-white truncate">{asset.name || ticker}</h1>
          </div>

          <div className="flex flex-wrap items-baseline gap-3 pt-0.5">
            <span className="text-3xl font-bold text-white font-mono tabular-nums">
              {fmtPrice(currentPrice)}
            </span>
            <span
              className={`px-2 py-0.5 rounded-md text-xs font-semibold tabular-nums ${
                isPositive ? 'text-green-400 bg-green-400/10' : 'text-red-400 bg-red-400/10'
              }`}
            >
              {isPositive ? '+' : ''}
              {change.toFixed(2)}% (24h)
            </span>
            {trendRegime && (
              <span className="text-xs text-slate-400 font-mono tabular-nums">
                Režim (200D):{' '}
                <strong
                  className={
                    trendRegime === 'UPTREND'
                      ? 'text-green-400'
                      : trendRegime === 'DOWNTREND'
                        ? 'text-red-400'
                        : 'text-amber-400'
                  }
                >
                  {trendRegime}
                </strong>
                {rvol !== null && (
                  <>
                    {' · '}RVOL <strong className="text-slate-200">{rvol.toFixed(2)}x</strong>
                  </>
                )}
                {relStrength && (
                  <>
                    {' · '}RS vs {relStrength.benchmark}:{' '}
                    <strong className={relStrength.spread_pct >= 0 ? 'text-green-400' : 'text-red-400'}>
                      {relStrength.spread_pct >= 0 ? '+' : ''}
                      {relStrength.spread_pct}%
                    </strong>
                  </>
                )}
              </span>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={refreshing || loading}
            onClick={() => void handleForceRefresh()}
            title="Prisilno osveži živu cenu, indikatore, vesti i AI swing analizu (keš važi 7 min)"
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-white/[0.1] bg-[#131720] hover:bg-white/[0.06] disabled:opacity-50 text-slate-200 text-xs font-semibold whitespace-nowrap transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin text-blue-400' : ''}`} />
            <span>{refreshing ? 'Osvežavanje...' : 'Osveži sveže'}</span>
          </button>

          <button
            type="button"
            disabled={tracking || loading || refreshing}
            onClick={handleTrack}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-60 text-white text-xs font-semibold whitespace-nowrap transition-colors"
          >
            <Plus className="w-4 h-4" />
            <span>Zaprati u Trackeru</span>
          </button>
        </div>
      </div>

      {/* Interactive Price Chart with OHLC Candles + SL/TP1 Levels */}
      <PriceChart
        points={history}
        days={chartDays}
        onChangeDays={setChartDays}
        tradeSetup={tradeSetup}
        loading={historyLoading}
      />

      {/* Sub-navigation Tabs */}
      <div className="border-b border-white/[0.08] flex items-center gap-6">
        {(
          [
            { key: 'overview', label: 'Swing Pregled' },
            { key: 'indicators', label: 'Indikatori & L2' },
            { key: 'news', label: 'Vesti & Polymarket' },
          ] as const
        ).map(({ key, label }) => {
          const active = activeSubTab === key;
          return (
            <button
              key={key}
              type="button"
              onClick={() => setActiveSubTab(key)}
              className={`pb-2.5 text-xs font-semibold border-b-2 transition-colors whitespace-nowrap ${
                active
                  ? 'border-blue-400 text-blue-300'
                  : 'border-transparent text-slate-400 hover:text-slate-200'
              }`}
            >
              {label}
            </button>
          );
        })}
      </div>

      {/* Sub-Tab 1: Swing Pregled */}
      {activeSubTab === 'overview' && (
        <div className="space-y-3">
          {loading && (
            <div className="flex flex-col items-center justify-center py-10 space-y-2.5 rounded-xl bg-[#131720] border border-white/[0.08]">
              <div className="w-7 h-7 border-2 border-blue-400 border-t-transparent rounded-full animate-spin" />
              <p className="text-xs text-slate-400">Kvantitativna swing sinteza (200D + likvidnost) u toku...</p>
            </div>
          )}

          {!loading && error && (
            <div className="p-4 rounded-xl bg-red-500/10 border border-red-500/20 text-xs text-red-400">
              Greška: {error}
            </div>
          )}

          {!loading && !error && analysis && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
              {/* Swing Trade Setup + Position Size Calculator */}
              {tradeSetup && (
                <div className="lg:col-span-2 p-4 rounded-xl bg-[#131720] border border-white/[0.08] space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs font-semibold text-white">
                      <Crosshair className="w-4 h-4 text-blue-400" />
                      <span>Swing Trade Plan ({tradeSetup.horizon})</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-xs tabular-nums">
                      <span className="text-slate-400">
                        ATR(14): <strong className="text-slate-200 font-mono">{tradeSetup.atr_pct}%</strong>
                      </span>
                      {obvTrend && (
                        <>
                          <span className="text-slate-600">·</span>
                          <span className="text-slate-400">
                            OBV: <strong className="text-slate-200">{obvTrend}</strong>
                          </span>
                        </>
                      )}
                      <span className="text-slate-600">·</span>
                      <span
                        className={`font-bold text-xs font-mono ${
                          tradeSetup.direction === 'LONG'
                            ? 'text-green-400'
                            : tradeSetup.direction === 'SHORT'
                              ? 'text-red-400'
                              : 'text-amber-400'
                        }`}
                      >
                        {tradeSetup.direction} · R:R 1:{tradeSetup.risk_reward}
                      </span>
                      {rsi !== null &&
                        ((recVal.includes('SELL') && rsi < 30) || (recVal.includes('BUY') && rsi > 70)) && (
                          <span className="text-[11px] font-semibold text-amber-400">
                            · {rsi < 30 ? 'Oversold oprez (RSI < 30)' : 'Overbought oprez (RSI > 70)'}
                          </span>
                        )}
                    </div>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 tabular-nums">
                    <div className="p-2.5 rounded-lg bg-[#0d1016] border border-white/[0.06]">
                      <div className="text-[11px] text-slate-400">Zona ulaza</div>
                      <div className="text-xs font-mono font-bold text-white mt-0.5">
                        {fmtPrice(tradeSetup.entry_low)} – {fmtPrice(tradeSetup.entry_high)}
                      </div>
                    </div>
                    <div className="p-2.5 rounded-lg bg-red-400/5 border border-red-400/20">
                      <div className="text-[11px] text-red-400 font-semibold">Stop-Loss (1.5×ATR)</div>
                      <div className="text-xs font-mono font-bold text-white mt-0.5">
                        {fmtPrice(tradeSetup.stop_loss)}
                      </div>
                    </div>
                    <div className="p-2.5 rounded-lg bg-green-400/5 border border-green-400/20">
                      <div className="text-[11px] text-green-400 font-semibold">Target 1</div>
                      <div className="text-xs font-mono font-bold text-white mt-0.5">
                        {fmtPrice(tradeSetup.target_1)}
                      </div>
                    </div>
                    <div className="p-2.5 rounded-lg bg-emerald-400/5 border border-emerald-400/20">
                      <div className="text-[11px] text-emerald-300 font-semibold">Target 2</div>
                      <div className="text-xs font-mono font-bold text-white mt-0.5">
                        {fmtPrice(tradeSetup.target_2)}
                      </div>
                    </div>
                  </div>

                  {/* Interactive Position Size Calculator */}
                  <div className="pt-2 border-t border-white/[0.06] flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="inline-flex items-center gap-1.5 text-slate-300 font-medium">
                        <Calculator className="w-3.5 h-3.5 text-slate-400" />
                        <span>Kapital ($):</span>
                      </span>
                      <input
                        type="number"
                        min={100}
                        step={500}
                        value={capitalInput}
                        onChange={(e) => setCapitalInput(e.target.value)}
                        className="w-24 bg-[#0d1016] border border-white/[0.12] rounded-md px-2 py-1 text-xs font-mono text-white focus:outline-none focus:border-blue-400"
                      />
                      <span className="text-slate-400 ml-1">Rizik:</span>
                      {[0.5, 1, 2].map((r) => (
                        <button
                          key={r}
                          type="button"
                          onClick={() => setRiskPct(r)}
                          className={`px-2 py-1 rounded text-[11px] font-semibold transition-colors ${
                            riskPct === r
                              ? 'bg-blue-500/25 text-blue-300'
                              : 'bg-white/[0.04] text-slate-400 hover:text-white'
                          }`}
                        >
                          {r}%
                        </button>
                      ))}
                    </div>

                    <div className="flex flex-wrap items-center gap-4 text-xs tabular-nums">
                      <div>
                        <span className="text-slate-400">Maks. rizik: </span>
                        <strong className="font-mono text-red-400">${riskUsd.toFixed(0)}</strong>
                      </div>
                      <div>
                        <span className="text-slate-400">Pozicija: </span>
                        <strong className="font-mono text-white">
                          {posUnits < 1 ? posUnits.toFixed(4) : posUnits.toFixed(2)} {ticker}
                        </strong>{' '}
                        <span className="text-slate-500 font-mono">
                          (${Math.round(posNotional).toLocaleString('en-US')})
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-400">Potencijal (TP1): </span>
                        <strong className="font-mono text-green-400">+${potentialProfitUsd.toFixed(0)}</strong>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* Stance & Summary */}
              <div className="p-4 rounded-xl bg-[#131720] border border-white/[0.08] space-y-2.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-400 font-medium">Tržišni stav (Stance)</span>
                  <span className={`font-bold ${stanceColor}`}>{stanceVal}</span>
                </div>
                <div className="h-px bg-white/[0.07]" />
                <p className="text-xs text-slate-300 leading-relaxed">{analysis.summary || ''}</p>
                <div className="pt-1 flex items-center justify-between text-xs border-t border-white/[0.06]">
                  <div>
                    <span className="text-slate-400 mr-2">Preporuka:</span>
                    <span className={`inline-block px-2 py-0.5 rounded border text-[11px] font-bold ${recColor}`}>
                      {recVal}
                    </span>
                  </div>
                  <div className="text-slate-400">
                    Rizik:{' '}
                    <span className="text-slate-200 font-semibold capitalize">
                      {(analysis.risk_level || 'Medium').toLowerCase()}
                    </span>
                  </div>
                </div>
              </div>

              {/* 7D Forecast */}
              <div className="p-4 rounded-xl bg-[#131720] border border-white/[0.08] space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-white">
                    <TrendingUp className="w-4 h-4 text-blue-400" />
                    <span>7D Projekcija cene</span>
                  </div>
                  <span className="text-[11px] text-slate-400 tabular-nums">
                    Pouzdanost {Number(forecast.confidence || 65)}%
                  </span>
                </div>
                <div className="h-px bg-white/[0.07]" />
                <div className="flex items-baseline justify-between">
                  <span className="text-xs text-slate-400">Očekivana cena (7D)</span>
                  <span className="text-2xl font-bold text-white font-mono tabular-nums">
                    {fmtPrice(expPrice)}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-2.5">
                  <div className="p-2.5 rounded-lg bg-green-400/5 border border-green-400/20">
                    <div className="text-[11px] font-semibold text-green-400">Bull scenario</div>
                    <div className="text-sm font-bold text-white font-mono tabular-nums mt-0.5">
                      {fmtPrice(bullPrice)}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-red-400/5 border border-red-400/20">
                    <div className="text-[11px] font-semibold text-red-400">Bear scenario</div>
                    <div className="text-sm font-bold text-white font-mono tabular-nums mt-0.5">
                      {fmtPrice(bearPrice)}
                    </div>
                  </div>
                </div>
              </div>

              {/* Catalysts */}
              <div className="lg:col-span-2 p-4 rounded-xl bg-[#131720] border border-white/[0.08] space-y-2.5">
                <div className="flex items-center gap-2 text-xs font-semibold text-white">
                  <Lightbulb className="w-4 h-4 text-amber-400" />
                  <span>Ključni katalizatori</span>
                </div>
                <div className="h-px bg-white/[0.07]" />
                <ul className="space-y-1.5">
                  {(analysis.catalysts || []).map((cat, idx) => (
                    <li key={idx} className="flex items-start gap-2 text-xs text-slate-300 leading-relaxed">
                      <span className="text-blue-400 font-mono shrink-0">·</span>
                      <span>{cat}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Sub-Tab 2: Indikatori & L2 */}
      {activeSubTab === 'indicators' && (
        <div className="space-y-3">
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2.5">
            {[
              {
                label: 'Trend Režim (200D)',
                val: trendRegime || 'SIDEWAYS',
                hint:
                  sma50 !== null && sma200 !== null
                    ? `SMA50 ${sma50 >= sma200 ? '≥' : '<'} SMA200`
                    : 'Strukturni pravac',
              },
              {
                label: 'SMA (50) / SMA (200)',
                val:
                  sma50 !== null || sma200 !== null
                    ? `${sma50 !== null ? fmtPrice(sma50) : 'N/A'} / ${sma200 !== null ? fmtPrice(sma200) : 'N/A'}`
                    : 'N/A',
                hint: 'Srednjoročni i dugoročni prosek',
              },
              {
                label: 'Relativni Volumen (RVOL)',
                val: rvol !== null ? `${rvol.toFixed(2)}x` : 'N/A',
                hint:
                  rvol === null
                    ? 'Nedovoljno vol. podataka'
                    : rvol >= 1.5
                      ? 'Snažan institucionalni volumen'
                      : rvol >= 1.1
                        ? 'Povišen interes'
                        : 'Normalan / tih volumen',
              },
              {
                label: 'OBV Tok (10D)',
                val: obvTrend || 'NEUTRALNO',
                hint:
                  telemetry?.obv_trend_pct !== null && telemetry?.obv_trend_pct !== undefined
                    ? `Neto tok: ${telemetry.obv_trend_pct >= 0 ? '+' : ''}${telemetry.obv_trend_pct}%`
                    : 'Akumulacija vs distribucija',
              },
              {
                label: '52W Opseg (Low – High)',
                val: low52 !== null && high52 !== null ? `${fmtPrice(low52)} – ${fmtPrice(high52)}` : 'N/A',
                hint: 'Godišnji raspon cene',
              },
              {
                label: relStrength ? `RS vs ${relStrength.benchmark} (30D)` : 'Relativna snaga (30D)',
                val: relStrength
                  ? `${relStrength.spread_pct >= 0 ? '+' : ''}${relStrength.spread_pct}% (${relStrength.status})`
                  : 'Benchmark indeks',
                hint: relStrength
                  ? `${ticker} ${relStrength.asset_return_30d}% vs ${relStrength.benchmark} ${relStrength.benchmark_return_30d}%`
                  : 'Poređenje sa tržištem',
              },
              {
                label: 'RSI (14)',
                val: rsi !== null ? rsi.toFixed(2) : 'N/A',
                hint:
                  rsi === null
                    ? 'Nedovoljno podataka'
                    : rsi > 70
                      ? 'Prekupljeno (>70)'
                      : rsi < 30
                        ? 'Preprodato (<30)'
                        : 'Neutralna zona',
              },
              {
                label: 'ATR (14)',
                val: atr14 !== null ? `${fmtPrice(atr14)} (${atrPct?.toFixed(2) ?? '0'}%)` : 'N/A',
                hint: 'Prosečan dnevni raspon',
              },
              {
                label: 'SMA (20) / EMA (20)',
                val:
                  sma20 !== null && ema20 !== null
                    ? `${fmtPrice(sma20)} / ${fmtPrice(ema20)}`
                    : 'N/A',
                hint:
                  sma20 === null
                    ? 'N/A'
                    : currentPrice >= sma20
                      ? 'Cena iznad 20D proseka'
                      : 'Cena ispod 20D proseka',
              },
              {
                label: 'MACD',
                val: macd !== null ? macd.toFixed(3) : 'N/A',
                hint: macdSig !== null ? `Signal: ${macdSig.toFixed(3)}` : 'Momentum linija',
              },
              {
                label: 'Bollinger opseg',
                val: bbLow !== null && bbUp !== null ? `${fmtPrice(bbLow)} – ${fmtPrice(bbUp)}` : 'N/A',
                hint: 'Opseg volatilnosti (2σ)',
              },
              {
                label: 'Stochastic K / Williams %R',
                val:
                  stochK !== null && willR !== null
                    ? `${stochK.toFixed(1)} / ${willR.toFixed(1)}`
                    : 'N/A',
                hint: 'Kratkoročni oscilator',
              },
            ].map((item) => (
              <div
                key={item.label}
                className="p-3.5 rounded-xl bg-[#131720] border border-white/[0.08] space-y-1"
              >
                <div className="text-[11px] text-slate-400">{item.label}</div>
                <div className="text-xs font-bold text-white font-mono tabular-nums truncate">
                  {item.val}
                </div>
                <div className="text-[11px] text-slate-500 truncate">{item.hint}</div>
              </div>
            ))}
          </div>

          {/* Cumulative L2 Order Book or Live Macro Context & Futures / Relative Strength */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            {assetType !== 'crypto' && macroContext ? (
              <div className="p-4 rounded-xl bg-[#131720] border border-white/[0.08] space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-white">
                    <Globe className="w-4 h-4 text-emerald-400" />
                    <span>Makro kontekst (DXY &amp; US 10Y Prinos)</span>
                  </div>
                  <span className="text-[11px] font-mono text-slate-400">Yahoo Finance Live</span>
                </div>

                <div className="grid grid-cols-2 gap-2.5 text-xs font-mono tabular-nums">
                  {macroContext.dxy && (
                    <div className="p-2.5 rounded-lg bg-[#0d1016] border border-white/[0.06]">
                      <div className="text-[11px] text-slate-400 font-sans">US Dollar Index (DXY)</div>
                      <div className="text-white font-bold mt-0.5">
                        {macroContext.dxy.value.toFixed(2)}
                      </div>
                      <div
                        className={`text-[11px] mt-0.5 ${
                          macroContext.dxy.change_20d_pct >= 0 ? 'text-amber-400' : 'text-green-400'
                        }`}
                      >
                        1D {macroContext.dxy.change_1d_pct >= 0 ? '+' : ''}
                        {macroContext.dxy.change_1d_pct.toFixed(2)}% · 20D{' '}
                        {macroContext.dxy.change_20d_pct >= 0 ? '+' : ''}
                        {macroContext.dxy.change_20d_pct.toFixed(2)}%
                      </div>
                    </div>
                  )}
                  {macroContext.us10y && (
                    <div className="p-2.5 rounded-lg bg-[#0d1016] border border-white/[0.06]">
                      <div className="text-[11px] text-slate-400 font-sans">US 10Y Prinos</div>
                      <div className="text-white font-bold mt-0.5">
                        {macroContext.us10y.value.toFixed(2)}%
                      </div>
                      <div
                        className={`text-[11px] mt-0.5 ${
                          macroContext.us10y.change_20d_pct >= 0 ? 'text-amber-400' : 'text-green-400'
                        }`}
                      >
                        1D {macroContext.us10y.change_1d_pct >= 0 ? '+' : ''}
                        {macroContext.us10y.change_1d_pct.toFixed(2)}% · 20D{' '}
                        {macroContext.us10y.change_20d_pct >= 0 ? '+' : ''}
                        {macroContext.us10y.change_20d_pct.toFixed(2)}%
                      </div>
                    </div>
                  )}
                  <div className="col-span-2 text-slate-300 leading-relaxed font-sans text-xs">
                    {macroContext.regime}
                  </div>
                </div>
              </div>
            ) : (
              <div className="p-4 rounded-xl bg-[#131720] border border-white/[0.08] space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-white">
                    <Activity className="w-4 h-4 text-emerald-400" />
                    <span>Kumulativni L2 Order Book (Binance)</span>
                  </div>
                  {l2Zones && (
                    <span
                      className={`text-xs font-mono font-bold tabular-nums ${
                        l2Zones.imbalance_2pct >= 0 ? 'text-green-400' : 'text-red-400'
                      }`}
                    >
                      Imbalans ±2%: {l2Zones.imbalance_2pct >= 0 ? '+' : ''}
                      {l2Zones.imbalance_2pct}%
                    </span>
                  )}
                </div>

                {l2Zones ? (
                  <div className="grid grid-cols-2 gap-2.5 text-xs font-mono tabular-nums">
                    <div className="p-2.5 rounded-lg bg-[#0d1016] border border-white/[0.06]">
                      <div className="text-[11px] text-slate-400 font-sans">Bid dubina (±2% / ±5%)</div>
                      <div className="text-green-400 font-bold mt-0.5">
                        {fmtCompactUsd(l2Zones.bid_usd_2pct)} / {fmtCompactUsd(l2Zones.bid_usd_5pct)}
                      </div>
                    </div>
                    <div className="p-2.5 rounded-lg bg-[#0d1016] border border-white/[0.06]">
                      <div className="text-[11px] text-slate-400 font-sans">Ask dubina (±2% / ±5%)</div>
                      <div className="text-red-400 font-bold mt-0.5">
                        {fmtCompactUsd(l2Zones.ask_usd_2pct)} / {fmtCompactUsd(l2Zones.ask_usd_5pct)}
                      </div>
                    </div>
                    <div className="col-span-2 text-slate-300 leading-relaxed font-sans text-xs">
                      Glavni Support zid: <strong className="font-mono text-white">{fmtPrice(l2Zones.support_wall_price)}</strong> ({fmtCompactUsd(l2Zones.support_wall_usd)})
                      {' · '}
                      Resistance zid: <strong className="font-mono text-white">{fmtPrice(l2Zones.resistance_wall_price)}</strong> ({fmtCompactUsd(l2Zones.resistance_wall_usd)})
                    </div>
                  </div>
                ) : (
                  <p className="text-xs text-slate-300 font-mono leading-relaxed">
                    {telemetry?.order_book || 'Učitavanje L2 dubine...'}
                  </p>
                )}
              </div>
            )}

            <div className="p-4 rounded-xl bg-[#131720] border border-white/[0.08] space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-white">
                  <TrendingUp className="w-4 h-4 text-blue-400" />
                  <span>
                    {assetType === 'crypto' ? 'Binance Futures (Derivati)' : 'Relativna Snaga & Opseg (30D)'}
                  </span>
                </div>
                {futures && (
                  <span
                    className={`text-xs font-mono font-bold ${
                      futures.bias === 'LONG_CROWDED'
                        ? 'text-amber-400'
                        : futures.bias === 'SHORT_CROWDED'
                          ? 'text-green-400'
                          : 'text-slate-300'
                    }`}
                  >
                    {futures.bias === 'LONG_CROWDED'
                      ? 'Pregrejan Long'
                      : futures.bias === 'SHORT_CROWDED'
                        ? 'Short Pritisak'
                        : 'Balansiran'}
                  </span>
                )}
              </div>

              {futures ? (
                <div className="grid grid-cols-2 gap-2.5 text-xs font-mono tabular-nums">
                  <div className="p-2.5 rounded-lg bg-[#0d1016] border border-white/[0.06]">
                    <div className="text-[11px] text-slate-400 font-sans">Funding Rate (8h)</div>
                    <div
                      className={`font-bold mt-0.5 ${
                        futures.funding_rate_pct >= 0.04
                          ? 'text-amber-400'
                          : futures.funding_rate_pct <= -0.02
                            ? 'text-green-400'
                            : 'text-white'
                      }`}
                    >
                      {futures.funding_rate_pct >= 0 ? '+' : ''}
                      {futures.funding_rate_pct.toFixed(4)}%
                    </div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-[#0d1016] border border-white/[0.06]">
                    <div className="text-[11px] text-slate-400 font-sans">Open Interest (USD)</div>
                    <div className="text-white font-bold mt-0.5">
                      {fmtCompactUsd(futures.open_interest_usd)}
                    </div>
                  </div>
                  <div className="col-span-2 text-xs text-slate-400 font-sans">
                    Mark Price: <strong className="font-mono text-slate-200">{fmtPrice(futures.mark_price)}</strong>
                  </div>
                </div>
              ) : relStrength ? (
                <div className="grid grid-cols-2 gap-2.5 text-xs font-mono tabular-nums">
                  <div className="p-2.5 rounded-lg bg-[#0d1016] border border-white/[0.06]">
                    <div className="text-[11px] text-slate-400 font-sans">Prinos {ticker} (30D)</div>
                    <div className={`font-bold mt-0.5 ${relStrength.asset_return_30d >= 0 ? 'text-green-400' : 'text-red-400'}`}>
                      {relStrength.asset_return_30d >= 0 ? '+' : ''}
                      {relStrength.asset_return_30d}%
                    </div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-[#0d1016] border border-white/[0.06]">
                    <div className="text-[11px] text-slate-400 font-sans">{relStrength.benchmark} (30D)</div>
                    <div className={`font-bold mt-0.5 ${relStrength.benchmark_return_30d >= 0 ? 'text-green-400' : 'text-red-400'}`}>
                      {relStrength.benchmark_return_30d >= 0 ? '+' : ''}
                      {relStrength.benchmark_return_30d}%
                    </div>
                  </div>
                </div>
              ) : (
                <p className="text-xs text-slate-400">
                  Derivatni podaci (Funding Rate / Open Interest) dostupni su za kripto futures parove.
                </p>
              )}
            </div>
          </div>

          {/* Indicator Interpretation Guide */}
          <div className="p-4 rounded-xl bg-[#131720] border border-white/[0.08] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-white">
                <Lightbulb className="w-4 h-4 text-amber-400" />
                <span>Vodič i tumačenje indikatora</span>
              </div>
              <button
                type="button"
                onClick={() =>
                  onAskExplore(
                    `Protumači trenutne tehničke indikatore za ${asset.name} (${ticker}): Trend režim ${trendRegime || 'N/A'}, RSI(14)=${rsi ?? 'N/A'}, RVOL=${rvol ?? 'N/A'}x, OBV=${obvTrend || 'N/A'}, ATR=${atrPct ?? 'N/A'}% i šta to konkretno znači za swing trgovanje.`
                  )
                }
                className="inline-flex items-center gap-1 text-xs font-semibold text-blue-400 hover:text-blue-300 whitespace-nowrap transition-colors"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>Objasni AI za {ticker}</span>
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 divide-y md:divide-y-0 border-t border-white/[0.06] pt-2 text-xs">
              {[
                {
                  name: 'Trend Režim (200D) & SMA (50 / 200)',
                  desc: 'UPTREND znači da je cena iznad SMA(50) uz podršku 200-dnevnog proseka. Kada je SMA(50) iznad SMA(200), dugoročna struktura ostaje pozitivna.',
                },
                {
                  name: 'SMA (20) & EMA (20)',
                  desc: 'Kratkoročni proseci za 3–14 dana swing trgovanje. Održavanje cene iznad SMA(20) potvrđuje aktivan zamah, dok EMA(20) često služi kao zona ulaza na povlačenju.',
                },
                {
                  name: 'RSI (14)',
                  desc: 'Oscilator snage zamaha (0–100). Vrednosti iznad 70 ukazuju na prekupljenost i rizik kratkoročne korekcije, 30–70 na uravnotežen trend, a ispod 30 na preprodato stanje.',
                },
                {
                  name: 'ATR (14)',
                  desc: 'Prosečan dnevni raspon kretanja cene u $ i %. Koristi se za proračun Stop-Loss nivoa (1.5×ATR) van normalnog dnevnog šuma i realnih Target ciljeva.',
                },
                {
                  name: 'Relativni Volumen (RVOL) & OBV (10D)',
                  desc: 'RVOL iznad 1.25x–1.5x potvrđuje da pokret prati jak promet. OBV AKUMULACIJA znači da volumen pretežno ulazi tokom dana rasta, a DISTRIBUCIJA tokom pada.',
                },
                {
                  name: 'MACD & Bollinger opseg (2σ)',
                  desc: 'MACD iznad Signal linije ukazuje na jačanje kupovnog pritiska. Bollinger granice označavaju ±2 standardne devijacije oko proseka (ekstremne zone volatilnosti).',
                },
                {
                  name: 'Stochastic K / Williams %R',
                  desc: 'Brzi oscilatori za tajming ulaza: Stoch >80 ili W%R >-20 signaliziraju prekupljenost; Stoch <20 ili W%R <-80 zonu potencijalnog odbitka.',
                },
                {
                  name: '52W Opseg & Relativna snaga (RS 30D)',
                  desc: 'Godišnji raspon pokazuje koliko je cena blizu istorijskog vrha/dna, dok RS meri da li instrument nadmašuje benchmark (BTC za altkoine, S&P 500 za akcije i robe).',
                },
                {
                  name: 'Kumulativni L2 Order Book & Futures',
                  desc: 'Imbalans ±2% meri odnos kupovne i prodajne likvidnosti oko trenutne cene. Pozitivan Funding > +0.04% na Futures tržištu upozorava na pretrpane long pozicije.',
                },
                {
                  name: 'Makro kontekst (DXY & US 10Y Prinos)',
                  desc: 'Jačanje dolara (DXY) i rast 10-godišnjih prinosa obično vrše pritisak na zlato i berzanske indekse, dok njihov pad podržava risk-on imovinu i metale.',
                },
              ].map((item) => (
                <div key={item.name} className="py-2.5 border-b border-white/[0.05] space-y-0.5">
                  <div className="font-semibold text-slate-200">{item.name}</div>
                  <p className="text-[11px] text-slate-400 leading-relaxed">{item.desc}</p>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Sub-Tab 3: Vesti & Polymarket */}
      {activeSubTab === 'news' && (
        <div className="space-y-3">
          <div className="p-4 rounded-xl bg-[#131720] border border-white/[0.08] space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-xs font-semibold text-white">
                <Newspaper className="w-4 h-4 text-blue-400" />
                <span>Najnovije vesti i ponderisani sentiment</span>
              </div>
              <span className="text-xs font-semibold text-slate-300">
                Sentiment: {telemetry?.sentiment_category || analysis?.news_sentiment?.score || 'NEUTRAL'}
              </span>
            </div>

            <div className="divide-y divide-white/[0.06]">
              {(telemetry?.headlines || []).map((h, idx) => (
                <div key={idx} className="py-2.5 first:pt-1 last:pb-0 flex items-start justify-between gap-3">
                  <div className="min-w-0 space-y-0.5">
                    {h.link ? (
                      <a
                        href={h.link}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-xs font-medium text-slate-200 hover:text-blue-300 transition-colors inline-flex items-start gap-1.5"
                      >
                        <span>{h.text}</span>
                        <ExternalLink className="w-3 h-3 shrink-0 mt-0.5 text-slate-500" />
                      </a>
                    ) : (
                      <div className="text-xs text-slate-300">{h.text}</div>
                    )}
                    <div className="text-[11px] text-slate-500">
                      {h.source || 'RSS'}
                      {h.age_label ? ` · ${h.age_label}` : ''}
                      {' · '}
                      {h.sentiment.toUpperCase()}
                    </div>
                  </div>
                </div>
              ))}
              {(!telemetry?.headlines || telemetry.headlines.length === 0) && (
                <p className="text-xs text-slate-500 py-2">Trenutno nema dostupnih vesti.</p>
              )}
            </div>
          </div>

          <div className="p-4 rounded-xl bg-[#131720] border border-white/[0.08] space-y-2.5">
            <div className="text-xs font-semibold text-white">Polymarket predikcije</div>
            {telemetry?.polymarket && telemetry.polymarket.length > 0 ? (
              <div className="space-y-2">
                {telemetry.polymarket.map((pm, idx) => (
                  <div
                    key={idx}
                    className="p-2.5 rounded-lg bg-[#0d1016] border border-white/[0.06] flex flex-wrap items-center justify-between gap-2"
                  >
                    <span className="text-xs text-slate-200">{pm.question}</span>
                    <span className="text-xs font-mono font-semibold text-blue-300 tabular-nums">
                      {pm.odds}
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-slate-500">
                Nema aktivnih finansijskih Polymarket opklada za ovaj instrument.
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
