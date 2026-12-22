import type {
  AssetClassKey,
  AssetType,
  BinanceFuturesMetrics,
  DataQualityInfo,
  EtfProfileInfo,
  ForecastEngineResult,
  FuturesContractMetadata,
  InstrumentKind,
  MacroContextInfo,
  MarketOutlook,
  MarketStructureInfo,
  OptionsContextInfo,
  OrderBookZones,
  RelativeStrengthInfo,
  RiskBreakdownInfo,
  RssHeadlineItem,
  SecEdgarFundamentals,
  SetupQuality,
  SetupStatus,
  SignalExplanation,
  StablecoinMetrics,
  SwingTradeSetup,
  TradeAction,
  TradingViewConsensusInfo,
  TrendRegime,
} from '../shared/types.ts';

export {
  CURATED_ETF_CATALOG,
  derivePortfolioActionNote,
  evaluateFuturesContractRisk,
  isEtfAsset,
  isTokenizedRwaAsset,
  resolveAssetClassProfile,
  resolveEtfProfile,
  resolveFuturesContract,
  resolveIndexProxyHint,
} from '../shared/types.ts';

export type {
  AssetClassKey,
  AssetClassProfile,
  AssetType,
  BinanceFuturesMetrics,
  DataQualityInfo,
  EtfProfileInfo,
  ForecastEngineResult,
  ForecastModelName,
  FuturesContractMetadata,
  FuturesRiskEvaluation,
  HorizonForecastResult,
  InstrumentKind,
  IntervalModelName,
  IntervalQualityStatus,
  MacroContextInfo,
  MacroMetricPoint,
  MacroRiskMood,
  MarketOutlook,
  MarketStructureInfo,
  NewsEventType,
  OptionsContextInfo,
  OrderBookZones,
  RelativeStrengthInfo,
  RiskBreakdownInfo,
  SecEdgarFundamentals,
  SecFilingItem,
  SecQuarterMetrics,
  SetupQuality,
  SetupStatus,
  SignalExplanation,
  StablecoinMetrics,
  SwingTradeSetup,
  TradeAction,
  TradeStrategyBranch,
  TradingViewConsensusInfo,
  TradingViewSignalLabel,
  TrendRegime,
} from '../shared/types.ts';

export type NewsHeadline = RssHeadlineItem;

export interface StatCard {
  title: string;
  value: number;
  subtitle: string;
  icon: string;
  color: string;
  format: string;
}

export interface GlobalMarketResponse {
  asset_type: string;
  cards: StatCard[];
}

export type DiscoveryMode = 'trending' | 'most_traded' | 'movers' | 'etf';

export interface MarketAsset {
  id: string;
  name: string;
  ticker: string;
  current_price: number;
  market_cap?: number;
  volume_24h?: number;
  change_24h: number;
  icon?: string;
  asset_type: AssetType | string;
  instrument_kind?: InstrumentKind;
  is_custom?: boolean;
}

export interface SearchAssetResult {
  id: string;
  name: string;
  ticker: string;
  asset_type: AssetType | string;
  instrument_kind?: InstrumentKind;
  icon?: string;
}

export interface PricePoint {
  date: string;
  ts?: number;
  price: number;
  open?: number;
  high?: number;
  low?: number;
  volume?: number;
}

export interface PolymarketItem {
  question: string;
  odds: string;
}

export interface ScreenerAsset extends MarketAsset {
  trend_regime: TrendRegime;
  recommendation: string;
  market_outlook?: MarketOutlook;
  trade_action?: TradeAction;
  setup_status?: SetupStatus;
  setup_quality?: SetupQuality;
  entry_caution?: boolean;
  entry_caution_reason?: string;
  stance: string;
  risk_level: string;
  rsi14: number | null;
  rsi_caution: 'OVERSOLD_SELL' | 'OVERBOUGHT_BUY' | null;
  adx14?: number | null;
  rvol: number | null;
  obv_trend: 'AKUMULACIJA' | 'DISTRIBUCIJA' | 'NEUTRALNO';
  atr_pct: number;
  direction: 'LONG' | 'SHORT' | 'NEUTRAL';
  entry_low: number;
  entry_high: number;
  stop_loss: number;
  target_1: number;
  target_2: number;
  model_confidence: number;
  risk_reward: number;
  net_risk_reward?: number;
  best_rr: number;
  rr_meets_2: boolean;
  dist_to_entry_pct: number;
  target_pct: number;
  in_entry_zone: boolean;
  earnings_alert: boolean;
  data_quality_status?: DataQualityInfo['status'];
  is_stablecoin?: boolean;
  is_tokenized_rwa?: boolean;
  is_etf?: boolean;
  asset_class_key?: AssetClassKey;
  etf_profile?: EtfProfileInfo | null;
  futures_contract?: FuturesContractMetadata | null;
  index_proxy_hint?: string | null;
  portfolio_action?: string;
  confirmation_status?: 'CONFIRMED' | 'BREAKOUT_WAIT' | 'WALL_CAUTION' | 'NEUTRAL';
  stablecoin_metrics?: StablecoinMetrics | null;
}

export interface AssetTelemetry {
  indicators: Record<string, number | null>;
  trade_setup?: SwingTradeSetup | null;
  market_structure?: MarketStructureInfo | null;
  data_quality?: DataQualityInfo | null;
  sec_fundamentals?: SecEdgarFundamentals | null;
  trend_regime?: TrendRegime;
  momentum_confirmation?: string;
  divergence?: 'BULLISH' | 'BEARISH' | 'NONE';
  macd_hist_direction?: 'RISING' | 'FALLING' | 'FLAT' | 'UNKNOWN';
  rvol?: number | null;
  obv_trend?: 'AKUMULACIJA' | 'DISTRIBUCIJA' | 'NEUTRALNO';
  obv_trend_pct?: number | null;
  order_book: string;
  l2_zones?: OrderBookZones | null;
  futures?: BinanceFuturesMetrics | null;
  options_context?: OptionsContextInfo | null;
  relative_strength?: RelativeStrengthInfo | null;
  macro_context?: MacroContextInfo | null;
  earnings_alert?: boolean;
  earnings_headline?: string;
  sentiment_category: string;
  overall_sentiment: number;
  headlines: NewsHeadline[];
  polymarket: PolymarketItem[];
  is_stablecoin?: boolean;
  is_tokenized_rwa?: boolean;
  asset_class_key?: AssetClassKey;
  etf_profile?: EtfProfileInfo | null;
  futures_contract?: FuturesContractMetadata | null;
  index_proxy_hint?: string | null;
  stablecoin_metrics?: StablecoinMetrics | null;
  signal_explanation?: SignalExplanation | null;
  forecast_engine?: ForecastEngineResult | null;
  tradingview_consensus?: TradingViewConsensusInfo | null;
}

export interface AIAnalysisResult {
  news_sentiment?: {
    score?: string;
    headline?: string;
  };
  stance?: string;
  market_outlook?: MarketOutlook;
  trade_action?: TradeAction;
  setup_status?: SetupStatus;
  setup_quality?: SetupQuality;
  summary?: string;
  catalysts?: string[];
  recommendation?: string;
  risk_level?: string;
  risk_breakdown?: RiskBreakdownInfo | null;
  forecast?: {
    expected?: number;
    bull?: number;
    bear?: number;
    confidence?: number;
  };
  trade_setup?: SwingTradeSetup;
  market_structure?: MarketStructureInfo | null;
  tradingview_consensus?: TradingViewConsensusInfo | null;
  data_quality?: DataQualityInfo | null;
  sec_fundamentals?: SecEdgarFundamentals | null;
  trend_regime?: TrendRegime;
  momentum_confirmation?: string;
  divergence?: 'BULLISH' | 'BEARISH' | 'NONE';
  macd_hist_direction?: 'RISING' | 'FALLING' | 'FLAT' | 'UNKNOWN';
  rvol?: number | null;
  obv_trend?: 'AKUMULACIJA' | 'DISTRIBUCIJA' | 'NEUTRALNO';
  relative_strength?: RelativeStrengthInfo | null;
  macro_context?: MacroContextInfo | null;
  futures?: BinanceFuturesMetrics | null;
  options_context?: OptionsContextInfo | null;
  l2_zones?: OrderBookZones | null;
  earnings_alert?: boolean;
  earnings_headline?: string;
  is_stablecoin?: boolean;
  is_tokenized_rwa?: boolean;
  asset_class_key?: AssetClassKey;
  etf_profile?: EtfProfileInfo | null;
  futures_contract?: FuturesContractMetadata | null;
  index_proxy_hint?: string | null;
  portfolio_action?: string;
  stablecoin_metrics?: StablecoinMetrics | null;
  horizon_label?: string;
  probability_status?: 'NOT_ESTIMATED';
  probability_note?: string;
  signal_explanation?: SignalExplanation | null;
}

export interface TrackedSnapshot {
  id: number;
  asset_id: string;
  asset_name: string;
  ticker: string;
  asset_type: string;
  current_price: number;
  expected_price_7d: number;
  bull_case: number;
  bear_case: number;
  stop_loss?: number;
  target_price?: number;
  risk_reward?: number;
  stance?: string;
  model_confidence: number;
  tracked_at: string;
  strategy_label?: string;
  target_price_2?: number;
  position_size_pct?: number;
  position_size_usd?: number;
  notes?: string;
  position_status?: 'OPEN' | 'CLOSED';
  exit_price?: number;
  closed_at?: string;
}

export interface LiveTrackedItem extends TrackedSnapshot {
  live_price: number;
  actual_change_pct: number;
  directed_return_pct: number;
  expected_change_pct: number;
  pnl_usd?: number;
  status: 'TARGET_HIT' | 'STOP_HIT' | 'ON_TRACK' | 'OFF_TRACK' | 'CLOSED';
}

export interface TrackerLiveResponse {
  items: LiveTrackedItem[];
  summary: {
    total: number;
    open_count?: number;
    closed_count?: number;
    on_track_count: number;
    target_hits: number;
    win_rate_pct: number;
    avg_return_pct: number;
    total_pnl_usd?: number;
  };
  storage?: {
    engine: string;
    path: string;
    persistent: boolean;
  };
}

export interface ReportSummary {
  id: number;
  instrument_name: string;
  asset_type: string;
  ticker: string;
  current_price: number;
  ai_provider: string;
  preview: string;
  created_at: string;
}

export interface FullReport extends ReportSummary {
  report_text: string;
}

export interface DashboardContext {
  asset_type: AssetType;
  instrument_name: string;
  ticker: string;
}

export interface ExplorePromptTrigger {
  id: number;
  prompt: string;
}
