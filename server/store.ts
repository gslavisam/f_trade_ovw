// In-memory data store replacing SQLite/SQLAlchemy models and db_service.py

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

export interface StoredAnalysisReport {
  id: number;
  instrument_name: string;
  asset_type: string;
  ticker: string;
  current_price: number;
  report_text: string;
  ai_provider: string;
  created_at: string;
}

export interface PriceHistoryPoint {
  date: string;
  price: number;
  open?: number;
  high?: number;
  low?: number;
  volume?: number;
}

interface TimedEntry<T> {
  value: T;
  cachedAt: number;
  expiresAt: number;
}

function formatTimestamp(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

const priceHistoryStore = new Map<string, TimedEntry<PriceHistoryPoint[]>>();
const newsSentimentStore = new Map<
  string,
  TimedEntry<{
    sentiment_score: number;
    sentiment_category: string;
    news_headlines: Array<{ text: string; sentiment?: string }>;
  }>
>();
const assetIndicatorStore = new Map<
  string,
  TimedEntry<{
    current_price: number;
    change_percent: number;
    price_series: number[];
    indicators: Record<string, number | null>;
  }>
>();

let nextSnapshotId = 1;
const forecastSnapshots: TrackedSnapshot[] = [];

let nextReportId = 1;
const analysisReports: StoredAnalysisReport[] = [];

export const PriceHistoryCacheService = {
  getHistory(assetId: string, period: string): PriceHistoryPoint[] | null {
    const key = `${assetId}_${period}`;
    const entry = priceHistoryStore.get(key);
    if (entry && entry.expiresAt > Date.now()) {
      return entry.value;
    }
    return null;
  },

  saveHistory(assetId: string, period: string, data: PriceHistoryPoint[]): void {
    const key = `${assetId}_${period}`;
    const now = Date.now();
    priceHistoryStore.set(key, {
      value: data,
      cachedAt: now,
      expiresAt: now + 12 * 60 * 60 * 1000,
    });
  },
};

export const NewsAndSentimentService = {
  getCachedSentiment(assetId: string) {
    const entry = newsSentimentStore.get(assetId);
    if (entry && entry.expiresAt > Date.now()) {
      return {
        ...entry.value,
        cached_at: new Date(entry.cachedAt).toISOString(),
        from_cache: true,
      };
    }
    return null;
  },

  cacheSentiment(
    assetId: string,
    sentimentScore: number,
    sentimentCategory: string,
    newsHeadlines: Array<{ text: string; sentiment?: string }>
  ): void {
    const now = Date.now();
    newsSentimentStore.set(assetId, {
      value: {
        sentiment_score: sentimentScore,
        sentiment_category: sentimentCategory,
        news_headlines: newsHeadlines,
      },
      cachedAt: now,
      expiresAt: now + 6 * 60 * 60 * 1000,
    });
  },
};

export const ForecastTrackerService = {
  addTrackedAsset(params: {
    asset_id: string;
    asset_name: string;
    ticker: string;
    asset_type?: string;
    current_price: number;
    expected_price_7d: number;
    bull_case: number;
    bear_case: number;
    model_confidence: number;
  }): { success?: boolean; snapshot_id?: number; error?: string } {
    const existing = forecastSnapshots.find((s) => s.asset_id === params.asset_id);
    if (existing) {
      return { error: 'Već pratite ovu valutu.' };
    }
    const id = nextSnapshotId++;
    forecastSnapshots.unshift({
      id,
      asset_id: params.asset_id,
      asset_name: params.asset_name,
      ticker: params.ticker,
      asset_type: params.asset_type || 'crypto',
      current_price: params.current_price,
      expected_price_7d: params.expected_price_7d,
      bull_case: params.bull_case,
      bear_case: params.bear_case,
      model_confidence: params.model_confidence,
      tracked_at: formatTimestamp(new Date()),
    });
    return { success: true, snapshot_id: id };
  },

  getTrackedAssets(): TrackedSnapshot[] {
    return [...forecastSnapshots];
  },

  removeTrackedAsset(snapshotId: number): boolean {
    const idx = forecastSnapshots.findIndex((s) => s.id === snapshotId);
    if (idx >= 0) {
      forecastSnapshots.splice(idx, 1);
      return true;
    }
    return false;
  },
};

export const MarketAnalysisService = {
  saveReport(params: {
    instrument_name: string;
    asset_type: string;
    ticker: string;
    report_text: string;
    current_price?: number;
    ai_provider?: string;
  }) {
    const id = nextReportId++;
    analysisReports.unshift({
      id,
      instrument_name: params.instrument_name,
      asset_type: params.asset_type,
      ticker: params.ticker,
      current_price: params.current_price ?? 0,
      report_text: params.report_text,
      ai_provider: params.ai_provider ?? 'openrouter',
      created_at: formatTimestamp(new Date()),
    });
    return { success: true, report_id: id };
  },

  getAllReports() {
    return analysisReports.map((r) => ({
      id: r.id,
      instrument_name: r.instrument_name,
      asset_type: r.asset_type,
      ticker: r.ticker,
      current_price: r.current_price,
      ai_provider: r.ai_provider,
      preview: (r.report_text || '').slice(0, 200),
      created_at: r.created_at,
    }));
  },

  getReport(reportId: number): StoredAnalysisReport | null {
    return analysisReports.find((r) => r.id === reportId) ?? null;
  },

  deleteReport(reportId: number): boolean {
    const idx = analysisReports.findIndex((r) => r.id === reportId);
    if (idx >= 0) {
      analysisReports.splice(idx, 1);
      return true;
    }
    return false;
  },
};

export const AssetIndicatorCacheService = {
  get(assetId: string, assetType: string) {
    const key = `${assetId}_${assetType}`;
    const entry = assetIndicatorStore.get(key);
    if (entry && entry.expiresAt > Date.now()) {
      return {
        ...entry.value,
        cached_at: new Date(entry.cachedAt).toISOString(),
        from_cache: true,
      };
    }
    return null;
  },

  save(
    assetId: string,
    assetType: string,
    currentPrice: number,
    changePercent: number,
    priceSeries: number[],
    indicators: Record<string, number | null>
  ): void {
    const key = `${assetId}_${assetType}`;
    const now = Date.now();
    assetIndicatorStore.set(key, {
      value: {
        current_price: currentPrice,
        change_percent: changePercent,
        price_series: priceSeries,
        indicators,
      },
      cachedAt: now,
      expiresAt: now + 4 * 60 * 60 * 1000,
    });
  },
};
