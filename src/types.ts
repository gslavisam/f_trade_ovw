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
}

export interface PolymarketItem {
  question: string;
  odds: string;
}

export interface AssetTelemetry {
  indicators: Record<string, number | null>;
  order_book: string;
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
  model_confidence: number;
  tracked_at: string;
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
