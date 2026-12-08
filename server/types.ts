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
  ttm_net_income?: number | null;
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

export interface MarketAssetItem {
  id: string;
  name: string;
  ticker: string;
  current_price: number;
  market_cap: number;
  volume_24h: number;
  change_24h: number;
  icon: string;
  asset_type: string;
  is_custom?: boolean;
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

export interface ReportNarrativeEnrichment {
  daily_driver_summary: string;
  anomaly_commentary?: string | null;
  signal_conflict_synthesis: string;
  key_news_catalysts: Array<{
    headline_topic: string;
    impact: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
    why_it_matters: string;
  }>;
}

export interface ScreenerItem extends MarketAssetItem {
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

const STABLECOIN_TICKERS = new Set([
  'USDT',
  'USDC',
  'DAI',
  'FDUSD',
  'TUSD',
  'BUSD',
  'USDP',
  'GUSD',
  'PYUSD',
  'USDE',
  'FRAX',
  'LUSD',
  'CRVUSD',
  'USDG',
  'RLUSD',
  'EURC',
  'USDD',
]);

const STABLECOIN_IDS = new Set([
  'tether',
  'usd-coin',
  'dai',
  'first-digital-usd',
  'true-usd',
  'binance-usd',
  'paxos-standard',
  'gemini-dollar',
  'paypal-usd',
  'ethena-usde',
  'frax',
  'liquity-usd',
  'usd1-wlfi',
  'ripple-usd',
  'euro-coin',
  'usdd',
]);

export function isStablecoinAsset(
  id?: string,
  ticker?: string,
  name?: string,
  assetType?: string
): boolean {
  if (assetType && assetType.toLowerCase() !== 'crypto') return false;
  const t = (ticker || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  const i = (id || '').trim().toLowerCase();
  const n = (name || '').trim().toLowerCase();
  if (STABLECOIN_TICKERS.has(t) || STABLECOIN_IDS.has(i)) return true;
  if (n.includes('tether') || n.includes('usd coin') || n.includes('stablecoin')) return true;
  return false;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function formatChartDate(tsMs: number, includeTime: boolean): string {
  const d = new Date(tsMs);
  const day = String(d.getUTCDate()).padStart(2, '0');
  const mon = MONTHS[d.getUTCMonth()];
  if (!includeTime) return `${day} ${mon}`;
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  return `${day} ${mon} ${hh}:${mm}`;
}

export function formatCompactUsd(v: number): string {
  if (v >= 1e9) return `$${(v / 1e9).toFixed(2)}B`;
  if (v >= 1e6) return `$${(v / 1e6).toFixed(2)}M`;
  if (v >= 1e3) return `$${(v / 1e3).toFixed(1)}K`;
  return `$${v.toFixed(0)}`;
}

export function decodeXmlEntities(str: string): string {
  return str
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .trim();
}

export function formatAgeLabel(pubTs?: number): string | undefined {
  if (!pubTs || !Number.isFinite(pubTs)) return undefined;
  const diffHours = Math.max(0, (Date.now() - pubTs) / (1000 * 60 * 60));
  if (diffHours < 1) return 'pre <1h';
  if (diffHours < 24) return `pre ${Math.round(diffHours)}h`;
  const days = Math.round(diffHours / 24);
  if (days < 7) return `pre ${days}d`;
  return `pre ${Math.max(1, Math.round(days / 7))} ned.`;
}

export function extractRssItems(
  xml: string,
  limit = 6
): Array<{ title: string; link?: string; source?: string; pub_ts?: number; age_label?: string }> {
  const items: Array<{ title: string; link?: string; source?: string; pub_ts?: number; age_label?: string }> = [];
  const itemRegex = /<item[\s\S]*?<\/item>/gi;
  let match: RegExpExecArray | null;
  while ((match = itemRegex.exec(xml)) !== null && items.length < limit) {
    const block = match[0];
    const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(block);
    const linkMatch = /<link[^>]*>([\s\S]*?)<\/link>/i.exec(block);
    const sourceMatch = /<source[^>]*>([\s\S]*?)<\/source>/i.exec(block);
    const pubDateMatch = /<pubDate[^>]*>([\s\S]*?)<\/pubDate>/i.exec(block);

    if (titleMatch && titleMatch[1]) {
      let cleaned = decodeXmlEntities(titleMatch[1]);
      let source = sourceMatch?.[1] ? decodeXmlEntities(sourceMatch[1]) : undefined;
      if (!source && cleaned.includes(' - ')) {
        const idx = cleaned.lastIndexOf(' - ');
        if (idx > 12) {
          source = cleaned.slice(idx + 3).trim();
          cleaned = cleaned.slice(0, idx).trim();
        }
      }
      const link = linkMatch?.[1] ? decodeXmlEntities(linkMatch[1]) : undefined;
      const rawDate = pubDateMatch?.[1] ? decodeXmlEntities(pubDateMatch[1]) : undefined;
      const parsedTs = rawDate ? Date.parse(rawDate) : Number.NaN;
      const pub_ts = Number.isFinite(parsedTs) ? parsedTs : undefined;
      const age_label = formatAgeLabel(pub_ts);
      if (cleaned) items.push({ title: cleaned, link, source, pub_ts, age_label });
    }
  }
  return items;
}
