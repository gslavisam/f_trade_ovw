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

export interface PricePoint {
  date: string;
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
}

export interface PolymarketItem {
  question: string;
  odds: string;
}

export interface SwingTradeSetup {
  direction: 'LONG' | 'SHORT' | 'NEUTRAL';
  horizon: string;
  entry_ref: number;
  entry_low: number;
  entry_high: number;
  stop_loss: number;
  target_1: number;
  target_2: number;
  risk_reward: number;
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

export interface ScreenerAsset extends MarketAsset {
  trend_regime: 'UPTREND' | 'DOWNTREND' | 'SIDEWAYS';
  recommendation: string;
  stance: string;
  risk_level: string;
  rsi14: number | null;
  rsi_caution: 'OVERSOLD_SELL' | 'OVERBOUGHT_BUY' | null;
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
  best_rr: number;
  rr_meets_2: boolean;
  dist_to_entry_pct: number;
  target_pct: number;
  in_entry_zone: boolean;
  earnings_alert: boolean;
}

export interface AssetTelemetry {
  indicators: Record<string, number | null>;
  trade_setup?: SwingTradeSetup | null;
  trend_regime?: 'UPTREND' | 'DOWNTREND' | 'SIDEWAYS';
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
}

export interface AIAnalysisResult {
  news_sentiment?: {
    score?: string;
    headline?: string;
  };
  stance?: string;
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
  trend_regime?: 'UPTREND' | 'DOWNTREND' | 'SIDEWAYS';
  rvol?: number | null;
  obv_trend?: 'AKUMULACIJA' | 'DISTRIBUCIJA' | 'NEUTRALNO';
  relative_strength?: RelativeStrengthInfo | null;
  macro_context?: MacroContextInfo | null;
  futures?: BinanceFuturesMetrics | null;
  l2_zones?: OrderBookZones | null;
  earnings_alert?: boolean;
  earnings_headline?: string;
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
