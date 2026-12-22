export type AssetType = 'crypto' | 'stock' | 'index' | 'commodity';
export type InstrumentKind = 'equity' | 'etf';
export type MacroRiskMood = 'RISK_ON' | 'NEUTRAL' | 'RISK_OFF';

export const CURATED_ETF_CATALOG: ReadonlyArray<{
  ticker: string;
  name: string;
  sector: string;
}> = [
  { ticker: 'XLK', name: 'Technology Select Sector SPDR Fund', sector: 'Tehnologija' },
  { ticker: 'XLE', name: 'Energy Select Sector SPDR Fund', sector: 'Energija' },
  { ticker: 'XLF', name: 'Financial Select Sector SPDR Fund', sector: 'Finansije' },
  { ticker: 'XLV', name: 'Health Care Select Sector SPDR Fund', sector: 'Zdravstvo' },
  { ticker: 'XLI', name: 'Industrial Select Sector SPDR Fund', sector: 'Industrija' },
  { ticker: 'SMH', name: 'VanEck Semiconductor ETF', sector: 'Poluprovodnici' },
  { ticker: 'SPY', name: 'SPDR S&P 500 ETF Trust', sector: 'Široko tržište' },
  { ticker: 'QQQ', name: 'Invesco QQQ Trust', sector: 'Nasdaq 100' },
  { ticker: 'IWM', name: 'iShares Russell 2000 ETF', sector: 'Small Cap' },
  { ticker: 'TLT', name: 'iShares 20+ Year Treasury Bond ETF', sector: 'Obveznice' },
  { ticker: 'GLD', name: 'SPDR Gold Shares', sector: 'Zlato ETF' },
  { ticker: 'SLV', name: 'iShares Silver Trust', sector: 'Srebro ETF' },
];

const ETF_TICKER_SET = new Set<string>([
  ...CURATED_ETF_CATALOG.map((e) => e.ticker),
  'XLP',
  'XLY',
  'XLU',
  'XLB',
  'XLRE',
  'XLC',
  'DIA',
  'VOO',
  'VTI',
  'VEA',
  'EEM',
  'IEF',
  'SHY',
  'HYG',
  'LQD',
  'USO',
  'UNG',
  'ARKK',
  'GDX',
  'SOXX',
]);

export function isEtfAsset(
  tickerOrId?: string,
  name?: string,
  assetType?: string
): boolean {
  const normType = (assetType || '').trim().toLowerCase();
  if (normType && normType !== 'stock') return false;
  const upper = (tickerOrId || '').trim().toUpperCase();
  if (upper && ETF_TICKER_SET.has(upper)) return true;
  const n = (name || '').trim();
  if (
    n &&
    /\b(ETF|SPDR|iShares|Invesco QQQ|VanEck|Select Sector|Treasury Bond ETF)\b/i.test(n)
  ) {
    return true;
  }
  return false;
}

export type {
  AssetClassKey,
  AssetClassProfile,
  EtfProfileInfo,
  FuturesContractMetadata,
  FuturesRiskEvaluation,
} from './assetClassRules.ts';

export {
  derivePortfolioActionNote,
  evaluateFuturesContractRisk,
  isTokenizedRwaAsset,
  resolveAssetClassProfile,
  resolveEtfProfile,
  resolveFuturesContract,
  resolveIndexProxyHint,
} from './assetClassRules.ts';

export type TrendRegime =
  | 'STRONG_UPTREND'
  | 'UPTREND'
  | 'TRANSITION'
  | 'RANGE'
  | 'DOWNTREND'
  | 'STRONG_DOWNTREND'
  | 'STABLECOIN'
  | 'TOKENIZED_RWA';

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
  | 'DIVIDEND'
  | 'CORPORATE'
  | 'SEC_FILING'
  | 'MACRO'
  | 'MARKET_MOVE'
  | 'GENERAL';

export interface RssHeadlineItem {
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
  days_ago?: number;
  is_future_dated?: boolean;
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

export interface SecCompanyProfile {
  sic?: string;
  sic_description?: string;
  exchanges?: string[];
  category?: string;
  headquarters?: string;
  fiscal_year_end?: string;
  website?: string;
  investor_website?: string;
  former_name?: string;
}

export interface SecEdgarFundamentals {
  ticker: string;
  cik: string;
  entity_name: string;
  company_profile?: SecCompanyProfile | null;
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
  short_term_investments?: number | null;
  cash_and_short_term_investments?: number | null;
  total_debt?: number | null;
  net_debt?: number | null;
  net_debt_incl_sti?: number | null;
  cash_coverage_pct?: number | null;
  balance_sheet_date?: string;
  balance_sheet_scope?: string;
  operating_cash_flow?: number | null;
  capex?: number | null;
  free_cash_flow?: number | null;
  ttm_revenue?: number | null;
  ttm_operating_income?: number | null;
  ttm_net_income?: number | null;
  ttm_operating_cash_flow?: number | null;
  ttm_capex?: number | null;
  ttm_free_cash_flow?: number | null;
  ttm_period_label?: string;
  one_time_gain_anomaly?: {
    detected: boolean;
    net_income: number;
    operating_income: number;
    period_label: string;
    note: string;
  } | null;
  filing_date_check?: {
    checked_against: string;
    all_filings_past_or_today: boolean;
    future_dated_count: number;
    note: string;
  } | null;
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
  stop_distance_pct?: number;
  position_size_pct?: number;
  risk_based_size_pct?: number;
  capped_position_size_pct?: number;
  exposure_cap_pct?: number;
  is_exposure_capped?: boolean;
  effective_risk_pct?: number;
  invalidation: string;
}

export interface RiskBreakdownInfo {
  overall_level: 'LOW' | 'MEDIUM' | 'HIGH';
  market_trend_risk: string;
  volatility_risk: string;
  position_risk: string;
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

export interface MacroMetricPoint {
  symbol: string;
  label: string;
  value: number;
  change_1d_pct: number;
  change_20d_pct: number;
  unit: '' | '%';
  as_of_ts?: number;
}

export interface MacroContextInfo {
  dxy: MacroMetricPoint | null;
  us10y: MacroMetricPoint | null;
  vix?: MacroMetricPoint | null;
  risk_mood?: MacroRiskMood;
  risk_mood_label?: string;
  regime: string;
  summary: string;
  as_of_iso?: string;
  as_of_label?: string;
}

export interface OptionsContextInfo {
  symbol: string;
  source: 'Deribit' | 'Binance Options' | 'Nasdaq';
  nearest_expiry: string;
  days_to_expiry: number;
  atm_iv_pct: number | null;
  expected_move_pct: number | null;
  expected_move_low: number | null;
  expected_move_high: number | null;
  put_call_oi_ratio: number | null;
  put_call_vol_ratio: number | null;
  total_call_oi: number;
  total_put_oi: number;
  total_oi: number;
  call_wall: number | null;
  put_wall: number | null;
  max_pain: number | null;
  contracts_count: number;
  spot_ref: number;
  summary: string;
  hedging_note: string;
  as_of_iso: string;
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

export interface TradingViewTimeframeSignal {
  score: number;
  label: TradingViewSignalLabel;
}

export interface TradingViewConsensusInfo {
  symbol: string;
  technicals_score: number;
  technicals_label: TradingViewSignalLabel;
  ma_label: TradingViewSignalLabel;
  oscillators_label: TradingViewSignalLabel;
  mtf?: {
    h1?: TradingViewTimeframeSignal | null;
    h4?: TradingViewTimeframeSignal | null;
    d1: TradingViewTimeframeSignal;
    w1?: TradingViewTimeframeSignal | null;
  } | null;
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

export type IntervalModelName = 'ADAPTIVE_EWMA_CONFORMAL' | 'STATIC_EMPIRICAL_CONFORMAL';

export type IntervalQualityStatus = 'CALIBRATED' | 'WARNING' | 'UNVALIDATED';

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
  // Forecast Engine v2 metrics
  interval_model?: IntervalModelName;
  interval_model_label?: string;
  interval_width_pct?: number;
  interval_score?: number;
  coverage_error_pp?: number | null;
  non_overlapping_coverage_pct?: number | null;
  non_overlapping_samples?: number;
  interval_quality?: IntervalQualityStatus;
  ewma_daily_vol_pct?: number | null;
  ewma_horizon_vol_pct?: number | null;
  static_empirical_coverage_pct?: number | null;
  static_interval_score?: number | null;
}

export interface ForecastEngineResult {
  status: 'FULL' | 'EXPERIMENTAL' | 'INSUFFICIENT_HISTORY' | 'NOT_APPLICABLE';
  engine_version?: 'v2';
  observations_count: number;
  min_recommended_observations: number;
  min_experimental_observations: number;
  calendar_label: 'trgovački dani' | 'kalendarski dani';
  selected_model: ForecastModelName | null;
  model_label: string;
  point_model?: ForecastModelName | null;
  point_model_label?: string;
  interval_model?: IntervalModelName | null;
  interval_model_label?: string;
  ewma_lambda?: number;
  ewma_daily_vol_pct?: number | null;
  model_scores: Array<{
    model: ForecastModelName;
    label: string;
    avg_mape_pct: number;
    avg_rmse_pct: number;
    avg_mae_pct?: number;
  }>;
  interval_scores?: Array<{
    model: IntervalModelName;
    label: string;
    avg_coverage_pct: number | null;
    avg_width_pct: number;
    avg_interval_score: number;
    coverage_error_pp: number | null;
  }>;
  horizons: HorizonForecastResult[];
  note: string;
}

