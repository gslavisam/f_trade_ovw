export type AssetType = 'crypto' | 'stock' | 'index' | 'commodity';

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

export type DiscoveryMode = 'trending' | 'most_traded' | 'movers';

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
  is_custom?: boolean;
}

export interface SearchAssetResult {
  id: string;
  name: string;
  ticker: string;
  asset_type: AssetType | string;
  icon?: string;
}

export type TrendRegime =
  | 'STRONG_UPTREND'
  | 'UPTREND'
  | 'TRANSITION'
  | 'RANGE'
  | 'DOWNTREND'
  | 'STRONG_DOWNTREND'
  | 'STABLECOIN';

export type MarketOutlook = 'BULLISH' | 'NEUTRAL' | 'BEARISH';
export type TradeAction = 'BUY' | 'WAIT' | 'HOLD' | 'REDUCE' | 'SELL';
export type SetupStatus = 'CONFIRMED' | 'CONDITIONAL' | 'INVALIDATED' | 'INSUFFICIENT_DATA';
export type SetupQuality = 'ACCEPTABLE_RR' | 'MARGINAL_SETUP' | 'REJECT_SETUP' | 'ENTRY_CAUTION';

export type NewsEventType =
  | 'EARNINGS'
  | 'GUIDANCE'
  | 'REGULATORY'
  | 'LITIGATION'
  | 'MA_DEAL'
  | 'ANALYST'
  | 'SEC_FILING'
  | 'MACRO'
  | 'MARKET_MOVE'
  | 'GENERAL';

export interface PricePoint {
  date: string;
  ts?: number;
  price: number;
  open?: number;
  high?: number;
  low?: number;
  volume?: number;
}

export interface NewsHeadline {
  text: string;
  sentiment: string;
  link?: string;
  source?: string;
  age_label?: string;
  pub_ts?: number;
  event_type?: NewsEventType;
}

export interface DataQualityInfo {
  status: 'VERIFIED' | 'STALE' | 'INSUFFICIENT_DATA';
  bars_count: number;
  min_bars_required: number;
  as_of: string;
  as_of_label: string;
  session: 'REGULAR' | 'PRE' | 'POST' | 'CLOSED' | '24/7' | 'UNKNOWN';
  currency: string;
  source: string;
  adjustment: 'SPLIT_ADJUSTED' | 'UNADJUSTED';
  missing_fields: string[];
  stale_market_note?: string;
}

export interface PolymarketItem {
  question: string;
  odds: string;
}

export interface TradeStrategyBranch {
  name: 'PULLBACK' | 'BREAKOUT';
  label: string;
  direction: 'LONG' | 'SHORT';
  status: 'ACTIVE' | 'CONDITIONAL' | 'WAIT' | 'INVALIDATED';
  condition: string;
  entry_low: number;
  entry_high: number;
  stop_loss: number;
  target_1: number;
  target_2: number;
  risk_reward: number;
  net_risk_reward: number;
  invalidation: string;
}

export interface StablecoinMetrics {
  peg_target: number;
  peg_deviation_pct: number;
  peg_status: 'PEGGED' | 'MINOR_DEPEG' | 'DEPEG_RISK';
  volume_24h_usd: number;
  issuer_risk_note: string;
}

export interface SwingTradeSetup {
  direction: 'LONG' | 'SHORT' | 'NEUTRAL';
  horizon: string;
  probability_status?: 'NOT_ESTIMATED';
  probability_note?: string;
  entry_ref: number;
  entry_low: number;
  entry_high: number;
  stop_loss: number;
  target_1: number;
  target_2: number;
  risk_reward: number;
  net_risk_reward?: number;
  rr_entry_low?: number;
  rr_entry_high?: number;
  soft_invalidation?: number;
  structural_blocker?: number;
  structural_blocker_label?: string;
  structural_rr?: number;
  atr14: number;
  atr_pct: number;
  support_level: number;
  resistance_level: number;
  setup_quality?: SetupQuality;
  entry_caution?: boolean;
  entry_caution_reason?: string;
  dist_to_resistance_atr?: number;
  dist_to_support_atr?: number;
  breakout_confirmed?: boolean;
  pullback_strategy?: TradeStrategyBranch;
  breakout_strategy?: TradeStrategyBranch;
}

export interface OrderBookZones {
  mid_price: number;
  bid_usd_2pct: number;
  ask_usd_2pct: number;
  bid_usd_5pct: number;
  ask_usd_5pct: number;
  imbalance_2pct: number;
  support_wall_price: number;
  support_wall_usd: number;
  resistance_wall_price: number;
  resistance_wall_usd: number;
  summary: string;
}

export interface BinanceFuturesMetrics {
  symbol: string;
  funding_rate_pct: number;
  mark_price: number;
  open_interest: number;
  open_interest_usd: number;
  bias: 'LONG_CROWDED' | 'SHORT_CROWDED' | 'NEUTRAL';
}

export interface RelativeStrengthInfo {
  benchmark: string;
  asset_return_30d: number;
  benchmark_return_30d: number;
  spread_pct: number;
  status: 'OUTPERFORM' | 'UNDERPERFORM' | 'INLINE';
  return_5d?: number | null;
  benchmark_return_5d?: number | null;
  spread_5d?: number | null;
  return_60d?: number | null;
  benchmark_return_60d?: number | null;
  spread_60d?: number | null;
  beta_1y?: number | null;
  realized_vol_1y_pct?: number | null;
  max_drawdown_1y_pct?: number | null;
}

export interface MarketStructureInfo {
  nearest_support: number;
  nearest_resistance: number;
  support_levels: number[];
  resistance_levels: number[];
  dist_to_support_pct: number;
  dist_to_support_atr: number;
  dist_to_resistance_pct: number;
  dist_to_resistance_atr: number;
  breakout_confirmed: boolean;
  entry_caution: boolean;
  entry_caution_reason?: string;
}

export interface SecFilingItem {
  form: string;
  filing_date: string;
  description?: string;
  url?: string;
}

export interface SecQuarterMetrics {
  form: string;
  fiscal_period_end: string;
  filed_date: string;
  revenue?: number | null;
  operating_income?: number | null;
  operating_margin_pct?: number | null;
  net_income?: number | null;
  eps_diluted?: number | null;
  free_cash_flow?: number | null;
}

export interface SecEdgarFundamentals {
  ticker: string;
  cik: string;
  entity_name: string;
  fiscal_period_end?: string;
  latest_form?: string;
  valuation_basis?: 'TTM' | 'ANNUAL_FILING';
  valuation_period_label?: string;
  revenue?: number | null;
  operating_income?: number | null;
  operating_margin_pct?: number | null;
  net_income?: number | null;
  eps_diluted?: number | null;
  cash_and_equivalents?: number | null;
  total_debt?: number | null;
  net_debt?: number | null;
  operating_cash_flow?: number | null;
  capex?: number | null;
  free_cash_flow?: number | null;
  ttm_revenue?: number | null;
  ttm_operating_income?: number | null;
  ttm_free_cash_flow?: number | null;
  ttm_period_label?: string;
  latest_quarter?: SecQuarterMetrics | null;
  shares_outstanding?: number | null;
  computed_market_cap?: number | null;
  price_to_sales?: number | null;
  fcf_yield_pct?: number | null;
  fcf_yield_formula?: string;
  ev_to_ebit?: number | null;
  recent_filings: SecFilingItem[];
  source: 'SEC EDGAR';
  as_of_filing_date?: string;
  note?: string;
}

export interface MacroMetricPoint {
  symbol: string;
  label: string;
  value: number;
  change_1d_pct: number;
  change_20d_pct: number;
  unit: '' | '%';
}

export interface MacroContextInfo {
  dxy: MacroMetricPoint | null;
  us10y: MacroMetricPoint | null;
  regime: string;
  summary: string;
}

export interface SignalExplanation {
  why_signal: string;
  what_changes: string;
  main_risk: string;
}

export type TradingViewSignalLabel =
  | 'STRONG_BUY'
  | 'BUY'
  | 'NEUTRAL'
  | 'SELL'
  | 'STRONG_SELL';

export interface TradingViewConsensusInfo {
  symbol: string;
  technicals_score: number;
  technicals_label: TradingViewSignalLabel;
  ma_label: TradingViewSignalLabel;
  oscillators_label: TradingViewSignalLabel;
  analyst_rating_mark?: number | null;
  analyst_rating_label?: TradingViewSignalLabel | null;
  analyst_total?: number | null;
  analyst_counts?: {
    strong_buy: number;
    buy: number;
    hold: number;
    underperform: number;
    sell: number;
  } | null;
  price_target_avg?: number | null;
  price_target_low?: number | null;
  price_target_median?: number | null;
  price_target_high?: number | null;
  price_target_upside_pct?: number | null;
  source: 'TradingView Scanner';
}

export type ForecastModelName =
  | 'RANDOM_WALK'
  | 'EXPONENTIAL_SMOOTHING'
  | 'REGULARIZED_TREND_REGRESSION';

export interface HorizonForecastResult {
  horizon_days: 3 | 7 | 14;
  calendar_unit: 'trgovačkih dana' | 'kalendarskih dana';
  expected_price: number;
  expected_change_pct: number;
  interval_low: number;
  interval_high: number;
  interval_pct_low: number;
  interval_pct_high: number;
  nominal_coverage_pct: 80;
  empirical_coverage_pct: number | null;
  historical_mape_pct: number;
  historical_mae: number;
  sample_count: number;
}

export interface ForecastEngineResult {
  status: 'FULL' | 'EXPERIMENTAL' | 'INSUFFICIENT_HISTORY' | 'NOT_APPLICABLE';
  observations_count: number;
  min_recommended_observations: number;
  min_experimental_observations: number;
  calendar_label: 'trgovački dani' | 'kalendarski dani';
  selected_model: ForecastModelName | null;
  model_label: string;
  model_scores: Array<{
    model: ForecastModelName;
    label: string;
    avg_mape_pct: number;
    avg_rmse_pct: number;
  }>;
  horizons: HorizonForecastResult[];
  note: string;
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
  relative_strength?: RelativeStrengthInfo | null;
  macro_context?: MacroContextInfo | null;
  earnings_alert?: boolean;
  earnings_headline?: string;
  sentiment_category: string;
  overall_sentiment: number;
  headlines: NewsHeadline[];
  polymarket: PolymarketItem[];
  is_stablecoin?: boolean;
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
  l2_zones?: OrderBookZones | null;
  earnings_alert?: boolean;
  earnings_headline?: string;
  is_stablecoin?: boolean;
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
}

export interface LiveTrackedItem extends TrackedSnapshot {
  live_price: number;
  actual_change_pct: number;
  directed_return_pct: number;
  expected_change_pct: number;
  status: 'TARGET_HIT' | 'STOP_HIT' | 'ON_TRACK' | 'OFF_TRACK';
}

export interface TrackerLiveResponse {
  items: LiveTrackedItem[];
  summary: {
    total: number;
    on_track_count: number;
    target_hits: number;
    win_rate_pct: number;
    avg_return_pct: number;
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
