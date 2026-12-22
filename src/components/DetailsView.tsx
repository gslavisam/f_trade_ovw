import { useEffect, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  BarChart3,
  BookOpen,
  Building2,
  Calculator,
  ChevronDown,
  ChevronRight,
  Coins,
  Copy,
  Crosshair,
  ExternalLink,
  FileText,
  Globe,
  Info,
  Lightbulb,
  Newspaper,
  Plus,
  RefreshCw,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import { AppGuideModal } from './AppGuideModal.tsx';
import { PriceChart } from './PriceChart.tsx';
import { IndicatorDetailModal, IndicatorGuideSection } from './IndicatorGuideSection.tsx';
import { TradePlanModal, type TradePlanPayload } from './TradePlanModal.tsx';
import type { GuideLiveContext, IndicatorGuideId } from '../utils/indicatorGuide.ts';
import {
  derivePortfolioActionNote,
  evaluateFuturesContractRisk,
  isEtfAsset,
  isTokenizedRwaAsset,
  resolveAssetClassProfile,
  type AIAnalysisResult,
  type AssetTelemetry,
  type FullReport,
  type MarketAsset,
  type PricePoint,
  type TrackedSnapshot,
  type TradingViewSignalLabel,
} from '../types.ts';
import {
  fetchChartHistoryDedup,
  getCachedAssetDetails,
  getCachedChartHistory,
  getSavedPositionCalc,
  saveCachedAssetDetails,
  saveCachedChartHistory,
  savePositionCalc,
  upsertLocalReport,
  upsertLocalTracked,
} from '../utils/localPersistence.ts';
import {
  buildExternalResearchLinks,
  buildTradingViewUrl,
  getNewsImpactTag,
  RTH_ANALYZER_URL,
} from '../utils/tradingView.ts';

interface DetailsViewProps {
  asset: MarketAsset;
  onBack: () => void;
  onShowToast: (msg: string, isError?: boolean) => void;
  onTrackedChange: () => void;
  onAskExplore: (prompt: string) => void;
}

type DetailTab = 'overview' | 'indicators' | 'news' | 'forecast';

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
  const sign = v < 0 ? '-' : '';
  const abs = Math.abs(v);
  if (abs >= 1e12) return `${sign}$${(abs / 1e12).toFixed(2)}T`;
  if (abs >= 1e9) return `${sign}$${(abs / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `${sign}$${(abs / 1e6).toFixed(2)}M`;
  if (abs >= 1e3) return `${sign}$${(abs / 1e3).toFixed(1)}K`;
  return `${sign}$${abs.toFixed(0)}`;
}

function fmtTvSignalLabel(label?: TradingViewSignalLabel | null): string {
  switch (label) {
    case 'STRONG_BUY':
      return 'Strong Buy';
    case 'BUY':
      return 'Buy';
    case 'SELL':
      return 'Sell';
    case 'STRONG_SELL':
      return 'Strong Sell';
    default:
      return 'Neutral';
  }
}

function tvSignalColorClass(label?: TradingViewSignalLabel | null): string {
  if (label === 'STRONG_BUY' || label === 'BUY') {
    return 'text-emerald-300 bg-emerald-400/10 border-emerald-400/25';
  }
  if (label === 'STRONG_SELL' || label === 'SELL') {
    return 'text-red-400 bg-red-400/10 border-red-400/25';
  }
  return 'text-amber-300 bg-amber-400/10 border-amber-400/25';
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
  const [deepLoading, setDeepLoading] = useState(false);
  const [analysis, setAnalysis] = useState<AIAnalysisResult | null>(null);
  const [telemetry, setTelemetry] = useState<AssetTelemetry | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tracking, setTracking] = useState(false);
  const [savingReport, setSavingReport] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [activeSubTab, setActiveSubTab] = useState<DetailTab>('overview');
  const [activeGuideIndicator, setActiveGuideIndicator] = useState<IndicatorGuideId | null>(null);
  const [appGuideOpen, setAppGuideOpen] = useState(false);
  const [tradePlanOpen, setTradePlanOpen] = useState(false);
  const [companyProfileOpen, setCompanyProfileOpen] = useState(false);
  const [extMenuOpen, setExtMenuOpen] = useState(false);
  const extMenuRef = useRef<HTMLDivElement | null>(null);
  const [guideExpandSignal, setGuideExpandSignal] = useState(0);
  const indicatorGuideRef = useRef<HTMLDivElement | null>(null);

  function jumpToMarketGuide() {
    setActiveSubTab('indicators');
    setGuideExpandSignal((n) => n + 1);
    setTimeout(() => {
      indicatorGuideRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 60);
  }

  // Position size calculator state (persisted in localStorage)
  const [capitalInput, setCapitalInput] = useState<string>(() => getSavedPositionCalc().capital);
  const [riskPct, setRiskPct] = useState<number>(() => getSavedPositionCalc().riskPct);

  useEffect(() => {
    savePositionCalc(capitalInput, riskPct);
  }, [capitalInput, riskPct]);

  useEffect(() => {
    if (!extMenuOpen) return;
    const onMouseDown = (e: MouseEvent) => {
      if (extMenuRef.current && !extMenuRef.current.contains(e.target as Node)) {
        setExtMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setExtMenuOpen(false);
    };
    document.addEventListener('mousedown', onMouseDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onMouseDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [extMenuOpen]);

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
    fetchChartHistoryDedup(assetId, assetType, chartDays)
      .then((pts) => {
        if (!cancelled) {
          setHistory(pts);
        }
      })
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
      setDeepLoading(false);
      setError(null);
      setActiveSubTab('overview');
      setActiveGuideIndicator(null);
      setCompanyProfileOpen(false);
      if (cached?.telemetry) {
        setTelemetry(cached.telemetry);
      } else {
        setTelemetry(null);
      }
      setAnalysis(null);

      try {
        // Phase 1: Fast deterministic brief (<300ms) so trader sees Verdict + levels immediately
        const briefUrl = `/api/asset/${encodeURIComponent(assetId)}/brief?asset_type=${encodeURIComponent(
          assetType
        )}&name=${encodeURIComponent(asset.name)}&ticker=${encodeURIComponent(ticker)}&price=${encodeURIComponent(
          String(asset.current_price || 0)
        )}&change=${encodeURIComponent(String(asset.change_24h || 0))}`;

        let briefTelemetry: AssetTelemetry | null = cached?.telemetry ?? null;
        let briefAnalysis: AIAnalysisResult | null = null;
        try {
          const briefRes = await fetch(briefUrl);
          if (!cancelled && briefRes.ok) {
            const briefData = (await briefRes.json()) as {
              telemetry?: AssetTelemetry | null;
              analysis?: AIAnalysisResult | null;
              live_price?: number;
              change_24h?: number;
            };
            if (briefData.telemetry && !cached?.telemetry) {
              briefTelemetry = briefData.telemetry;
              setTelemetry(briefData.telemetry);
            }
            if (briefData.analysis) {
              briefAnalysis = briefData.analysis;
              setAnalysis(briefData.analysis);
            }
            if (briefData.live_price && briefData.live_price > 0 && !(asset.current_price > 0)) {
              setLivePrice(briefData.live_price);
              if (typeof briefData.change_24h === 'number') setLiveChange(briefData.change_24h);
            }
            if (briefData.analysis || briefData.telemetry) {
              setLoading(false);
            }
          }
        } catch {
          // Non-fatal: fall through to full deep fetch below
        }

        if (cancelled) return;

        // Phase 2: Background deep prefetch (SEC EDGAR, 750D Forecast, TradingView, RSS, L2/Futures, AI summary)
        setDeepLoading(true);
        const [hist30, telRes] = await Promise.all([
          fetchChartHistoryDedup(assetId, assetType, 30),
          cached?.telemetry
            ? Promise.resolve(null)
            : fetch(
                `/api/asset/${encodeURIComponent(assetId)}/telemetry?asset_type=${encodeURIComponent(
                  assetType
                )}&name=${encodeURIComponent(asset.name)}&ticker=${encodeURIComponent(ticker)}`
              ),
        ]);

        let nextTelemetry: AssetTelemetry | null = cached?.telemetry ?? briefTelemetry;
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
          if (!briefAnalysis) {
            const errBody = await aiRes.json().catch(() => ({}));
            setError(errBody.detail || 'Analiza trenutno nije dostupna');
          }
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
        if (!cancelled) {
          setLoading(false);
          setDeepLoading(false);
        }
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

  function handleTrack() {
    if (isNonSwing) {
      onShowToast(
        isStablecoin
          ? 'Stablecoin parovi nisu namenjeni swing praćenju u Trackeru.'
          : 'Tokenizovani RWA instrumenti nisu namenjeni swing praćenju u Trackeru.',
        true
      );
      return;
    }
    setTradePlanOpen(true);
  }

  async function handleSaveTradePlan(plan: TradePlanPayload) {
    setTracking(true);
    try {
      const payload = {
        asset_id: assetId,
        asset_name: asset.name || 'Nepoznato',
        ticker,
        asset_type: assetType,
        current_price: plan.current_price,
        expected_price_7d: plan.target_price || expPrice,
        bull_case: plan.target_price_2 > 0 ? plan.target_price_2 : bullPrice,
        bear_case: plan.stop_loss || bearPrice,
        stop_loss: plan.stop_loss,
        target_price: plan.target_price,
        target_price_2: plan.target_price_2,
        risk_reward: plan.risk_reward,
        stance: plan.stance,
        model_confidence: Number(forecast.confidence || 65),
        strategy_label: plan.strategy_label,
        position_size_pct: plan.position_size_pct,
        position_size_usd: plan.position_size_usd,
        notes: plan.notes,
        position_status: 'OPEN' as const,
        exit_price: 0,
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
        onShowToast(`${asset.name} i paper trade plan su sačuvani u Tracker!`);
        onTrackedChange();
      } else {
        const err = await res.json().catch(() => ({}));
        const msg = err.detail || 'Instrument je već u Trackeru.';
        onShowToast(msg, true);
        throw new Error(msg);
      }
    } finally {
      setTracking(false);
    }
  }

  const stanceVal = (analysis?.market_outlook || analysis?.stance || 'NEUTRAL').toUpperCase();
  const stanceColor = stanceVal.includes('BULL')
    ? 'text-green-400'
    : stanceVal.includes('BEAR')
      ? 'text-red-400'
      : 'text-slate-300';

  const recVal = (analysis?.trade_action || analysis?.recommendation || 'HOLD').toUpperCase();
  const recColor = recVal.includes('BUY')
    ? 'text-green-400 bg-green-400/10 border-green-400/20'
    : recVal.includes('SELL')
      ? 'text-red-400 bg-red-400/10 border-red-400/20'
      : 'text-amber-400 bg-amber-400/10 border-amber-400/20';

  const ind = telemetry?.indicators || {};
  const rsi = typeof ind.RSI_14 === 'number' ? ind.RSI_14 : null;
  const rsi5d = typeof ind.RSI_5d_change === 'number' ? ind.RSI_5d_change : null;
  const sma20 = typeof ind.SMA_20 === 'number' ? ind.SMA_20 : null;
  const sma50 = typeof ind.SMA_50 === 'number' ? ind.SMA_50 : null;
  const sma200 = typeof ind.SMA_200 === 'number' ? ind.SMA_200 : null;
  const sma50Slope = typeof ind.SMA_50_slope_pct === 'number' ? ind.SMA_50_slope_pct : null;
  const sma200Slope = typeof ind.SMA_200_slope_pct === 'number' ? ind.SMA_200_slope_pct : null;
  const distSma200 = typeof ind.Dist_SMA200_pct === 'number' ? ind.Dist_SMA200_pct : null;
  const adx14 = typeof ind.ADX_14 === 'number' ? ind.ADX_14 : null;
  const plusDi = typeof ind.Plus_DI_14 === 'number' ? ind.Plus_DI_14 : null;
  const minusDi = typeof ind.Minus_DI_14 === 'number' ? ind.Minus_DI_14 : null;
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
  const isStablecoin = Boolean(
    analysis?.is_stablecoin || telemetry?.is_stablecoin || trendRegime === 'STABLECOIN'
  );
  const isTokenizedRwa = Boolean(
    !isStablecoin &&
      (analysis?.is_tokenized_rwa ||
        telemetry?.is_tokenized_rwa ||
        trendRegime === 'TOKENIZED_RWA' ||
        isTokenizedRwaAsset(assetId, ticker, asset.name, assetType))
  );
  const isNonSwing = isStablecoin || isTokenizedRwa;
  const assetProfile = resolveAssetClassProfile({
    assetType,
    ticker,
    id: assetId,
    name: asset.name,
    isStablecoin,
  });
  const etfProfile = analysis?.etf_profile || telemetry?.etf_profile || assetProfile.etfProfile;
  const futuresContract =
    analysis?.futures_contract || telemetry?.futures_contract || assetProfile.futuresContract;
  const indexProxyHint =
    analysis?.index_proxy_hint || telemetry?.index_proxy_hint || assetProfile.indexProxyHint;
  const isIndexAsset = assetProfile.key === 'INDEX';
  const isCommodityFutures = assetProfile.key === 'COMMODITY_FUTURES' && Boolean(futuresContract);
  const stableMetrics = analysis?.stablecoin_metrics || telemetry?.stablecoin_metrics || null;
  const macdHistDir = analysis?.macd_hist_direction || telemetry?.macd_hist_direction;
  const divergence = analysis?.divergence || telemetry?.divergence;
  const momentumConf = analysis?.momentum_confirmation || telemetry?.momentum_confirmation;
  const dataQuality = analysis?.data_quality || telemetry?.data_quality || null;
  const marketStructure = analysis?.market_structure || telemetry?.market_structure || null;
  const secFundamentals = analysis?.sec_fundamentals || telemetry?.sec_fundamentals || null;
  const setupStatus =
    analysis?.setup_status ||
    (dataQuality?.status === 'INSUFFICIENT_DATA' ? 'INSUFFICIENT_DATA' : undefined);
  const setupQuality = analysis?.setup_quality || tradeSetup?.setup_quality;
  const rvol = analysis?.rvol ?? telemetry?.rvol ?? null;
  const obvTrend = analysis?.obv_trend || telemetry?.obv_trend;
  const relStrength = analysis?.relative_strength || telemetry?.relative_strength || null;
  const macroContext = analysis?.macro_context || telemetry?.macro_context || null;
  const l2Zones = analysis?.l2_zones || telemetry?.l2_zones || null;
  const futures = analysis?.futures || telemetry?.futures || null;
  const optionsContext = analysis?.options_context || telemetry?.options_context || null;
  const earningsAlert = Boolean(analysis?.earnings_alert || telemetry?.earnings_alert);
  const earningsHeadline = analysis?.earnings_headline || telemetry?.earnings_headline;
  const signalExplanation = analysis?.signal_explanation || telemetry?.signal_explanation || null;
  const portfolioActionNote =
    analysis?.portfolio_action ||
    derivePortfolioActionNote({
      assetClassKey: assetProfile.key,
      tradeAction: recVal,
      setupStatus,
      indexProxyHint,
    });
  const tvUrl = buildTradingViewUrl(ticker, assetType, assetId);
  const externalLinks = buildExternalResearchLinks(ticker, assetType, assetId);
  const tvConsensus = analysis?.tradingview_consensus || telemetry?.tradingview_consensus || null;
  const showMixedTvNote =
    !isNonSwing &&
    (trendRegime === 'RANGE' || trendRegime === 'TRANSITION' || Boolean(tradeSetup?.entry_caution));
  const forecastEngine = telemetry?.forecast_engine ?? null;

  // Risk & Position Sizing math (MIN of Risk-Based and 25% portfolio concentration cap)
  const MAX_EXPOSURE_CAP_PCT = 25;
  const capital = Math.max(0, Number.parseFloat(capitalInput) || 0);
  const riskUsd = capital * (riskPct / 100);
  const stopDist = tradeSetup ? Math.abs(tradeSetup.entry_ref - tradeSetup.stop_loss) : 0;
  const rewardDist = tradeSetup ? Math.abs(tradeSetup.target_1 - tradeSetup.entry_ref) : 0;
  const entryRefVal = tradeSetup?.entry_ref ?? 0;
  const riskBasedUnits = stopDist > 0 ? riskUsd / stopDist : 0;
  const riskBasedNotional = riskBasedUnits * entryRefVal;
  const riskBasedPct = capital > 0 ? (riskBasedNotional / capital) * 100 : 0;
  const exposureCapUsd = capital * (MAX_EXPOSURE_CAP_PCT / 100);
  const isExposureCapped = capital > 0 && riskBasedNotional > exposureCapUsd;
  const targetNotional = isExposureCapped ? exposureCapUsd : riskBasedNotional;
  const rawPosUnits = entryRefVal > 0 ? targetNotional / entryRefVal : 0;
  const posUnits = assetType === 'stock' ? Math.floor(rawPosUnits) : rawPosUnits;
  const posNotional = tradeSetup ? posUnits * tradeSetup.entry_ref : 0;
  const posAllocPct = capital > 0 ? (posNotional / capital) * 100 : 0;
  const actualRiskUsd = posUnits * stopDist;
  const actualRiskPct = capital > 0 ? (actualRiskUsd / capital) * 100 : 0;
  const potentialProfitUsd = posUnits * rewardDist;
  const futuresRiskEval =
    isCommodityFutures && futuresContract && tradeSetup
      ? evaluateFuturesContractRisk({
          contract: futuresContract,
          currentPrice,
          stopLoss: tradeSetup.stop_loss,
          capitalUsd: capital,
          riskPct,
        })
      : null;

  const guideContext: GuideLiveContext = {
    ticker,
    assetName: asset.name,
    assetType,
    currentPrice,
    indicators: ind,
    telemetry,
    trendRegime,
    momentumConf,
    divergence,
    macdHistDir,
    rvol,
    obvTrend,
    marketStructure,
    relStrength,
    macroContext,
    l2Zones,
    futures,
  };

  return (
    <div className="space-y-4 pb-8">
      {/* Daily Move Banner */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-[#131720] border border-white/[0.08]">
        <div className="flex items-center gap-2 text-xs text-slate-200 min-w-0">
          <Sparkles className="w-4 h-4 text-blue-400 shrink-0" />
          <span className="line-clamp-2 sm:truncate">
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
              <div className="text-slate-300 line-clamp-2 sm:truncate">{earningsHeadline}</div>
            )}
          </div>
        </div>
      )}

      {/* Data Quality / Freshness Warning Banner */}
      {dataQuality && (dataQuality.status !== 'VERIFIED' || dataQuality.stale_market_note) && (
        <div
          className={`flex items-start gap-2.5 px-3.5 py-2.5 rounded-xl border text-xs ${
            dataQuality.status === 'INSUFFICIENT_DATA'
              ? 'bg-red-500/10 border-red-500/25 text-red-200'
              : 'bg-amber-400/5 border-amber-400/25 text-amber-200'
          }`}
        >
          <AlertTriangle
            className={`w-4 h-4 shrink-0 mt-0.5 ${
              dataQuality.status === 'INSUFFICIENT_DATA' ? 'text-red-400' : 'text-amber-400'
            }`}
          />
          <div className="space-y-0.5 min-w-0">
            <div className="font-semibold">
              {dataQuality.status === 'INSUFFICIENT_DATA'
                ? `INSUFFICIENT_DATA — Nedostaju podaci (${dataQuality.bars_count}/${dataQuality.min_bars_required} barova)`
                : 'Napomena o svežini tržišne sesije'}
            </div>
            <div className="text-slate-300">
              {dataQuality.stale_market_note ||
                `Nedostajuća polja: ${dataQuality.missing_fields.join(', ') || 'OHLCV istorija'}`}
            </div>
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
              {ticker} · {assetProfile.badgeLabel || (assetType === 'stock' && isEtfAsset(ticker, asset.name, assetType) ? 'ETF' : ASSET_TYPE_LABELS[assetType] || assetType.toUpperCase())}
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
            <h1 className="text-xl sm:text-2xl font-bold text-white truncate">{asset.name || ticker}</h1>
          </div>

          <div className="flex flex-wrap items-baseline gap-2.5 sm:gap-3 pt-0.5">
            <span className="text-2xl sm:text-3xl font-bold text-white font-mono tabular-nums">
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
                    trendRegime === 'STRONG_UPTREND' || trendRegime === 'UPTREND'
                      ? 'text-green-400'
                      : trendRegime === 'STRONG_DOWNTREND' || trendRegime === 'DOWNTREND'
                        ? 'text-red-400'
                        : 'text-amber-400'
                  }
                >
                  {trendRegime}
                </strong>
                {adx14 !== null && (
                  <>
                    {' · '}ADX <strong className="text-slate-200">{adx14.toFixed(1)}</strong>
                  </>
                )}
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
          {dataQuality && (
            <div className="text-[11px] font-mono text-slate-400 flex flex-wrap items-center gap-2">
              <span
                className={
                  dataQuality.status === 'VERIFIED'
                    ? 'text-emerald-400 font-semibold'
                    : dataQuality.status === 'STALE'
                      ? 'text-amber-400 font-semibold'
                      : 'text-red-400 font-semibold'
                }
              >
                {dataQuality.status}
              </span>
              <span>·</span>
              <span>As-of: {dataQuality.as_of_label}</span>
              <span>·</span>
              <span>Sesija: {dataQuality.session}</span>
              <span>·</span>
              <span>
                {dataQuality.bars_count}D ({dataQuality.source})
              </span>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 w-full xl:w-auto">
          <a
            href={tvUrl}
            target="_blank"
            rel="noopener noreferrer"
            title="Otvori interaktivni grafikon na TradingView-u u novom tabu"
            className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 sm:py-2 rounded-lg border border-white/[0.1] bg-[#131720] hover:bg-white/[0.06] text-slate-200 text-xs font-semibold whitespace-nowrap transition-colors"
          >
            <ExternalLink className="w-3.5 h-3.5 text-blue-400" />
            <span>TradingView</span>
          </a>

          <a
            href={RTH_ANALYZER_URL}
            target="_blank"
            rel="noopener noreferrer"
            title="Otvori RTH Analyzer (Market Profile / VAH / VAL / POC) u novom tabu"
            className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 sm:py-2 rounded-lg border border-white/[0.1] bg-[#131720] hover:bg-white/[0.06] text-slate-200 text-xs font-semibold whitespace-nowrap transition-colors"
          >
            <ExternalLink className="w-3.5 h-3.5 text-emerald-400" />
            <span>RTH Analyzer</span>
          </a>

          <div ref={extMenuRef} className="relative">
            <button
              type="button"
              onClick={() => setExtMenuOpen((v) => !v)}
              aria-expanded={extMenuOpen}
              aria-haspopup="menu"
              title="Dodatni eksterni alati za istraživanje instrumenta"
              className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 sm:py-2 rounded-lg border border-white/[0.1] bg-[#131720] hover:bg-white/[0.06] text-slate-200 text-xs font-semibold whitespace-nowrap transition-colors"
            >
              <Globe className="w-3.5 h-3.5 text-slate-400" />
              <span>Spoljni linkovi</span>
              <ChevronDown
                className={`w-3.5 h-3.5 text-slate-400 transition-transform ${extMenuOpen ? 'rotate-180' : ''}`}
              />
            </button>

            {extMenuOpen && (
              <div
                role="menu"
                className="absolute left-0 md:left-auto md:right-0 mt-1.5 w-64 max-w-[calc(100vw-1.5rem)] rounded-xl border border-white/[0.12] bg-[#151a24] shadow-2xl py-1.5 z-50"
              >
                {externalLinks.map((item) => (
                  <a
                    key={item.id}
                    role="menuitem"
                    href={item.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => setExtMenuOpen(false)}
                    className="flex items-center justify-between gap-2 px-3 py-2 hover:bg-white/[0.06] transition-colors"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-100">{item.label}</div>
                      <div className="text-[11px] text-slate-400 truncate">{item.subtitle}</div>
                    </div>
                    <ExternalLink className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  </a>
                ))}
              </div>
            )}
          </div>

          {!isNonSwing && tradeSetup && (
            <button
              type="button"
              onClick={() => {
                const summaryLine = `${ticker} (${tradeSetup.direction} · ${recVal}) | Cena: ${fmtPrice(
                  currentPrice
                )} | Entry: ${fmtPrice(tradeSetup.entry_low)}–${fmtPrice(
                  tradeSetup.entry_high
                )} | SL: ${fmtPrice(tradeSetup.stop_loss)} | T1: ${fmtPrice(
                  tradeSetup.target_1
                )} | T2: ${fmtPrice(tradeSetup.target_2)} | R:R 1:${tradeSetup.risk_reward.toFixed(2)}`;
                if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
                  void navigator.clipboard
                    .writeText(summaryLine)
                    .then(() => onShowToast('Nivoi kopirani u clipboard!'))
                    .catch(() => onShowToast('Kopiranje nije uspelo.', true));
                }
              }}
              title="Kopiraj Entry, Stop-Loss i Target nivoe u clipboard za brz unos na berzi"
              className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 sm:py-2 rounded-lg border border-white/[0.1] bg-[#131720] hover:bg-white/[0.06] text-slate-200 text-xs font-semibold whitespace-nowrap transition-colors"
            >
              <Copy className="w-3.5 h-3.5 text-slate-400" />
              <span>Kopiraj nivoe</span>
            </button>
          )}

          <button
            type="button"
            disabled={savingReport}
            onClick={async () => {
              if (savingReport) return;
              setSavingReport(true);
              try {
                const res = await fetch('/api/analysis/run', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({
                    instrument_name: asset.name || ticker,
                    asset_type: assetType,
                    ticker,
                    save: true,
                    force: false,
                  }),
                });
                if (res.ok) {
                  const data = (await res.json()) as {
                    saved_report?: FullReport;
                    instrument_name?: string;
                    asset_type?: string;
                    ticker?: string;
                    current_price?: number;
                    report?: string;
                    ai_provider?: string;
                  };
                  if (data.saved_report) {
                    upsertLocalReport(data.saved_report);
                  } else if (data.report) {
                    upsertLocalReport({
                      id: Date.now(),
                      instrument_name: data.instrument_name || asset.name || ticker,
                      asset_type: data.asset_type || assetType,
                      ticker: data.ticker || ticker,
                      current_price: Number(data.current_price || currentPrice),
                      ai_provider: data.ai_provider || 'quantitative-engine',
                      report_text: data.report,
                      preview: data.report.slice(0, 200),
                      created_at: new Date().toISOString().slice(0, 16).replace('T', ' '),
                    });
                  }
                  onShowToast(`Izveštaj za ${ticker} je sačuvan u tabu Izveštaji!`);
                } else {
                  const err = await res.json().catch(() => ({}));
                  onShowToast(err.detail || 'Greška pri generisanju izveštaja.', true);
                }
              } catch {
                onShowToast('Mrežna greška pri čuvanju izveštaja.', true);
              } finally {
                setSavingReport(false);
              }
            }}
            title="Generiši i sačuvaj puni Markdown izveštaj u tabu Izveštaji"
            className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 sm:py-2 rounded-lg border border-white/[0.1] bg-[#131720] hover:bg-white/[0.06] disabled:opacity-50 text-slate-200 text-xs font-semibold whitespace-nowrap transition-colors"
          >
            <FileText className="w-3.5 h-3.5 text-slate-400" />
            <span>{savingReport ? 'Čuvam...' : 'Izveštaj'}</span>
          </button>

          {deepLoading && (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-blue-500/10 border border-blue-400/20 text-[11px] font-medium text-blue-300">
              <span className="w-3 h-3 border-2 border-blue-400 border-t-transparent rounded-full animate-spin" />
              <span>Dublji kontekst...</span>
            </span>
          )}

          <button
            type="button"
            disabled={refreshing || loading}
            onClick={() => void handleForceRefresh()}
            title="Prisilno osveži živu cenu, indikatore, vesti i AI swing analizu (keš važi 7 min)"
            className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 sm:py-2 rounded-lg border border-white/[0.1] bg-[#131720] hover:bg-white/[0.06] disabled:opacity-50 text-slate-200 text-xs font-semibold whitespace-nowrap transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin text-blue-400' : ''}`} />
            <span>{refreshing ? 'Osvežavanje...' : 'Osveži podatke'}</span>
          </button>

          <button
            type="button"
            disabled={tracking || loading || refreshing || isNonSwing}
            onClick={handleTrack}
            title={
              isStablecoin
                ? 'Stablecoin parovi nisu namenjeni swing praćenju u Trackeru'
                : isTokenizedRwa
                  ? 'Tokenizovani RWA instrumenti nisu namenjeni swing praćenju u Trackeru'
                  : isIndexAsset
                    ? 'Sačuvaj teorijske indeksne nivoe u Trackeru'
                    : 'Sačuvaj trenutni swing setup u Trackeru'
            }
            className="inline-flex items-center gap-1.5 px-3.5 sm:px-4 py-1.5 sm:py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-xs font-semibold whitespace-nowrap transition-colors"
          >
            <Plus className="w-4 h-4" />
            <span>
              {isStablecoin
                ? 'Stablecoin (Bez trackera)'
                : isTokenizedRwa
                  ? 'RWA (Bez trackera)'
                  : isIndexAsset
                    ? 'Zaprati teorijske nivoe'
                    : 'Zaprati u Trackeru'}
            </span>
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
      <div className="border-b border-white/[0.08] flex items-center justify-between gap-4 overflow-x-auto">
        <div className="flex items-center gap-6 shrink-0">
          {(
            [
              { key: 'overview', label: 'Swing Pregled' },
              {
                key: 'indicators',
                label:
                  assetType === 'crypto'
                    ? 'Indikatori & L2'
                    : assetType === 'stock'
                      ? 'Indikatori & Fundamenti'
                      : 'Indikatori & Makro',
              },
              { key: 'news', label: 'Vesti & Polymarket' },
              { key: 'forecast', label: 'Forecast' },
            ] as const
          ).map(({ key, label }) => {
            const active = activeSubTab === key;
            return (
              <button
                key={key}
                type="button"
                onClick={() => setActiveSubTab(key)}
                className={`pb-2.5 text-xs font-semibold border-b-2 transition-colors whitespace-nowrap shrink-0 ${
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

        <div className="flex items-center gap-3 pb-2 shrink-0">
          <button
            type="button"
            onClick={jumpToMarketGuide}
            className="text-[11px] font-medium text-blue-400 hover:text-blue-300 whitespace-nowrap shrink-0 transition-colors"
            title="Skoči na 3-nivoa Market Intelligence vodič i 5 pitanja"
          >
            5 pitanja &amp; Scenariji
          </button>
          <span className="text-slate-700" aria-hidden="true">·</span>
          <button
            type="button"
            onClick={() => setAppGuideOpen(true)}
            className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-400 hover:text-white whitespace-nowrap shrink-0 transition-colors"
            title="Vodič za korišćenje Market Pulse aplikacije"
          >
            <BookOpen className="w-3.5 h-3.5" />
            <span>Vodič</span>
          </button>
        </div>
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
              {/* Stablecoin Peg Card OR Swing Trade Setup + Strategies + Position Size Calculator */}
              {isStablecoin ? (
                <div className="lg:col-span-2 p-4 rounded-xl bg-[#131720] border border-cyan-500/20 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs font-semibold text-white">
                      <Crosshair className="w-4 h-4 text-cyan-400" />
                      <span>Stablecoin Peg &amp; Depeg Analiza ($1.00)</span>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded text-[11px] font-mono font-bold ${
                        stableMetrics?.peg_status === 'PEGGED'
                          ? 'bg-cyan-400/10 text-cyan-300'
                          : 'bg-amber-400/10 text-amber-300'
                      }`}
                    >
                      {stableMetrics?.peg_status || 'PEGGED'}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 tabular-nums">
                    <div className="p-2.5 rounded-lg bg-[#0d1016] border border-white/[0.06]">
                      <div className="text-[11px] text-slate-400">Ciljni Peg</div>
                      <div className="text-xs font-mono font-bold text-white mt-0.5">$1.0000</div>
                    </div>
                    <div className="p-2.5 rounded-lg bg-[#0d1016] border border-white/[0.06]">
                      <div className="text-[11px] text-slate-400">Odstupanje od $1.00</div>
                      <div className="text-xs font-mono font-bold text-cyan-300 mt-0.5">
                        {stableMetrics
                          ? `${stableMetrics.peg_deviation_pct >= 0 ? '+' : ''}${stableMetrics.peg_deviation_pct}%`
                          : '0.000%'}
                      </div>
                    </div>
                    <div className="p-2.5 rounded-lg bg-[#0d1016] border border-white/[0.06]">
                      <div className="text-[11px] text-slate-400">Normalna Peg Zona</div>
                      <div className="text-xs font-mono font-bold text-white mt-0.5">$0.9970 – $1.0030</div>
                    </div>
                    <div className="p-2.5 rounded-lg bg-[#0d1016] border border-white/[0.06]">
                      <div className="text-[11px] text-slate-400">24h Likvidnost</div>
                      <div className="text-xs font-mono font-bold text-white mt-0.5">
                        {stableMetrics && stableMetrics.volume_24h_usd > 0
                          ? fmtCompactUsd(stableMetrics.volume_24h_usd)
                          : typeof asset.volume_24h === 'number' && asset.volume_24h > 0
                            ? fmtCompactUsd(asset.volume_24h)
                            : 'N/A'}
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs tabular-nums">
                    <div className="p-2.5 rounded-lg bg-cyan-400/5 border border-cyan-400/20 flex items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold text-cyan-300">Rano upozorenje</span>
                      <span className="font-mono font-bold text-white">&lt;$0.9950 / &gt;$1.0050</span>
                    </div>
                    <div className="p-2.5 rounded-lg bg-red-400/5 border border-red-400/20 flex items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold text-red-400">Depeg rizik prag</span>
                      <span className="font-mono font-bold text-white">&lt;$0.9900</span>
                    </div>
                  </div>

                  <p className="text-xs text-slate-300 leading-relaxed">
                    {stableMetrics?.issuer_risk_note ||
                      'Stablecoin vezan za $1.00 — directional swing BUY/SELL signali, procene verovatnoće i R:R odnosi nisu primenljivi.'}
                  </p>
                </div>
              ) : isTokenizedRwa ? (
                <div className="lg:col-span-2 p-4 rounded-xl bg-[#131720] border border-indigo-400/25 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs font-semibold text-white">
                      <Crosshair className="w-4 h-4 text-indigo-400" />
                      <span>Tokenizovani RWA / Kreditni Instrument ({ticker})</span>
                    </div>
                    <span className="px-2 py-0.5 rounded text-[11px] font-mono font-bold bg-indigo-400/10 text-indigo-300">
                      TOKENIZED_RWA · HOLD
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 tabular-nums text-xs">
                    <div className="p-2.5 rounded-lg bg-[#0d1016] border border-white/[0.06]">
                      <div className="text-[11px] text-slate-400">Referentna cena</div>
                      <div className="font-mono font-bold text-white mt-0.5">{fmtPrice(currentPrice)}</div>
                    </div>
                    <div className="p-2.5 rounded-lg bg-[#0d1016] border border-white/[0.06]">
                      <div className="text-[11px] text-slate-400">24h Sekundarni Obim</div>
                      <div className="font-mono font-bold text-white mt-0.5">
                        {typeof asset.volume_24h === 'number' && asset.volume_24h > 0
                          ? fmtCompactUsd(asset.volume_24h)
                          : 'Ograničena likvidnost'}
                      </div>
                    </div>
                    <div className="p-2.5 rounded-lg bg-[#0d1016] border border-white/[0.06]">
                      <div className="text-[11px] text-slate-400">Swing signali &amp; Forecast</div>
                      <div className="font-mono font-bold text-indigo-300 mt-0.5">Isključeno (N/A)</div>
                    </div>
                  </div>
                  <p className="text-xs text-slate-300 leading-relaxed">
                    Ovaj instrument pripada tokenizovanim kreditnim / RWA sredstvima — smerni swing BUY/SELL/SHORT signali, Target 1/2 nivoi i R:R odnosi su namerno onemogućeni. Pratiti uslove otkupa i sekundarnu likvidnost kod izdavaoca.
                  </p>
                </div>
              ) : (
                tradeSetup && (
                  <div className="lg:col-span-2 p-4 rounded-xl bg-[#131720] border border-white/[0.08] space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-xs font-semibold text-white">
                        <Crosshair className="w-4 h-4 text-blue-400" />
                        <span>
                          {isIndexAsset ? 'Teorijski Indeksni Scenario' : 'Swing Trade Plan'} (
                          {tradeSetup.horizon || assetProfile.swingHorizonLabel})
                        </span>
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
                          title="Indikativni R:R sa trenutne cene naspram Neto R:R (uračunat procenjeni slippage); za uslovni R:R vidi Pullback i Breakout grane ispod."
                          className={`font-bold text-xs font-mono ${
                            tradeSetup.direction === 'LONG'
                              ? 'text-green-400'
                              : tradeSetup.direction === 'SHORT'
                                ? 'text-red-400'
                                : 'text-amber-400'
                          }`}
                        >
                          {isIndexAsset ? `Teorijski ${tradeSetup.direction}` : tradeSetup.direction} · Ind. R:R 1:
                          {tradeSetup.risk_reward}
                          {typeof tradeSetup.net_risk_reward === 'number' && (
                            <span className="text-slate-400 font-normal">
                              {' '}
                              (Neto 1:{tradeSetup.net_risk_reward})
                            </span>
                          )}
                        </span>
                        {setupQuality && (
                          <span className="text-[11px] font-mono text-slate-400">
                            · {setupQuality}
                          </span>
                        )}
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
                        <div className="text-[11px] text-slate-400">Referentna zona</div>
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

                    {(() => {
                      const levelVals = [
                        tradeSetup.stop_loss,
                        tradeSetup.entry_low,
                        tradeSetup.entry_high,
                        tradeSetup.target_1,
                        tradeSetup.target_2,
                      ].filter((v) => Number.isFinite(v) && v > 0);
                      if (currentPrice > 0) levelVals.push(currentPrice);
                      if (levelVals.length < 2) return null;
                      const minL = Math.min(...levelVals);
                      const maxL = Math.max(...levelVals);
                      const spanL = Math.max(maxL - minL, Math.abs(maxL) * 0.005, 1e-6);
                      const toX = (v: number) => 4 + Math.max(0, Math.min(1, (v - minL) / spanL)) * 92;
                      const slX = toX(tradeSetup.stop_loss);
                      const eLowX = toX(Math.min(tradeSetup.entry_low, tradeSetup.entry_high));
                      const eHighX = toX(Math.max(tradeSetup.entry_low, tradeSetup.entry_high));
                      const eMidX = (eLowX + eHighX) / 2;
                      const t1X = toX(tradeSetup.target_1);
                      const t2X = toX(tradeSetup.target_2);
                      const curX = currentPrice > 0 ? toX(currentPrice) : null;
                      return (
                        <div className="px-3 py-2 rounded-lg bg-[#0d1016] border border-white/[0.06] space-y-1.5">
                          <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-slate-400">
                            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                              <span className="inline-flex items-center gap-1">
                                <span className="inline-block w-1.5 h-2.5 rounded-xs bg-red-400" />
                                SL
                              </span>
                              <span className="inline-flex items-center gap-1">
                                <span className="inline-block w-3 h-1.5 rounded-sm bg-blue-400/50 border border-blue-400/80" />
                                Zona ulaza
                              </span>
                              {curX !== null && (
                                <span className="inline-flex items-center gap-1">
                                  <span className="inline-block w-2 h-2 rounded-full bg-white" />
                                  Trenutna ({fmtPrice(currentPrice)})
                                </span>
                              )}
                              <span className="inline-flex items-center gap-1">
                                <span className="inline-block w-1.5 h-2.5 rounded-xs bg-green-400" />
                                T1
                              </span>
                              <span className="inline-flex items-center gap-1">
                                <span className="inline-block w-1.5 h-2.5 rounded-xs bg-emerald-300" />
                                T2
                              </span>
                            </div>
                            <span className="text-slate-500">
                              {isIndexAsset
                                ? 'Teorijski nivoi (izvršenje preko proxy ETF/fjučersa)'
                                : 'Deterministički iz ATR(14) i strukture · Verovatnoća nije procenjena'}
                            </span>
                          </div>
                          <svg
                            viewBox="0 0 100 12"
                            className="w-full h-3 overflow-visible"
                            aria-label="Vizuelna skala Stop-Loss, referentne zone, trenutne cene, Target 1 i Target 2"
                          >
                            <line x1={4} y1={6} x2={96} y2={6} stroke="rgba(255,255,255,0.12)" strokeWidth={1.8} strokeLinecap="round" />
                            <line x1={slX} y1={6} x2={eMidX} y2={6} stroke="rgba(248,113,113,0.45)" strokeWidth={3.4} strokeLinecap="round" />
                            <line x1={eMidX} y1={6} x2={t2X} y2={6} stroke="rgba(74,222,128,0.35)" strokeWidth={3.4} strokeLinecap="round" />
                            <rect
                              x={eLowX}
                              y={3.2}
                              width={Math.max(eHighX - eLowX, 1.4)}
                              height={5.6}
                              rx={2}
                              fill="rgba(96,165,250,0.45)"
                              stroke="rgba(96,165,250,0.9)"
                              strokeWidth={0.6}
                            />
                            <line x1={slX} y1={1.5} x2={slX} y2={10.5} stroke="#f87171" strokeWidth={1.4} strokeLinecap="round" />
                            <line x1={t1X} y1={2} x2={t1X} y2={10} stroke="#4ade80" strokeWidth={1.3} strokeLinecap="round" />
                            <line x1={t2X} y1={1.5} x2={t2X} y2={10.5} stroke="#6ee7b7" strokeWidth={1.4} strokeLinecap="round" />
                            {curX !== null && (
                              <circle cx={curX} cy={6} r={2.2} fill="#ffffff" stroke="#0d1016" strokeWidth={0.7} />
                            )}
                          </svg>
                        </div>
                      );
                    })()}

                    {tradeSetup.entry_caution && (
                      <div className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-amber-400/5 border border-amber-400/25 text-[11px] text-amber-300">
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                        <span>
                          <strong>ENTRY_CAUTION:</strong>{' '}
                          {tradeSetup.entry_caution_reason ||
                            'Cena je preblizu nepotvrđenom strukturnom nivou (< 0.5×ATR). Preporučuje se WAIT.'}
                        </span>
                      </div>
                    )}

                    {tradeSetup.structural_blocker && (
                      <div className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-amber-400/5 border border-amber-400/20 text-[11px] text-amber-300 tabular-nums">
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                        <span>
                          Strukturna prepreka pre Target 1:{' '}
                          <strong className="font-mono">{tradeSetup.structural_blocker_label || '52W nivo'} ({fmtPrice(tradeSetup.structural_blocker)})</strong>
                          {typeof tradeSetup.structural_rr === 'number' && (
                            <> · R:R do prvog zida je <strong className="font-mono">1:{tradeSetup.structural_rr}</strong></>
                          )}
                        </span>
                      </div>
                    )}

                    {/* Separated Pullback vs Breakout Strategies (P0.3 & P0.4) */}
                    {(tradeSetup.pullback_strategy || tradeSetup.breakout_strategy) && (
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                        {[tradeSetup.pullback_strategy, tradeSetup.breakout_strategy]
                          .filter((s): s is NonNullable<typeof s> => Boolean(s))
                          .map((strat) => (
                            <div
                              key={strat.name}
                              className="p-3 rounded-lg bg-[#0d1016] border border-white/[0.07] space-y-1.5 text-xs"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="font-semibold text-white">{strat.label}</span>
                                <span
                                  className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-bold whitespace-nowrap ${
                                    strat.status === 'ACTIVE'
                                      ? 'bg-green-400/15 text-green-300'
                                      : strat.status === 'CONDITIONAL'
                                        ? 'bg-blue-400/15 text-blue-300'
                                        : 'bg-amber-400/10 text-amber-300'
                                  }`}
                                >
                                  {strat.status} · R:R 1:{strat.risk_reward}
                                </span>
                              </div>
                              <div className="text-[11px] text-slate-300">{strat.condition}</div>
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-3 gap-y-1 pt-1 text-[11px] font-mono tabular-nums text-slate-300">
                                <span>
                                  Ulaz: <strong className="text-white">{fmtPrice(strat.entry_low)}–{fmtPrice(strat.entry_high)}</strong>
                                </span>
                                <span>
                                  Stop: <strong className="text-red-300">{fmtPrice(strat.stop_loss)}</strong>
                                </span>
                                <span>
                                  TP1 / TP2: <strong className="text-green-300">{fmtPrice(strat.target_1)} / {fmtPrice(strat.target_2)}</strong>
                                </span>
                                <span>
                                  Neto R:R: <strong className="text-slate-200">1:{strat.net_risk_reward}</strong>
                                </span>
                                {typeof strat.position_size_pct === 'number' && (
                                  <span className="sm:col-span-2 text-slate-300">
                                    Pozicija:{' '}
                                    <strong className="text-white">{strat.position_size_pct}%</strong>
                                    {strat.is_exposure_capped && typeof strat.risk_based_size_pct === 'number' ? (
                                      <span className="text-slate-400">
                                        {' '}
                                        (cap {strat.exposure_cap_pct ?? 25}% vs risk-based {strat.risk_based_size_pct}% · ef. rizik{' '}
                                        {strat.effective_risk_pct ?? 'N/A'}%)
                                      </span>
                                    ) : (
                                      <span className="text-slate-400">
                                        {' '}
                                        (SL {strat.stop_distance_pct ?? 'N/A'}% · ef. rizik {strat.effective_risk_pct ?? 1.0}%)
                                      </span>
                                    )}
                                  </span>
                                )}
                              </div>
                              <div className="text-[11px] text-slate-400 pt-0.5">
                                <span className="text-slate-500">Invalidacija:</span> {strat.invalidation}
                              </div>
                            </div>
                          ))}
                      </div>
                    )}

                    {/* Interactive Position Size Calculator OR Index Proxy Execution Card */}
                    {isIndexAsset ? (
                      <div className="pt-2 border-t border-white/[0.06] space-y-1.5 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-semibold text-amber-300">
                            Indeks nije direktno trgovljiv — Proxy Izvršenje
                          </span>
                          <span className="font-mono text-[11px] text-slate-400">
                            Portfolio Sizing: N/A (koristiti proxy)
                          </span>
                        </div>
                        <p className="text-slate-300 leading-relaxed">
                          Preporučeni instrumenti za izvršenje: <strong className="text-white font-mono">{indexProxyHint}</strong>. Direktna alokacija u % portfolija računa se na ceni i Stop-Loss distanci proxy ETF-a ili fjučers ugovora, čiji se nivoi i troškovi razlikuju od spot indeksa.
                        </p>
                      </div>
                    ) : (
                      <div className="pt-2 border-t border-white/[0.06] space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
                          <span className="font-semibold text-slate-300">
                            Kalkulator veličine pozicije — bazni Swing Trade Plan
                          </span>
                          <span>Pullback i Breakout grane iznad imaju sopstveni Stop-Loss i % pozicije.</span>
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-3">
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
                            <span className="text-slate-400 ml-1">Maks. rizik:</span>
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

                          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs tabular-nums">
                            <div>
                              <span className="text-slate-400">
                                {isCommodityFutures ? 'Teorijski ekvivalent: ' : 'Nominalna izloženost: '}
                              </span>
                              <strong className="font-mono text-white">
                                {assetType === 'stock'
                                  ? `${posUnits} akc.`
                                  : `${posUnits < 1 ? posUnits.toFixed(4) : posUnits.toFixed(2)} ${ticker}`}
                              </strong>{' '}
                              <span className="text-slate-400 font-mono">
                                (${Math.round(posNotional).toLocaleString('en-US')} · {posAllocPct.toFixed(1)}%)
                              </span>
                            </div>
                            <div>
                              <span className="text-slate-400">Planirani rizik (SL): </span>
                              <strong className="font-mono text-red-400">
                                ${actualRiskUsd.toFixed(0)} ({actualRiskPct.toFixed(2)}%)
                              </strong>
                            </div>
                            <div>
                              <span className="text-slate-400">Potencijal (TP1): </span>
                              <strong className="font-mono text-green-400">+${potentialProfitUsd.toFixed(0)}</strong>
                            </div>
                          </div>
                        </div>
                        <div className="text-[11px] text-slate-400 tabular-nums flex flex-wrap items-center gap-x-3 gap-y-0.5">
                          <span>
                            Risk-Based ({riskPct}% rizika):{' '}
                            <strong className="font-mono text-slate-300">
                              ${Math.round(riskBasedNotional).toLocaleString('en-US')} ({riskBasedPct.toFixed(1)}%)
                            </strong>
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>
                            Limit koncentracije ({MAX_EXPOSURE_CAP_PCT}%):{' '}
                            <strong className="font-mono text-slate-300">
                              ${Math.round(exposureCapUsd).toLocaleString('en-US')}
                            </strong>
                          </span>
                          {isExposureCapped && (
                            <span className="text-amber-300">
                              · Primenjen limit od {MAX_EXPOSURE_CAP_PCT}% (planirani SL rizik {actualRiskPct.toFixed(2)}% umesto {riskPct}%)
                            </span>
                          )}
                        </div>
                        {isCommodityFutures && futuresContract && futuresRiskEval && (
                          <div className="p-2.5 rounded-lg bg-[#0d1016] border border-amber-400/20 text-[11px] space-y-1 tabular-nums">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="font-semibold text-amber-300">
                                Izvršivost Futures Ugovora ({futuresContract.series_label})
                              </span>
                              <span className="font-mono text-slate-300">
                                1 ugovor = {futuresContract.contract_size.toLocaleString('en-US')} {futuresContract.contract_unit} · Nominala ~${Math.round(futuresRiskEval.one_contract_notional_usd).toLocaleString('en-US')}
                              </span>
                            </div>
                            <div className="text-slate-300 flex flex-wrap items-center gap-x-3 gap-y-0.5">
                              <span>
                                1-ugovor SL rizik:{' '}
                                <strong className={futuresRiskEval.exceeds_risk_budget ? 'text-red-400 font-mono' : 'text-emerald-400 font-mono'}>
                                  ~${Math.round(futuresRiskEval.risk_per_contract_usd).toLocaleString('en-US')}
                                </strong>
                              </span>
                              <span>·</span>
                              <span>
                                Tvoj {riskPct}% budžet:{' '}
                                <strong className="text-white font-mono">
                                  ${Math.round(futuresRiskEval.allowed_risk_usd).toLocaleString('en-US')}
                                </strong>
                              </span>
                              <span>·</span>
                              <span>
                                Izvršivo ugovora:{' '}
                                <strong className="text-white font-mono">{futuresRiskEval.executable_contracts}</strong>
                              </span>
                            </div>
                            {futuresRiskEval.warning_note && (
                              <div className="text-amber-300/95 leading-snug">
                                ⚠️ {futuresRiskEval.warning_note}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )
              )}

              {/* Stance & Summary */}
              <div className="lg:col-span-2 p-4 rounded-xl bg-[#131720] border border-white/[0.08] space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="text-slate-400 font-medium">
                    {isIndexAsset ? 'Market Bias (Indeks)' : 'Market Bias (Outlook)'}
                  </span>
                  <div className="flex items-center gap-2">
                    <span className={`font-bold ${stanceColor}`}>{stanceVal}</span>
                    {setupStatus && (
                      <span
                        title="CONFIRMED = svi uslovi ulaza su potvrđeni; CONDITIONAL = scenario čeka ispunjenje Pullback/Breakout uslova."
                        className="text-[11px] font-mono text-slate-400"
                      >
                        · Setup: {setupStatus}
                      </span>
                    )}
                  </div>
                </div>
                <div className="h-px bg-white/[0.07]" />
                <p className="text-xs text-slate-300 leading-relaxed">{analysis.summary || ''}</p>
                {signalExplanation && (
                  <div className="space-y-1.5 pt-2 border-t border-white/[0.06] text-[11px] leading-relaxed">
                    <div>
                      <span className="text-slate-400 font-semibold">Zašto ovaj signal: </span>
                      <span className="text-slate-200">{signalExplanation.why_signal}</span>
                    </div>
                    <div>
                      <span className="text-slate-400 font-semibold">Šta menja preporuku: </span>
                      <span className="text-slate-200">{signalExplanation.what_changes}</span>
                    </div>
                    <div>
                      <span className="text-slate-400 font-semibold">Glavni rizik: </span>
                      <span className="text-amber-200/90">{signalExplanation.main_risk}</span>
                    </div>
                  </div>
                )}
                {showMixedTvNote && (
                  <div className="text-[11px] text-amber-300/90 flex flex-wrap items-center gap-1.5 pt-0.5">
                    <span>Uslovi su mešoviti —</span>
                    <a
                      href={tvUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="underline decoration-amber-400/50 hover:text-amber-200 inline-flex items-center gap-1 font-medium"
                    >
                      <span>proveri strukturu na TradingView grafikonu</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  </div>
                )}
                <div className="pt-1.5 space-y-1 border-t border-white/[0.06]">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div>
                      <span className="text-slate-400 mr-2">Trade Action:</span>
                      <span
                        title={portfolioActionNote}
                        className={`inline-block px-2 py-0.5 rounded border text-[11px] font-bold ${recColor}`}
                      >
                        {recVal}
                      </span>
                    </div>
                    <div className="text-slate-400 text-right">
                      Volatilnost:{' '}
                      <span className="text-slate-200 font-semibold capitalize">
                        {(analysis.risk_level || 'Medium').toLowerCase()}
                      </span>
                      {analysis.risk_breakdown && (
                        <span className="text-slate-400">
                          {' '}· Tržište: <span className="text-slate-300">{analysis.risk_breakdown.market_trend_risk}</span>
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="text-[11px] text-slate-400 leading-snug">
                    <span className="text-slate-500 font-semibold">Portfolio Action: </span>
                    <span className="text-slate-300">{portfolioActionNote}</span>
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

          {!loading && !error && !isNonSwing && tvConsensus && (() => {
            const hasAnalyst =
              (tvConsensus.analyst_total ?? 0) > 0 && Boolean(tvConsensus.analyst_rating_label);
            const hasTarget =
              typeof tvConsensus.price_target_avg === 'number' && tvConsensus.price_target_avg > 0;
            const mtfItems = tvConsensus.mtf
              ? (
                  [
                    { key: '1H', data: tvConsensus.mtf.h1 },
                    { key: '4H', data: tvConsensus.mtf.h4 },
                    { key: '1D', data: tvConsensus.mtf.d1 },
                    { key: '1W', data: tvConsensus.mtf.w1 },
                  ] as const
                ).filter((x): x is { key: '1H' | '4H' | '1D' | '1W'; data: NonNullable<typeof x.data> } =>
                  Boolean(x.data)
                )
              : [];
            const hasMtf = mtfItems.length >= 2;
            const counts = tvConsensus.analyst_counts;
            const upside = tvConsensus.price_target_upside_pct;
            const colCount = 1 + (hasAnalyst ? 1 : 0) + (hasTarget ? 1 : 0);
            const cardTitle =
              hasAnalyst || hasTarget
                ? 'TradingView Technicals & Wall Street Konsenzus'
                : hasMtf
                  ? 'TradingView Multi-Timeframe Technicals'
                  : 'TradingView Technicals';

            const bullCount = mtfItems.filter(
              (x) => x.data.label === 'BUY' || x.data.label === 'STRONG_BUY'
            ).length;
            const bearCount = mtfItems.filter(
              (x) => x.data.label === 'SELL' || x.data.label === 'STRONG_SELL'
            ).length;
            const mtfSummary =
              hasMtf && bullCount === mtfItems.length
                ? `${bullCount}/${mtfItems.length} usklađeno (BULLISH)`
                : hasMtf && bearCount === mtfItems.length
                  ? `${bearCount}/${mtfItems.length} usklađeno (BEARISH)`
                  : hasMtf
                    ? `Konfluenca: ${bullCount} Buy · ${mtfItems.length - bullCount - bearCount} Neutral · ${bearCount} Sell`
                    : '';

            return (
              <div className="p-4 rounded-xl bg-[#131720] border border-white/[0.08] space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-white">
                    <BarChart3 className="w-4 h-4 text-blue-400" />
                    <span>{cardTitle}</span>
                  </div>
                  <a
                    href={tvUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-[11px] font-mono text-slate-400 hover:text-blue-300 transition-colors"
                  >
                    <span>{tvConsensus.symbol}</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                </div>

                {hasMtf && (
                  <div className="p-3 rounded-lg bg-[#0d1016] border border-white/[0.06] space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                      <span className="text-slate-400 font-medium">Multi-Timeframe Konfluenca</span>
                      <span className="font-mono text-slate-300">{mtfSummary}</span>
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 tabular-nums">
                      {mtfItems.map(({ key, data }) => (
                        <div
                          key={key}
                          className="px-2.5 py-2 rounded-lg bg-[#131720] border border-white/[0.06] flex items-center justify-between gap-1.5"
                        >
                          <span className="text-[11px] font-mono font-bold text-slate-300">{key}</span>
                          <span
                            className={`px-1.5 py-0.5 rounded border text-[10px] font-bold whitespace-nowrap ${tvSignalColorClass(
                              data.label
                            )}`}
                          >
                            {fmtTvSignalLabel(data.label)}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <div
                  className={`grid grid-cols-1 gap-2.5 ${
                    colCount === 3 ? 'md:grid-cols-3' : colCount === 2 ? 'md:grid-cols-2' : ''
                  }`}
                >
                  {/* Technicals Summary */}
                  <div className="p-3 rounded-lg bg-[#0d1016] border border-white/[0.06] space-y-1.5">
                    <div className="flex items-center justify-between text-[11px] text-slate-400">
                      <span>TradingView Technicals</span>
                      <span className="font-mono text-slate-500">
                        {tvConsensus.technicals_score >= 0 ? '+' : ''}
                        {tvConsensus.technicals_score.toFixed(2)}
                      </span>
                    </div>
                    <div>
                      <span
                        className={`inline-block px-2 py-0.5 rounded border text-xs font-bold ${tvSignalColorClass(
                          tvConsensus.technicals_label
                        )}`}
                      >
                        {fmtTvSignalLabel(tvConsensus.technicals_label)}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-400 pt-0.5">
                      MA: <strong className="text-slate-200">{fmtTvSignalLabel(tvConsensus.ma_label)}</strong> · Oscilatori:{' '}
                      <strong className="text-slate-200">{fmtTvSignalLabel(tvConsensus.oscillators_label)}</strong>
                    </div>
                  </div>

                  {/* Analyst Rating */}
                  {hasAnalyst && (
                    <div className="p-3 rounded-lg bg-[#0d1016] border border-white/[0.06] space-y-1.5">
                      <div className="flex items-center justify-between text-[11px] text-slate-400">
                        <span>Analyst Rating</span>
                        <span className="font-mono text-slate-300">{tvConsensus.analyst_total} analitičara</span>
                      </div>
                      <div>
                        <span
                          className={`inline-block px-2 py-0.5 rounded border text-xs font-bold ${tvSignalColorClass(
                            tvConsensus.analyst_rating_label
                          )}`}
                        >
                          {fmtTvSignalLabel(tvConsensus.analyst_rating_label)}
                        </span>
                      </div>
                      {counts && (
                        <div className="text-[11px] font-mono text-slate-400 tabular-nums pt-0.5">
                          SB {counts.strong_buy} · B {counts.buy} · H {counts.hold} · U {counts.underperform} · S {counts.sell}
                        </div>
                      )}
                    </div>
                  )}

                  {/* 1-Year Price Target */}
                  {hasTarget && tvConsensus.price_target_avg && (
                    <div className="p-3 rounded-lg bg-[#0d1016] border border-white/[0.06] space-y-1.5 tabular-nums">
                      <div className="text-[11px] text-slate-400">1-Year Price Target</div>
                      <div className="flex items-baseline gap-2">
                        <span className="text-sm font-bold font-mono text-white">
                          {fmtPrice(tvConsensus.price_target_avg)}
                        </span>
                        {typeof upside === 'number' && (
                          <span
                            className={`text-xs font-mono font-semibold ${
                              upside >= 0 ? 'text-emerald-300' : 'text-red-400'
                            }`}
                          >
                            ({upside >= 0 ? '+' : ''}
                            {upside.toFixed(2)}%)
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-slate-400 font-mono">
                        {typeof tvConsensus.price_target_low === 'number' &&
                        typeof tvConsensus.price_target_high === 'number'
                          ? `Raspon: ${fmtPrice(tvConsensus.price_target_low)} – ${fmtPrice(tvConsensus.price_target_high)}`
                          : 'Konsenzus cilj analitičara'}
                        {typeof tvConsensus.price_target_median === 'number'
                          ? ` (Med. ${fmtPrice(tvConsensus.price_target_median)})`
                          : ''}
                      </div>
                    </div>
                  )}
                </div>

                <p className="text-[11px] text-slate-500">
                  {hasTarget
                    ? '1Y ciljevi analitičara predstavljaju dugoročnu institucionalnu procenu i ne zamenjuju 3–14D swing nivoe.'
                    : 'Automatski agregat TradingView pokretnih proseka i oscilatora za izabrani simbol.'}
                </p>
              </div>
            );
          })()}
        </div>
      )}

      {/* Sub-Tab 2: Indikatori & L2 */}
      {activeSubTab === 'indicators' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg bg-[#0d1016] border border-white/[0.06] text-[11px] text-slate-400">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium text-slate-300">
                Svežina podataka: {dataQuality?.as_of_label || 'Dnevni podaci'}
              </span>
              {dataQuality?.session && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>Sesija: {dataQuality.session}</span>
                </>
              )}
              {assetType !== 'crypto' && macroContext?.as_of_label && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{macroContext.as_of_label}</span>
                </>
              )}
            </div>
            <span className="text-slate-400">Klikni na indikator za detaljnu formulu, pragove i ograničenja</span>
          </div>

          {/* 3-Level Market Intelligence Guide */}
          <div ref={indicatorGuideRef} id="market-intelligence-guide">
            <IndicatorGuideSection
              context={guideContext}
              onSelectIndicator={setActiveGuideIndicator}
              onAskExplore={onAskExplore}
              expandSignal={guideExpandSignal}
            />
          </div>

          {(
            [
              {
                group: 'Trend & Struktura',
                items: [
                  {
                    guideId: 'trend_regime' as IndicatorGuideId,
                    label: 'Trend Režim (200D)',
                    val: trendRegime || 'RANGE',
                  hint:
                    distSma200 !== null
                      ? distSma200 >= 0
                        ? `Cena +${distSma200.toFixed(1)}% iznad 200D proseka`
                        : `Cena ${distSma200.toFixed(1)}% ispod 200D proseka`
                      : sma50 !== null && sma200 !== null
                        ? `SMA50 ${sma50 >= sma200 ? 'iznad' : 'ispod'} SMA200`
                        : 'Dugoročni strukturni pravac',
                },
                {
                  guideId: 'adx' as IndicatorGuideId,
                  label: 'ADX (14) & ±DI',
                  val:
                    adx14 !== null
                      ? `${adx14.toFixed(1)} (${plusDi !== null ? `+${plusDi.toFixed(0)}` : 'N/A'} / ${minusDi !== null ? `-${minusDi.toFixed(0)}` : 'N/A'})`
                      : 'N/A',
                  hint:
                    adx14 === null
                      ? 'Nedovoljno podataka za snagu trenda'
                      : adx14 >= 25
                        ? plusDi !== null && minusDi !== null && plusDi > minusDi
                          ? 'Jak trend rasta — kupci vode (+DI)'
                          : 'Jak trend pada — prodavci vode (-DI)'
                        : adx14 < 18
                          ? 'Bočno kretanje (range) bez jasnog trenda'
                          : 'Umeren trend u nastajanju',
                },
                {
                  guideId: 'sma_50_200' as IndicatorGuideId,
                  label: 'SMA (50) / SMA (200)',
                  val:
                    sma50 !== null || sma200 !== null
                      ? `${sma50 !== null ? fmtPrice(sma50) : 'N/A'} / ${sma200 !== null ? fmtPrice(sma200) : 'N/A'}`
                      : 'N/A',
                  hint:
                    sma50 !== null && sma200 !== null
                      ? sma50 >= sma200
                        ? `Srednji prosek iznad dugoročnog (${sma50Slope !== null ? `50D ${sma50Slope >= 0 ? '+' : ''}${sma50Slope.toFixed(1)}%` : 'podrška'})`
                        : `Srednji prosek ispod dugoročnog (${sma50Slope !== null ? `50D ${sma50Slope >= 0 ? '+' : ''}${sma50Slope.toFixed(1)}%` : 'pritisak'})`
                      : 'Srednjoročni i dugoročni prosek',
                },
                {
                  guideId: 'sma_ema_20' as IndicatorGuideId,
                  label: 'SMA (20) / EMA (20)',
                  val:
                    sma20 !== null && ema20 !== null
                      ? `${fmtPrice(sma20)} / ${fmtPrice(ema20)}`
                      : 'N/A',
                  hint:
                    sma20 === null
                      ? 'Kratkoročni 20-dnevni proseci'
                      : currentPrice >= sma20
                        ? 'Cena iznad 20D proseka — kratkoročni plus'
                        : 'Cena ispod 20D proseka — slabiji zamah',
                },
                {
                  guideId: 'market_structure' as IndicatorGuideId,
                  label: 'Struktura (Podrška / Otpor)',
                  val: marketStructure
                    ? `${fmtPrice(marketStructure.nearest_support)} / ${fmtPrice(marketStructure.nearest_resistance)}`
                    : 'N/A',
                  hint: marketStructure
                    ? marketStructure.entry_caution
                      ? `Blizu zida otpora (+${marketStructure.dist_to_resistance_atr}×ATR) — oprez`
                      : `Podrška -${marketStructure.dist_to_support_atr}×ATR · Otpor +${marketStructure.dist_to_resistance_atr}×ATR${marketStructure.breakout_confirmed ? ' · Proboj potvrđen' : ''}`
                    : 'Ključni nivoi kupaca i prodavaca',
                },
                {
                  guideId: 'range_52w' as IndicatorGuideId,
                  label: '52W Opseg (Low – High)',
                  val: low52 !== null && high52 !== null ? `${fmtPrice(low52)} – ${fmtPrice(high52)}` : 'N/A',
                  hint:
                    low52 !== null && high52 !== null && high52 > low52
                      ? `Na ${Math.max(0, Math.min(100, Math.round(((currentPrice - low52) / (high52 - low52)) * 100)))}% godišnjeg raspona cene`
                      : 'Godišnji raspon cene',
                },
              ],
            },
            {
              group: 'Momentum & Relativna snaga',
              items: [
                {
                  guideId: 'momentum_conf' as IndicatorGuideId,
                  label: 'Momentum & Divergencija (25D)',
                  val: momentumConf || 'PARTIAL',
                  hint: `RSI 5D ${rsi5d !== null ? `${rsi5d >= 0 ? 'jača (+' : 'slabi ('}${rsi5d.toFixed(1)})` : 'N/A'} · Hist: ${macdHistDir || 'FLAT'}${divergence && divergence !== 'NONE' ? ` · DIV ${divergence}` : ''}`,
                },
                {
                  guideId: 'rsi' as IndicatorGuideId,
                  label: 'RSI (14)',
                  val: rsi !== null ? rsi.toFixed(2) : 'N/A',
                  hint:
                    rsi === null
                      ? 'Nedovoljno podataka'
                      : rsi > 70
                        ? 'Prekupljeno (>70) — moguć kratak predah'
                        : rsi < 30
                          ? 'Preprodato (<30) — šansa za odbitak'
                          : rsi >= 50
                            ? 'Zdrav kupovni zamah bez pregrevanja'
                            : 'Slabiji momentum — kupci čekaju potvrdu',
                },
                {
                  guideId: 'macd' as IndicatorGuideId,
                  label: 'MACD',
                  val: macd !== null ? macd.toFixed(3) : 'N/A',
                  hint:
                    macd !== null && macdSig !== null
                      ? macd >= macdSig
                        ? `Iznad Signal (${macdSig.toFixed(2)}) — pozitivan tok`
                        : `Ispod Signal (${macdSig.toFixed(2)}) — oprez`
                      : 'Linija zamaha',
                },
                {
                  guideId: 'stoch_williams' as IndicatorGuideId,
                  label: 'Stochastic K / Williams %R',
                  val:
                    stochK !== null && willR !== null
                      ? `${stochK.toFixed(1)} / ${willR.toFixed(1)}`
                      : 'N/A',
                  hint:
                    stochK === null
                      ? 'Brzi oscilator za tajming ulaza'
                      : stochK > 80
                        ? 'Kratkoročno pregrejano (>80)'
                        : stochK < 20
                          ? 'Kratkoročno preprodato (<20)'
                          : 'Uravnotežen kratkoročni tajming',
                },
                {
                  guideId: 'relative_strength' as IndicatorGuideId,
                  label: relStrength ? `RS vs ${relStrength.benchmark} (5D/20D/60D)` : 'Relativna snaga (20D/30D)',
                  val: relStrength
                    ? `${relStrength.spread_pct >= 0 ? '+' : ''}${relStrength.spread_pct}% (${relStrength.status})`
                    : 'Benchmark indeks',
                  hint: relStrength
                    ? relStrength.status === 'OUTPERFORM'
                      ? `Jači od ${relStrength.benchmark} za +${relStrength.spread_pct}% (30D)`
                      : relStrength.status === 'UNDERPERFORM'
                        ? `Slabiji od ${relStrength.benchmark} za ${relStrength.spread_pct}% (30D)`
                        : `Prati kretanje ${relStrength.benchmark} (30D)`
                    : 'Poređenje učinka sa tržištem',
                },
              ],
            },
            {
              group: 'Volumen & Volatilnost',
              items: [
                {
                  guideId: 'rvol' as IndicatorGuideId,
                  label: 'Relativni Volumen (RVOL)',
                  val: rvol !== null ? `${rvol.toFixed(2)}x` : 'N/A',
                  hint:
                    rvol === null
                      ? 'Nedovoljno podataka o obimu'
                      : rvol >= 1.5
                        ? 'Visoka aktivnost velikih učesnika'
                        : rvol >= 1.1
                          ? 'Blago pojačano interesovanje tržišta'
                          : 'Mirno trgovanje bez jačeg volumena',
                },
                {
                  guideId: 'obv' as IndicatorGuideId,
                  label: 'OBV Tok (10D, ±12%)',
                  val: obvTrend || 'NEUTRALNO',
                  hint:
                    obvTrend === 'AKUMULACIJA'
                      ? `Kupci preuzimaju ponudu${telemetry?.obv_trend_pct !== null && telemetry?.obv_trend_pct !== undefined ? ` (+${telemetry.obv_trend_pct}%)` : ''}`
                      : obvTrend === 'DISTRIBUCIJA'
                        ? `Prodajni pritisak kroz volumen${telemetry?.obv_trend_pct !== null && telemetry?.obv_trend_pct !== undefined ? ` (${telemetry.obv_trend_pct}%)` : ''}`
                        : 'Uravnotežen tok kupovine i prodaje',
                },
                {
                  guideId: 'atr' as IndicatorGuideId,
                  label: 'ATR (14)',
                  val: atr14 !== null ? `${fmtPrice(atr14)} (${atrPct?.toFixed(2) ?? '0'}%)` : 'N/A',
                  hint:
                    atrPct === null
                      ? 'Prosečan dnevni raspon kretanja'
                      : atrPct > 4.5
                        ? 'Visoke oscilacije — potreban širi Stop'
                        : atrPct < 1.8
                          ? 'Mirna dnevna amplituda cene'
                          : 'Umeren dnevni raspon za swing',
                },
                {
                  guideId: 'bollinger' as IndicatorGuideId,
                  label: 'Bollinger opseg',
                  val: bbLow !== null && bbUp !== null ? `${fmtPrice(bbLow)} – ${fmtPrice(bbUp)}` : 'N/A',
                  hint:
                    bbUp !== null && bbLow !== null
                      ? currentPrice >= bbUp * 0.99
                        ? 'Uz gornju granicu — moguća kratka pauza'
                        : currentPrice <= bbLow * 1.01
                          ? 'Uz donju granicu — zona potencijalne podrške'
                          : 'Unutar normalnog opsega volatilnosti'
                      : 'Opseg volatilnosti (2σ)',
                },
              ],
            },
          ] as Array<{
            group: string;
            items: Array<{ guideId: IndicatorGuideId; label: string; val: string; hint: string }>;
          }>).map(({ group, items }) => (
            <div key={group} className="space-y-2">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 px-0.5">
                {group}
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2.5">
                {items.map((item) => (
                  <button
                    key={item.label}
                    type="button"
                    onClick={() => setActiveGuideIndicator(item.guideId)}
                    title={`Otvori Nivo 2 objašnjenje za ${item.label}`}
                    className="group/card text-left w-full p-3.5 rounded-xl bg-[#131720] border border-white/[0.08] hover:border-blue-400/40 hover:bg-[#161c28] transition-colors space-y-1 cursor-pointer"
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <span className="text-[11px] text-slate-400 group-hover/card:text-slate-300 transition-colors truncate">
                        {item.label}
                      </span>
                      <Info className="w-3 h-3 text-slate-500 group-hover/card:text-blue-400 shrink-0 transition-colors" />
                    </div>
                    <div className="text-xs font-bold text-white font-mono tabular-nums truncate">
                      {item.val}
                    </div>
                    <div className="text-[11px] text-slate-400/90 leading-snug line-clamp-2">{item.hint}</div>
                  </button>
                ))}
              </div>
            </div>
          ))}

          {/* Cumulative L2 Order Book or Live Macro Context & Futures / Relative Strength */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            {assetType !== 'crypto' && macroContext ? (
              <div className="p-4 rounded-xl bg-[#131720] border border-white/[0.08] space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-white">
                    <Globe className="w-4 h-4 text-emerald-400" />
                    <span>Makro kontekst (DXY, US 10Y &amp; VIX)</span>
                  </div>
                  <div className="flex items-center gap-2 text-xs">
                    {macroContext.as_of_label && (
                      <span className="text-[11px] text-slate-500">{macroContext.as_of_label}</span>
                    )}
                    <span
                      className={`text-[11px] font-mono font-semibold ${
                        macroContext.risk_mood === 'RISK_ON'
                          ? 'text-emerald-400'
                          : macroContext.risk_mood === 'RISK_OFF'
                            ? 'text-red-400'
                            : 'text-amber-300'
                      }`}
                    >
                      {macroContext.risk_mood_label || 'Yahoo Finance Live'}
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs font-mono tabular-nums">
                  {macroContext.dxy && (
                    <button
                      type="button"
                      onClick={() => setActiveGuideIndicator('macro_dxy')}
                      className="text-left p-2.5 rounded-lg bg-[#0d1016] border border-white/[0.06] hover:border-blue-400/40 transition-colors cursor-pointer"
                    >
                      <div className="flex items-center justify-between gap-1 text-[11px] text-slate-400 font-sans">
                        <span>US Dollar Index (DXY)</span>
                        <Info className="w-3 h-3 text-slate-500 shrink-0" />
                      </div>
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
                    </button>
                  )}
                  {macroContext.us10y && (
                    <button
                      type="button"
                      onClick={() => setActiveGuideIndicator('macro_us10y')}
                      className="text-left p-2.5 rounded-lg bg-[#0d1016] border border-white/[0.06] hover:border-blue-400/40 transition-colors cursor-pointer"
                    >
                      <div className="flex items-center justify-between gap-1 text-[11px] text-slate-400 font-sans">
                        <span>US 10Y Prinos</span>
                        <Info className="w-3 h-3 text-slate-500 shrink-0" />
                      </div>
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
                    </button>
                  )}
                  {macroContext.vix && (
                    <button
                      type="button"
                      onClick={() => setActiveGuideIndicator('macro_vix')}
                      className="text-left p-2.5 rounded-lg bg-[#0d1016] border border-white/[0.06] hover:border-blue-400/40 transition-colors cursor-pointer"
                    >
                      <div className="flex items-center justify-between gap-1 text-[11px] text-slate-400 font-sans">
                        <span>VIX Volatilnost</span>
                        <Info className="w-3 h-3 text-slate-500 shrink-0" />
                      </div>
                      <div
                        className={`font-bold mt-0.5 ${
                          macroContext.vix.value >= 25
                            ? 'text-red-400'
                            : macroContext.vix.value >= 20
                              ? 'text-amber-400'
                              : 'text-emerald-400'
                        }`}
                      >
                        {macroContext.vix.value.toFixed(2)}
                      </div>
                      <div
                        className={`text-[11px] mt-0.5 ${
                          macroContext.vix.change_1d_pct >= 0 ? 'text-red-400' : 'text-green-400'
                        }`}
                      >
                        1D {macroContext.vix.change_1d_pct >= 0 ? '+' : ''}
                        {macroContext.vix.change_1d_pct.toFixed(2)}% · 20D{' '}
                        {macroContext.vix.change_20d_pct >= 0 ? '+' : ''}
                        {macroContext.vix.change_20d_pct.toFixed(2)}%
                      </div>
                    </button>
                  )}
                  <div className="sm:col-span-3 text-slate-300 leading-relaxed font-sans text-xs">
                    {macroContext.regime}
                  </div>
                </div>
              </div>
            ) : (
              <div className="p-4 rounded-xl bg-[#131720] border border-white/[0.08] space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setActiveGuideIndicator('l2_orderbook')}
                    className="flex items-center gap-2 text-xs font-semibold text-white hover:text-blue-300 transition-colors cursor-pointer"
                  >
                    <Activity className="w-4 h-4 text-emerald-400" />
                    <span>Kumulativni L2 Order Book (Binance)</span>
                    <Info className="w-3 h-3 text-slate-500" />
                  </button>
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
                <button
                  type="button"
                  onClick={() => setActiveGuideIndicator(assetType === 'crypto' ? 'binance_futures' : 'relative_strength')}
                  className="flex items-center gap-2 text-xs font-semibold text-white hover:text-blue-300 transition-colors cursor-pointer"
                >
                  <TrendingUp className="w-4 h-4 text-blue-400" />
                  <span>
                    {assetType === 'crypto' ? 'Binance Futures (Derivati)' : 'Relativna Snaga & Opseg (30D)'}
                  </span>
                  <Info className="w-3 h-3 text-slate-500" />
                </button>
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
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 text-xs font-mono tabular-nums">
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
                  <div className="p-2.5 rounded-lg bg-[#0d1016] border border-white/[0.06]">
                    <div className="text-[11px] text-slate-400 font-sans">Spread (5D / 60D)</div>
                    <div className="text-white font-bold mt-0.5">
                      {typeof relStrength.spread_5d === 'number'
                        ? `${relStrength.spread_5d >= 0 ? '+' : ''}${relStrength.spread_5d}%`
                        : 'N/A'}{' '}
                      /{' '}
                      {typeof relStrength.spread_60d === 'number'
                        ? `${relStrength.spread_60d >= 0 ? '+' : ''}${relStrength.spread_60d}%`
                        : 'N/A'}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-[#0d1016] border border-white/[0.06]">
                    <div className="text-[11px] text-slate-400 font-sans">Beta (1Y)</div>
                    <div className="text-white font-bold mt-0.5">
                      {typeof relStrength.beta_1y === 'number' ? relStrength.beta_1y.toFixed(2) : 'N/A'}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-[#0d1016] border border-white/[0.06]">
                    <div className="text-[11px] text-slate-400 font-sans">Realizovana Vol. (1Y)</div>
                    <div className="text-white font-bold mt-0.5">
                      {typeof relStrength.realized_vol_1y_pct === 'number'
                        ? `${relStrength.realized_vol_1y_pct}%`
                        : 'N/A'}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-[#0d1016] border border-white/[0.06]">
                    <div className="text-[11px] text-slate-400 font-sans">Max Drawdown (1Y)</div>
                    <div className="text-red-400 font-bold mt-0.5">
                      {typeof relStrength.max_drawdown_1y_pct === 'number'
                        ? `${relStrength.max_drawdown_1y_pct}%`
                        : 'N/A'}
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

          {/* Compact Options Context Card (shown only when live options data exists) */}
          {optionsContext && (
            <div className="p-4 rounded-xl bg-[#131720] border border-white/[0.08] space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-white">
                  <Crosshair className="w-4 h-4 text-violet-400" />
                  <span>Opcijski kontekst ({optionsContext.symbol})</span>
                </div>
                <span className="text-[11px] font-mono text-slate-400">
                  {optionsContext.source} · istek {optionsContext.nearest_expiry} ({optionsContext.days_to_expiry}d)
                </span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 text-xs font-mono tabular-nums">
                {optionsContext.atm_iv_pct !== null && (
                  <div className="p-2.5 rounded-lg bg-[#0d1016] border border-white/[0.06]">
                    <div className="text-[11px] text-slate-400 font-sans">ATM IV</div>
                    <div className="font-bold text-white mt-0.5">{optionsContext.atm_iv_pct.toFixed(1)}%</div>
                  </div>
                )}
                {optionsContext.expected_move_pct !== null && (
                  <div className="p-2.5 rounded-lg bg-[#0d1016] border border-white/[0.06]">
                    <div className="text-[11px] text-slate-400 font-sans">Očekivani pomak</div>
                    <div className="font-bold text-violet-300 mt-0.5">
                      ±{optionsContext.expected_move_pct.toFixed(1)}%
                    </div>
                  </div>
                )}
                <div className="p-2.5 rounded-lg bg-[#0d1016] border border-white/[0.06]">
                  <div className="text-[11px] text-slate-400 font-sans">
                    {optionsContext.put_call_oi_ratio !== null ? 'Put/Call (OI)' : 'Put/Call (Vol)'}
                  </div>
                  <div
                    className={`font-bold mt-0.5 ${
                      (optionsContext.put_call_oi_ratio ?? optionsContext.put_call_vol_ratio ?? 1) >= 1.2
                        ? 'text-amber-300'
                        : (optionsContext.put_call_oi_ratio ?? optionsContext.put_call_vol_ratio ?? 1) <= 0.7
                          ? 'text-emerald-300'
                          : 'text-white'
                    }`}
                  >
                    {(optionsContext.put_call_oi_ratio ?? optionsContext.put_call_vol_ratio)?.toFixed(2) ?? 'N/A'}
                  </div>
                </div>
                {optionsContext.call_wall !== null && (
                  <div className="p-2.5 rounded-lg bg-[#0d1016] border border-white/[0.06]">
                    <div className="text-[11px] text-slate-400 font-sans">Call zid (otpor)</div>
                    <div className="font-bold text-red-300 mt-0.5">{fmtPrice(optionsContext.call_wall)}</div>
                  </div>
                )}
                {optionsContext.put_wall !== null && (
                  <div className="p-2.5 rounded-lg bg-[#0d1016] border border-white/[0.06]">
                    <div className="text-[11px] text-slate-400 font-sans">Put zid (podrška)</div>
                    <div className="font-bold text-emerald-300 mt-0.5">{fmtPrice(optionsContext.put_wall)}</div>
                  </div>
                )}
                {optionsContext.max_pain !== null && (
                  <div className="p-2.5 rounded-lg bg-[#0d1016] border border-white/[0.06]">
                    <div className="text-[11px] text-slate-400 font-sans">Max Pain</div>
                    <div className="font-bold text-slate-200 mt-0.5">{fmtPrice(optionsContext.max_pain)}</div>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
                <span>{optionsContext.hedging_note}</span>
                {optionsContext.expected_move_low !== null && optionsContext.expected_move_high !== null && (
                  <span className="font-mono text-slate-300 tabular-nums">
                    Raspon do isteka: {fmtPrice(optionsContext.expected_move_low)} – {fmtPrice(optionsContext.expected_move_high)}
                  </span>
                )}
              </div>
            </div>
          )}

          {/* ETF Profile Card OR Futures Contract Metadata Card */}
          {etfProfile && (
            <div className="p-4 rounded-xl bg-[#131720] border border-white/[0.08] space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-white">
                  <Globe className="w-4 h-4 text-emerald-400" />
                  <span>ETF Struktura &amp; Referentni Benchmark ({etfProfile.ticker})</span>
                </div>
                <span className="text-[11px] font-mono text-emerald-300">
                  {etfProfile.fund_category_label}
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                <div className="p-2.5 rounded-lg bg-[#0d1016] border border-white/[0.06]">
                  <div className="text-[11px] text-slate-400">Referentni Benchmark</div>
                  <div className="font-semibold text-white mt-0.5">{etfProfile.benchmark}</div>
                </div>
                <div className="p-2.5 rounded-lg bg-[#0d1016] border border-white/[0.06]">
                  <div className="text-[11px] text-slate-400">Fokus izloženosti</div>
                  <div className="text-slate-200 mt-0.5 leading-snug">{etfProfile.exposure_focus}</div>
                </div>
              </div>
              {etfProfile.duration_or_commodity_note && (
                <p className="text-[11px] text-slate-400 leading-relaxed">
                  <strong className="text-slate-300">Specifičnost klase:</strong> {etfProfile.duration_or_commodity_note}
                </p>
              )}
            </div>
          )}

          {futuresContract && (
            <div className="p-4 rounded-xl bg-[#131720] border border-white/[0.08] space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-white">
                  <Globe className="w-4 h-4 text-amber-400" />
                  <span>Futures Contract Metadata ({futuresContract.series_label})</span>
                </div>
                <span className="text-[11px] font-mono text-amber-300">{futuresContract.exchange}</span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs font-mono tabular-nums">
                <div className="p-2.5 rounded-lg bg-[#0d1016] border border-white/[0.06]">
                  <div className="text-[11px] text-slate-400 font-sans">Underlying</div>
                  <div className="font-bold text-white mt-0.5 font-sans">{futuresContract.underlying}</div>
                </div>
                <div className="p-2.5 rounded-lg bg-[#0d1016] border border-white/[0.06]">
                  <div className="text-[11px] text-slate-400 font-sans">Veličina ugovora</div>
                  <div className="font-bold text-white mt-0.5">
                    {futuresContract.contract_size.toLocaleString('en-US')} {futuresContract.contract_unit}
                  </div>
                </div>
                <div className="p-2.5 rounded-lg bg-[#0d1016] border border-white/[0.06]">
                  <div className="text-[11px] text-slate-400 font-sans">Min. Tick / Vrednost</div>
                  <div className="font-bold text-white mt-0.5">
                    {futuresContract.tick_size} (${futuresContract.tick_value_usd}/tick)
                  </div>
                </div>
                <div className="p-2.5 rounded-lg bg-[#0d1016] border border-white/[0.06]">
                  <div className="text-[11px] text-slate-400 font-sans">Serija</div>
                  <div className="font-bold text-amber-300 mt-0.5">{futuresContract.series_type}</div>
                </div>
              </div>
              <div className="text-[11px] text-slate-400 space-y-1 leading-relaxed">
                <div>
                  <strong className="text-slate-300">Roll metodologija:</strong> {futuresContract.roll_methodology}
                </div>
                <div>
                  <strong className="text-amber-300">Istek i rizik:</strong> {futuresContract.expiration_note}
                </div>
              </div>
            </div>
          )}

          {/* Compact Collapsible Company Profile (from existing SEC EDGAR submissions) */}
          {secFundamentals?.company_profile && (() => {
            const cp = secFundamentals.company_profile;
            const summaryParts = [
              cp.sic_description,
              cp.exchanges && cp.exchanges.length > 0 ? cp.exchanges.join(' / ') : undefined,
              cp.headquarters,
            ].filter(Boolean);
            const cikClean = String(secFundamentals.cik || '').replace(/^0+/, '') || secFundamentals.cik;
            return (
              <div className="rounded-xl bg-[#131720] border border-white/[0.08] overflow-hidden">
                <button
                  type="button"
                  onClick={() => setCompanyProfileOpen((v) => !v)}
                  aria-expanded={companyProfileOpen}
                  className="w-full px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-white/[0.03] transition-colors"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Building2 className="w-4 h-4 text-slate-300 shrink-0" />
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-white">
                        Profil kompanije ({secFundamentals.ticker})
                      </div>
                      {summaryParts.length > 0 && (
                        <div className="text-[11px] text-slate-400 truncate mt-0.5">
                          {summaryParts.join(' · ')}
                        </div>
                      )}
                    </div>
                  </div>
                  <div className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-400 shrink-0">
                    <span>{companyProfileOpen ? 'Sakrij' : 'Detalji'}</span>
                    <ChevronDown
                      className={`w-4 h-4 transition-transform duration-150 ${
                        companyProfileOpen ? 'rotate-180' : ''
                      }`}
                    />
                  </div>
                </button>

                {companyProfileOpen && (
                  <div className="px-4 pb-4 pt-1 border-t border-white/[0.06] space-y-3">
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 text-xs pt-2">
                      {(cp.sic_description || cp.sic) && (
                        <div className="p-2.5 rounded-lg bg-[#0d1016] border border-white/[0.06]">
                          <div className="text-[11px] text-slate-400">Delatnost / Sektor (SIC)</div>
                          <div className="text-slate-100 font-medium mt-0.5">
                            {cp.sic_description || 'N/A'}
                            {cp.sic ? (
                              <span className="text-[10px] font-mono text-slate-500 ml-1.5">
                                {cp.sic}
                              </span>
                            ) : null}
                          </div>
                        </div>
                      )}
                      {cp.exchanges && cp.exchanges.length > 0 && (
                        <div className="p-2.5 rounded-lg bg-[#0d1016] border border-white/[0.06]">
                          <div className="text-[11px] text-slate-400">Berza</div>
                          <div className="text-slate-100 font-medium mt-0.5">
                            {cp.exchanges.join(', ')}
                          </div>
                        </div>
                      )}
                      {cp.headquarters && (
                        <div className="p-2.5 rounded-lg bg-[#0d1016] border border-white/[0.06]">
                          <div className="text-[11px] text-slate-400">Sedište</div>
                          <div className="text-slate-100 font-medium mt-0.5">{cp.headquarters}</div>
                        </div>
                      )}
                      {cp.fiscal_year_end && (
                        <div className="p-2.5 rounded-lg bg-[#0d1016] border border-white/[0.06]">
                          <div className="text-[11px] text-slate-400">Kraj fiskalne godine</div>
                          <div className="text-slate-100 font-medium mt-0.5">{cp.fiscal_year_end}</div>
                        </div>
                      )}
                      {cp.category && (
                        <div className="p-2.5 rounded-lg bg-[#0d1016] border border-white/[0.06]">
                          <div className="text-[11px] text-slate-400">Kategorija emitenta (SEC)</div>
                          <div className="text-slate-100 font-medium mt-0.5">{cp.category}</div>
                        </div>
                      )}
                      {cp.former_name && (
                        <div className="p-2.5 rounded-lg bg-[#0d1016] border border-white/[0.06]">
                          <div className="text-[11px] text-slate-400">Prethodni naziv</div>
                          <div className="text-slate-100 font-medium mt-0.5">{cp.former_name}</div>
                        </div>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-3 text-[11px]">
                      {cp.website && (
                        <a
                          href={cp.website}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-blue-400 hover:text-blue-300 font-medium"
                        >
                          <ExternalLink className="w-3 h-3" />
                          <span>Zvanični sajt</span>
                        </a>
                      )}
                      {cp.investor_website && (
                        <a
                          href={cp.investor_website}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-blue-400 hover:text-blue-300 font-medium"
                        >
                          <ExternalLink className="w-3 h-3" />
                          <span>Investor Relations</span>
                        </a>
                      )}
                      <a
                        href={`https://www.sec.gov/edgar/browse/?CIK=${encodeURIComponent(cikClean)}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-slate-300 hover:text-white font-medium"
                      >
                        <ExternalLink className="w-3 h-3" />
                        <span>SEC EDGAR stranica</span>
                      </a>
                    </div>
                  </div>
                )}
              </div>
            );
          })()}

          {/* SEC EDGAR Fundamentals & Filings (US Equities) */}
          {secFundamentals && (
            <div className="p-4 rounded-xl bg-[#131720] border border-white/[0.08] space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-white">
                  <Globe className="w-4 h-4 text-blue-400" />
                  <span>SEC EDGAR Fundamenti &amp; Prijave ({secFundamentals.entity_name})</span>
                </div>
                <span className="text-[11px] font-mono text-slate-400">
                  CIK {secFundamentals.cik}
                  {secFundamentals.valuation_period_label
                    ? ` · ${secFundamentals.valuation_period_label}`
                    : `${secFundamentals.latest_form ? ` · ${secFundamentals.latest_form}` : ''}${secFundamentals.fiscal_period_end ? ` (${secFundamentals.fiscal_period_end})` : ''}`}
                </span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs font-mono tabular-nums">
                <div className="p-2.5 rounded-lg bg-[#0d1016] border border-white/[0.06]">
                  <div className="text-[11px] text-slate-400 font-sans">
                    Prihodi {secFundamentals.valuation_basis === 'TTM' ? '(TTM)' : '(Annual)'}
                  </div>
                  <div className="text-white font-bold mt-0.5">
                    {typeof (secFundamentals.ttm_revenue ?? secFundamentals.revenue) === 'number'
                      ? fmtCompactUsd((secFundamentals.ttm_revenue ?? secFundamentals.revenue)!)
                      : 'N/A'}
                  </div>
                </div>
                <div className="p-2.5 rounded-lg bg-[#0d1016] border border-white/[0.06]">
                  <div className="text-[11px] text-slate-400 font-sans">
                    EBIT {secFundamentals.valuation_basis === 'TTM' ? '(TTM)' : ''} &amp; Op. Marža
                  </div>
                  <div className="text-white font-bold mt-0.5">
                    {typeof (secFundamentals.ttm_operating_income ?? secFundamentals.operating_income) === 'number'
                      ? fmtCompactUsd((secFundamentals.ttm_operating_income ?? secFundamentals.operating_income)!)
                      : 'N/A'}
                    {typeof secFundamentals.operating_margin_pct === 'number'
                      ? ` (${secFundamentals.operating_margin_pct}%)`
                      : ''}
                  </div>
                </div>
                <div className="p-2.5 rounded-lg bg-[#0d1016] border border-white/[0.06]">
                  <div className="text-[11px] text-slate-400 font-sans">
                    Free Cash Flow {secFundamentals.valuation_basis === 'TTM' ? '(TTM)' : ''}
                  </div>
                  <div
                    className={`font-bold mt-0.5 ${
                      typeof (secFundamentals.ttm_free_cash_flow ?? secFundamentals.free_cash_flow) === 'number' &&
                      (secFundamentals.ttm_free_cash_flow ?? secFundamentals.free_cash_flow)! < 0
                        ? 'text-red-400'
                        : 'text-emerald-400'
                    }`}
                  >
                    {typeof (secFundamentals.ttm_free_cash_flow ?? secFundamentals.free_cash_flow) === 'number'
                      ? fmtCompactUsd((secFundamentals.ttm_free_cash_flow ?? secFundamentals.free_cash_flow)!)
                      : 'N/A'}
                  </div>
                </div>
                <div className="p-2.5 rounded-lg bg-[#0d1016] border border-white/[0.06]">
                  <div className="text-[11px] text-slate-400 font-sans">Neto Dug / EPS</div>
                  <div className="text-white font-bold mt-0.5">
                    {typeof secFundamentals.net_debt === 'number'
                      ? fmtCompactUsd(secFundamentals.net_debt)
                      : 'N/A'}
                    {typeof secFundamentals.eps_diluted === 'number'
                      ? ` · $${secFundamentals.eps_diluted.toFixed(2)}`
                      : ''}
                  </div>
                </div>
              </div>

              {secFundamentals.latest_quarter && (
                <div className="px-2.5 py-2 rounded-lg bg-[#0d1016] border border-white/[0.06] flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono tabular-nums text-slate-300">
                  <span className="text-slate-400 font-sans">
                    Poslednji kvartal ({secFundamentals.latest_quarter.form} kraj{' '}
                    {secFundamentals.latest_quarter.fiscal_period_end}):
                  </span>
                  <span>
                    Prihod{' '}
                    <strong className="text-white">
                      {typeof secFundamentals.latest_quarter.revenue === 'number'
                        ? fmtCompactUsd(secFundamentals.latest_quarter.revenue)
                        : 'N/A'}
                    </strong>
                    {' · '}EBIT{' '}
                    <strong className="text-white">
                      {typeof secFundamentals.latest_quarter.operating_income === 'number'
                        ? fmtCompactUsd(secFundamentals.latest_quarter.operating_income)
                        : 'N/A'}
                    </strong>
                    {' · '}FCF{' '}
                    <strong className="text-white">
                      {typeof secFundamentals.latest_quarter.free_cash_flow === 'number'
                        ? fmtCompactUsd(secFundamentals.latest_quarter.free_cash_flow)
                        : 'N/A'}
                    </strong>
                  </span>
                </div>
              )}

              <div className="flex flex-wrap items-center gap-4 text-[11px] font-mono text-slate-300 tabular-nums">
                <span>
                  P/S: <strong className="text-white">{secFundamentals.price_to_sales ?? 'N/A'}x</strong>
                </span>
                <span>
                  EV/EBIT: <strong className="text-white">{secFundamentals.ev_to_ebit ?? 'N/A'}x</strong>
                </span>
                <span>
                  FCF Yield:{' '}
                  <strong className="text-white">
                    {typeof secFundamentals.fcf_yield_pct === 'number'
                      ? `${secFundamentals.fcf_yield_pct}%`
                      : 'N/A'}
                  </strong>
                  {secFundamentals.fcf_yield_formula && (
                    <span className="text-slate-500"> ({secFundamentals.fcf_yield_formula})</span>
                  )}
                </span>
              </div>

              {secFundamentals.recent_filings.length > 0 && (
                <div className="pt-2 border-t border-white/[0.06] space-y-1">
                  <div className="text-[11px] font-semibold text-slate-400">Poslednje SEC prijave:</div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                    {secFundamentals.recent_filings.slice(0, 4).map((f, idx) => (
                      <div key={idx} className="text-[11px] text-slate-300 flex items-center gap-1.5 truncate">
                        <span className="font-mono font-semibold text-blue-300 shrink-0">{f.form}</span>
                        <span className="font-mono text-slate-500 shrink-0">{f.filing_date}</span>
                        {f.url ? (
                          <a
                            href={f.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="truncate hover:text-blue-300 inline-flex items-center gap-1"
                          >
                            <span className="truncate">{f.description || f.form}</span>
                            <ExternalLink className="w-3 h-3 shrink-0 text-slate-500" />
                          </a>
                        ) : (
                          <span className="truncate">{f.description || f.form}</span>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Sub-Tab 3: Vesti & Polymarket */}
      {activeSubTab === 'news' && (
        <div className="space-y-3">
          <div className="p-4 rounded-xl bg-[#131720] border border-white/[0.08] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-white">
                <Newspaper className="w-4 h-4 text-blue-400" />
                <span>Najnovije vesti i ponderisani sentiment</span>
              </div>
              <span className="text-xs font-semibold text-slate-300">
                Sentiment: {telemetry?.sentiment_category || analysis?.news_sentiment?.score || 'NEUTRAL'}
              </span>
            </div>

            <div className="divide-y divide-white/[0.06]">
              {(telemetry?.headlines || []).map((h, idx) => {
                const impact = getNewsImpactTag(h);
                return (
                  <div key={idx} className="py-2.5 first:pt-1 last:pb-0 flex items-start justify-between gap-3">
                    <div className="min-w-0 space-y-1">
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
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500">
                        <span className={`px-1.5 py-0.5 rounded border text-[10px] font-semibold ${impact.toneClass}`}>
                          {impact.label}
                        </span>
                        <span>
                          {h.event_type ? `${h.event_type} · ` : ''}
                          {h.source || 'RSS'}
                          {h.age_label ? ` · ${h.age_label}` : ''}
                        </span>
                      </div>
                    </div>
                  </div>
                );
              })}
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

      {/* Sub-Tab 4: Forecast */}
      {activeSubTab === 'forecast' && (
        <div className="space-y-3">
          {!forecastEngine && (loading || deepLoading || refreshing) && (
            <div className="flex flex-col items-center justify-center py-10 space-y-2.5 rounded-xl bg-[#131720] border border-white/[0.08]">
              <div className="w-7 h-7 border-2 border-blue-400 border-t-transparent rounded-full animate-spin" />
              <p className="text-xs text-slate-400">Statistička rolling evaluacija (500–750D) u toku...</p>
            </div>
          )}

          {!forecastEngine && !loading && !deepLoading && !refreshing && (
            <div className="p-4 rounded-xl bg-[#131720] border border-white/[0.08] text-xs text-slate-400">
              Statistički forecast podaci trenutno nisu učitani. Kliknite „Osveži podatke“ da izračunate projekciju.
            </div>
          )}

          {forecastEngine && forecastEngine.status === 'NOT_APPLICABLE' && (
            <div className="p-4 rounded-xl bg-[#131720] border border-cyan-400/20 space-y-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-cyan-300">
                <BarChart3 className="w-4 h-4" />
                <span>Statistički Forecast Engine v2 — Nije primenljivo</span>
              </div>
              <p className="text-xs text-slate-300 leading-relaxed">{forecastEngine.note}</p>
            </div>
          )}

          {forecastEngine && forecastEngine.status === 'INSUFFICIENT_HISTORY' && (
            <div className="p-4 rounded-xl bg-[#131720] border border-amber-400/25 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-amber-300">
                  <AlertTriangle className="w-4 h-4" />
                  <span>INSUFFICIENT_HISTORY</span>
                </div>
                <span className="text-[11px] font-mono text-slate-400 tabular-nums">
                  {forecastEngine.observations_count} / {forecastEngine.min_experimental_observations}+ opažanja
                </span>
              </div>
              <p className="text-xs text-slate-300 leading-relaxed">{forecastEngine.note}</p>
            </div>
          )}

          {forecastEngine &&
            (forecastEngine.status === 'FULL' || forecastEngine.status === 'EXPERIMENTAL') && (() => {
              const allRangeValues = forecastEngine.horizons.flatMap((h) => [
                h.interval_low,
                h.interval_high,
                h.expected_price,
              ]);
              if (currentPrice > 0) allRangeValues.push(currentPrice);
              const rawMin = Math.min(...allRangeValues);
              const rawMax = Math.max(...allRangeValues);
              const rangeSpan = Math.max(rawMax - rawMin, Math.abs(rawMax) * 0.01, 1e-6);
              const toBarX = (val: number) =>
                4 + Math.max(0, Math.min(1, (val - rawMin) / rangeSpan)) * 92;
              const spotX = currentPrice > 0 ? toBarX(currentPrice) : null;

              return (
              <>
                <div className="p-4 rounded-xl bg-[#131720] border border-white/[0.08] space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs font-semibold text-white">
                      <BarChart3 className="w-4 h-4 text-blue-400" />
                      <span>Statistički Forecast Engine v2 ({forecastEngine.calendar_label})</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono">
                      <span
                        className={`px-2 py-0.5 rounded border font-semibold ${
                          forecastEngine.status === 'FULL'
                            ? 'bg-green-400/10 text-green-400 border-green-400/25'
                            : 'bg-amber-400/10 text-amber-300 border-amber-400/25'
                        }`}
                      >
                        {forecastEngine.status}
                      </span>
                      {typeof forecastEngine.ewma_daily_vol_pct === 'number' && (
                        <span className="px-2 py-0.5 rounded border border-cyan-400/25 bg-cyan-400/10 text-cyan-300 tabular-nums">
                          EWMA σd {forecastEngine.ewma_daily_vol_pct}%
                        </span>
                      )}
                      <span className="text-slate-400 tabular-nums">
                        {forecastEngine.observations_count} dnevnih opažanja
                      </span>
                    </div>
                  </div>

                  <div className="h-px bg-white/[0.07]" />

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-xs">
                    <div className="px-3 py-2 rounded-lg bg-[#0d1016] border border-white/[0.06]">
                      <span className="text-slate-400">Point Model (centralna cena): </span>
                      <strong className="text-white">
                        {forecastEngine.point_model_label || forecastEngine.model_label}
                      </strong>
                    </div>
                    <div className="px-3 py-2 rounded-lg bg-[#0d1016] border border-white/[0.06] flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="text-slate-400">Interval Model (P10–P90): </span>
                        <strong className="text-blue-300">
                          {forecastEngine.interval_model_label || 'Adaptive EWMA + Conformal'}
                        </strong>
                      </div>
                      <span className="text-[10px] text-slate-500">Odvojeno od Swing ciljeva</span>
                    </div>
                  </div>

                  {forecastEngine.selected_model === 'RANDOM_WALK' && (
                    <div className="px-3 py-2 rounded-lg bg-blue-500/5 border border-blue-400/20 text-[11px] text-slate-300 leading-relaxed">
                      <strong className="text-blue-300">Zašto je centralna cena ista za sva 3 perioda:</strong>{' '}
                      Random Walk drži najmanju out-of-sample grešku (0.00% drift), dok se P10–P90 raspon rizika dinamički prilagođava trenutnoj EWMA volatilnosti i skorašnjim greškama kroz vreme.
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-slate-500">
                    <span>Zajednička skala P10–P90 kroz sva 3 horizonta (radi poređenja širine rizika)</span>
                    <div className="flex items-center gap-3">
                      <span className="inline-flex items-center gap-1">
                        <span className="inline-flex items-center gap-0.5">
                          <span className="inline-block w-1.5 h-1.5 rounded-full bg-green-400" />
                          <span className="inline-block w-1.5 h-1.5 rounded-full bg-red-400" />
                        </span>
                        Centralna
                      </span>
                      {spotX !== null && (
                        <span className="inline-flex items-center gap-1">
                          <span className="inline-block w-0.5 h-2.5 bg-slate-300" />
                          Trenutna cena
                        </span>
                      )}
                      <span className="inline-flex items-center gap-1">
                        <span className="inline-block w-3 h-1.5 rounded-sm bg-blue-400/50 border border-blue-400/70" />
                        80% opseg
                      </span>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                    {forecastEngine.horizons.map((h) => {
                      const up = h.expected_change_pct >= 0;
                      const quality =
                        h.interval_quality ||
                        (h.empirical_coverage_pct === null
                          ? 'UNVALIDATED'
                          : h.empirical_coverage_pct >= 75 && h.empirical_coverage_pct <= 87
                            ? 'CALIBRATED'
                            : 'WARNING');
                      const qualityBadgeClass =
                        quality === 'CALIBRATED'
                          ? 'bg-green-400/10 text-green-400 border-green-400/25'
                          : quality === 'WARNING'
                            ? 'bg-amber-400/10 text-amber-300 border-amber-400/25'
                            : 'bg-slate-400/10 text-slate-300 border-white/10';
                      const qualityText =
                        quality === 'CALIBRATED'
                          ? 'KALIBRISAN'
                          : quality === 'WARNING'
                            ? 'UPOZORENJE'
                            : 'NEVALIDIRAN';
                      const covErr =
                        typeof h.coverage_error_pp === 'number'
                          ? h.coverage_error_pp
                          : h.empirical_coverage_pct !== null
                            ? Number((h.empirical_coverage_pct - 80).toFixed(1))
                            : null;
                      const barStart = toBarX(h.interval_low);
                      const barEnd = toBarX(h.interval_high);
                      const barWidth = Math.max(barEnd - barStart, 1.2);
                      const expX = toBarX(h.expected_price);
                      const showStaticDelta =
                        forecastEngine.interval_model === 'ADAPTIVE_EWMA_CONFORMAL' &&
                        typeof h.interval_score === 'number' &&
                        typeof h.static_interval_score === 'number';
                      const staticDeltaBetter =
                        showStaticDelta && (h.interval_score as number) <= (h.static_interval_score as number);

                      return (
                        <div
                          key={h.horizon_days}
                          className="p-3.5 rounded-xl bg-[#0d1016] border border-white/[0.07] space-y-2.5"
                        >
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="font-semibold text-slate-200">
                              {h.horizon_days} {h.calendar_unit}
                            </span>
                            <div className="flex items-center gap-1.5">
                              <span
                                className={`px-1.5 py-0.5 rounded border text-[10px] font-semibold ${qualityBadgeClass}`}
                                title="Ocena istorijske kalibracije u odnosu na nominalnih 80% (cilj ~75–87%)"
                              >
                                {qualityText}
                              </span>
                              <span
                                className={`font-mono font-bold tabular-nums ${
                                  up ? 'text-green-400' : 'text-red-400'
                                }`}
                              >
                                {up ? '+' : ''}
                                {h.expected_change_pct.toFixed(2)}%
                              </span>
                            </div>
                          </div>

                          <div>
                            <div className="text-[11px] text-slate-400">Centralna prognoza</div>
                            <div className="text-base font-bold text-white font-mono tabular-nums mt-0.5">
                              {fmtPrice(h.expected_price)}
                            </div>
                          </div>

                          <div className="p-2 rounded-lg bg-[#131720] border border-white/[0.06] space-y-1.5">
                            <div className="flex items-center justify-between text-[11px] text-slate-400">
                              <span>80% opseg (P10–P90)</span>
                              {typeof h.interval_width_pct === 'number' && (
                                <span className="font-mono text-[10px] text-slate-400 tabular-nums">
                                  Širina {h.interval_width_pct.toFixed(1)}%
                                </span>
                              )}
                            </div>
                            <div className="text-xs font-mono font-semibold text-blue-300 tabular-nums">
                              {fmtPrice(h.interval_low)} – {fmtPrice(h.interval_high)}
                            </div>
                            <svg
                              viewBox="0 0 100 12"
                              className="w-full h-3 overflow-visible"
                              aria-label={`P10–P90 raspon ${fmtPrice(h.interval_low)} do ${fmtPrice(h.interval_high)}`}
                            >
                              <line
                                x1={4}
                                y1={6}
                                x2={96}
                                y2={6}
                                stroke="rgba(255,255,255,0.12)"
                                strokeWidth={2}
                                strokeLinecap="round"
                              />
                              <rect
                                x={barStart}
                                y={3.5}
                                width={barWidth}
                                height={5}
                                rx={2.5}
                                fill="rgba(96,165,250,0.35)"
                                stroke="rgba(96,165,250,0.8)"
                                strokeWidth={0.7}
                              />
                              {spotX !== null && (
                                <line
                                  x1={spotX}
                                  y1={1.5}
                                  x2={spotX}
                                  y2={10.5}
                                  stroke="rgba(226,232,240,0.85)"
                                  strokeWidth={1.1}
                                  strokeLinecap="round"
                                />
                              )}
                              <circle
                                cx={expX}
                                cy={6}
                                r={2.2}
                                fill={up ? '#4ade80' : '#f87171'}
                                stroke="#0d1016"
                                strokeWidth={0.7}
                              />
                            </svg>
                            <div className="flex items-center justify-between text-[10px] font-mono text-slate-500 tabular-nums">
                              <span>
                                {h.interval_pct_low >= 0 ? '+' : ''}
                                {h.interval_pct_low.toFixed(1)}% do {h.interval_pct_high >= 0 ? '+' : ''}
                                {h.interval_pct_high.toFixed(1)}%
                              </span>
                              {typeof h.ewma_horizon_vol_pct === 'number' && (
                                <span title="EWMA volatilnost skalirana na trajanje ovog horizonta">
                                  σ_h {h.ewma_horizon_vol_pct.toFixed(1)}%
                                </span>
                              )}
                            </div>
                          </div>

                          <div className="grid grid-cols-2 gap-2 pt-1 border-t border-white/[0.06] text-[11px] tabular-nums">
                            <div title={`Prosečna istorijska greška centralnog modela isključivo na horizontu od ${h.horizon_days} ${h.calendar_unit}`}>
                              <div className="text-slate-500">Istorijska greška</div>
                              <div className="text-slate-200 font-mono">
                                {h.historical_mape_pct}% ({fmtPrice(h.historical_mae)})
                              </div>
                            </div>
                            <div title="Koliko često je stvarna cena završila unutar P10–P90 opsega (nominalno 80%; u zagradi odstupanje u procentnim poenima)">
                              <div className="text-slate-500">80% pokrivenost</div>
                              <div className="text-slate-200 font-mono">
                                {h.empirical_coverage_pct !== null
                                  ? `${h.empirical_coverage_pct}%`
                                  : `n=${h.sample_count}`}
                                {covErr !== null && (
                                  <span className="text-slate-500 ml-1">
                                    ({covErr >= 0 ? '+' : ''}
                                    {covErr}pp)
                                  </span>
                                )}
                              </div>
                            </div>
                            <div title="Winkler Interval Score u procentnim poenima (niže = bolje). Kažnjava i preširoke opsege i promašaje van P10–P90.">
                              <div className="text-slate-500">Winkler (niže=bolje)</div>
                              <div className="text-slate-200 font-mono flex flex-wrap items-baseline gap-x-1">
                                <span>
                                  {typeof h.interval_score === 'number' ? h.interval_score.toFixed(2) : 'N/A'}
                                </span>
                                {showStaticDelta && (
                                  <span
                                    className={`text-[10px] ${
                                      staticDeltaBetter ? 'text-green-400/90' : 'text-amber-300/90'
                                    }`}
                                    title="Poređenje sa statičkim Conformal baseline modelom (niži rezultat je bolji)"
                                  >
                                    (baza {(h.static_interval_score as number).toFixed(2)})
                                  </span>
                                )}
                              </div>
                            </div>
                            <div title="Stroži test na nezavisnim, nepreklapajućim prozorima bez autokorelacije uzoraka">
                              <div className="text-slate-500">Nepreklapajuće</div>
                              <div className="text-slate-200 font-mono">
                                {typeof h.non_overlapping_coverage_pct === 'number'
                                  ? `${h.non_overlapping_coverage_pct}% (n=${h.non_overlapping_samples || 0})`
                                  : `n=${h.sample_count}`}
                              </div>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  <p className="text-[11px] text-slate-400 leading-relaxed">
                    {forecastEngine.status === 'FULL'
                      ? `Puna out-of-sample evaluacija na ${forecastEngine.observations_count} opažanja (${forecastEngine.calendar_label}) uz h-dnevni embargo${typeof forecastEngine.ewma_lambda === 'number' ? ` i EWMA λ=${forecastEngine.ewma_lambda}` : ''}.`
                      : `Eksperimentalni režim na ${forecastEngine.observations_count} opažanja (preporučeno ${forecastEngine.min_recommended_observations}–750) uz h-dnevni embargo${typeof forecastEngine.ewma_lambda === 'number' ? ` i EWMA λ=${forecastEngine.ewma_lambda}` : ''}.`}
                  </p>
                </div>

                {(forecastEngine.model_scores.length > 0 || (forecastEngine.interval_scores?.length ?? 0) > 0) && (
                  <div className="p-4 rounded-xl bg-[#131720] border border-white/[0.08] space-y-3">
                    <div className="space-y-0.5">
                      <div className="text-xs font-semibold text-white">
                        Model Validation (Out-of-Sample Rolling Evaluacija · h-dnevni embargo)
                      </div>
                      <div className="text-[11px] text-slate-400">
                        Prosečne metrike preko sva 3 horizonta (3D, 7D, 14D). Za rezultate po pojedinačnom horizontu pogledaj kartice iznad.
                      </div>
                    </div>

                    {forecastEngine.model_scores.length > 0 && (
                      <div className="space-y-1.5">
                        <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                          Centralni modeli (Point Accuracy)
                        </div>
                        <div className="divide-y divide-white/[0.06]">
                          {forecastEngine.model_scores.map((m) => {
                            const isWinner = m.model === (forecastEngine.point_model || forecastEngine.selected_model);
                            return (
                              <div
                                key={m.model}
                                className="py-2 first:pt-1 last:pb-0 flex flex-wrap items-center justify-between gap-2 text-xs"
                              >
                                <div className="flex items-center gap-2">
                                  <span
                                    className={`font-medium ${
                                      isWinner ? 'text-blue-300 font-semibold' : 'text-slate-300'
                                    }`}
                                  >
                                    {m.label}
                                  </span>
                                  {isWinner && (
                                    <span className="px-1.5 py-0.5 rounded bg-blue-500/15 border border-blue-400/25 text-[10px] font-semibold text-blue-300">
                                      IZABRAN (POINT)
                                    </span>
                                  )}
                                </div>
                                <div className="font-mono text-[11px] text-slate-400 tabular-nums">
                                  MAPE: <strong className="text-slate-200">{m.avg_mape_pct}%</strong>
                                  {typeof m.avg_mae_pct === 'number' && (
                                    <>
                                      {' '}· MAE%: <strong className="text-slate-200">{m.avg_mae_pct}%</strong>
                                    </>
                                  )}{' '}
                                  · RMSE: <strong className="text-slate-200">{m.avg_rmse_pct}%</strong>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {forecastEngine.interval_scores && forecastEngine.interval_scores.length > 0 && (
                      <div className="space-y-1.5 pt-2 border-t border-white/[0.07]">
                        <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                          Intervalni modeli (Kalibracija & Širina · Nominalno 80%)
                        </div>
                        <div className="divide-y divide-white/[0.06]">
                          {forecastEngine.interval_scores.map((im) => {
                            const isWinner = im.model === forecastEngine.interval_model;
                            return (
                              <div
                                key={im.model}
                                className="py-2 first:pt-1 last:pb-0 flex flex-wrap items-center justify-between gap-2 text-xs"
                              >
                                <div className="flex items-center gap-2">
                                  <span
                                    className={`font-medium ${
                                      isWinner ? 'text-cyan-300 font-semibold' : 'text-slate-300'
                                    }`}
                                  >
                                    {im.label}
                                  </span>
                                  {isWinner && (
                                    <span className="px-1.5 py-0.5 rounded bg-cyan-500/15 border border-cyan-400/25 text-[10px] font-semibold text-cyan-300">
                                      IZABRAN (INTERVAL)
                                    </span>
                                  )}
                                </div>
                                <div className="font-mono text-[11px] text-slate-400 tabular-nums">
                                  Pokrivenost:{' '}
                                  <strong className="text-slate-200">
                                    {im.avg_coverage_pct !== null ? `${im.avg_coverage_pct}%` : 'N/A'}
                                  </strong>
                                  {im.coverage_error_pp !== null && (
                                    <span className="text-slate-500 ml-1">
                                      ({im.coverage_error_pp >= 0 ? '+' : ''}
                                      {im.coverage_error_pp}pp)
                                    </span>
                                  )}{' '}
                                  · Širina: <strong className="text-slate-200">{im.avg_width_pct}%</strong> · Winkler Score:{' '}
                                  <strong className="text-slate-200">{im.avg_interval_score}</strong>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </>
              );
            })()}
        </div>
      )}

      <IndicatorDetailModal
        indicatorId={activeGuideIndicator}
        context={guideContext}
        onClose={() => setActiveGuideIndicator(null)}
        onSelectIndicator={setActiveGuideIndicator}
        onAskExplore={onAskExplore}
      />

      <AppGuideModal
        isOpen={appGuideOpen}
        onClose={() => setAppGuideOpen(false)}
        onJumpToIndicatorGuide={jumpToMarketGuide}
      />

      <TradePlanModal
        isOpen={tradePlanOpen}
        mode="create"
        asset={{
          id: assetId,
          name: asset.name || 'Nepoznato',
          ticker,
          asset_type: assetType,
          current_price: currentPrice,
        }}
        tradeSetup={tradeSetup}
        defaultCapitalUsd={Number(capitalInput) > 0 ? Number(capitalInput) : 10000}
        onClose={() => setTradePlanOpen(false)}
        onSave={handleSaveTradePlan}
      />
    </div>
  );
}
