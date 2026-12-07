import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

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
  stop_loss: number;
  target_price: number;
  risk_reward: number;
  stance: string;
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
  ts?: number;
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

function resolveDbPath(): string {
  if (process.env.SQLITE_DB_PATH) {
    return process.env.SQLITE_DB_PATH;
  }
  if (process.env.VERCEL) {
    return '/tmp/market_pulse.db';
  }
  return path.join(process.cwd(), 'data', 'market_pulse.db');
}

function initDatabase(): { db: DatabaseSync | null; dbPath: string; persistent: boolean } {
  const dbPath = resolveDbPath();
  try {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    const db = new DatabaseSync(dbPath);
    db.exec('PRAGMA journal_mode = WAL;');
    db.exec(`
      CREATE TABLE IF NOT EXISTS forecast_snapshots (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        asset_id TEXT NOT NULL,
        asset_name TEXT NOT NULL,
        ticker TEXT NOT NULL,
        asset_type TEXT NOT NULL DEFAULT 'crypto',
        current_price REAL NOT NULL DEFAULT 0,
        expected_price_7d REAL NOT NULL DEFAULT 0,
        bull_case REAL NOT NULL DEFAULT 0,
        bear_case REAL NOT NULL DEFAULT 0,
        stop_loss REAL NOT NULL DEFAULT 0,
        target_price REAL NOT NULL DEFAULT 0,
        risk_reward REAL NOT NULL DEFAULT 0,
        stance TEXT NOT NULL DEFAULT 'NEUTRAL',
        model_confidence REAL NOT NULL DEFAULT 0,
        tracked_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS analysis_reports (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        instrument_name TEXT NOT NULL,
        asset_type TEXT NOT NULL,
        ticker TEXT NOT NULL,
        current_price REAL NOT NULL DEFAULT 0,
        report_text TEXT NOT NULL,
        ai_provider TEXT NOT NULL DEFAULT 'quantitative-engine',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS watchlist_instruments (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        asset_id TEXT NOT NULL,
        asset_name TEXT NOT NULL,
        ticker TEXT NOT NULL,
        asset_type TEXT NOT NULL DEFAULT 'stock',
        icon TEXT NOT NULL DEFAULT '',
        added_at TEXT NOT NULL,
        UNIQUE(asset_id, asset_type)
      );
    `);

    // Ensure newer columns exist on pre-existing tables
    const cols = db.prepare('PRAGMA table_info(forecast_snapshots)').all() as Array<{ name?: string }>;
    const existingNames = new Set(cols.map((c) => c.name));
    if (!existingNames.has('stop_loss')) {
      db.exec('ALTER TABLE forecast_snapshots ADD COLUMN stop_loss REAL NOT NULL DEFAULT 0;');
    }
    if (!existingNames.has('target_price')) {
      db.exec('ALTER TABLE forecast_snapshots ADD COLUMN target_price REAL NOT NULL DEFAULT 0;');
    }
    if (!existingNames.has('risk_reward')) {
      db.exec('ALTER TABLE forecast_snapshots ADD COLUMN risk_reward REAL NOT NULL DEFAULT 0;');
    }
    if (!existingNames.has('stance')) {
      db.exec("ALTER TABLE forecast_snapshots ADD COLUMN stance TEXT NOT NULL DEFAULT 'NEUTRAL';");
    }

    return { db, dbPath, persistent: !process.env.VERCEL };
  } catch (err) {
    console.warn('SQLite init failed, falling back to in-memory store:', err);
    return { db: null, dbPath: ':memory:', persistent: false };
  }
}

const sqliteState = initDatabase();

export function getStorageInfo() {
  return {
    engine: sqliteState.db ? 'sqlite' : 'memory',
    path: sqliteState.dbPath,
    persistent: sqliteState.persistent,
  };
}

// Fast timed caches (kept in memory for sub-millisecond reads)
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

// Fallback memory arrays if SQLite unavailable
let nextSnapshotId = 1;
const memorySnapshots: TrackedSnapshot[] = [];
let nextReportId = 1;
const memoryReports: StoredAnalysisReport[] = [];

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
    stop_loss?: number;
    target_price?: number;
    risk_reward?: number;
    stance?: string;
    model_confidence: number;
    tracked_at?: string;
  }): { success?: boolean; snapshot_id?: number; item?: TrackedSnapshot; error?: string } {
    const db = sqliteState.db;
    const trackedAt = params.tracked_at || formatTimestamp(new Date());
    const assetType = params.asset_type || 'crypto';
    const stopLoss = params.stop_loss ?? params.bear_case;
    const targetPrice = params.target_price ?? params.expected_price_7d;
    const riskReward = params.risk_reward ?? 0;
    const stance = params.stance || 'NEUTRAL';

    if (db) {
      const existing = db
        .prepare('SELECT id FROM forecast_snapshots WHERE LOWER(asset_id) = LOWER(?) LIMIT 1')
        .get(params.asset_id);
      if (existing) {
        return { error: 'Već pratite ovaj instrument u Trackeru.' };
      }
      const info = db
        .prepare(
          `INSERT INTO forecast_snapshots (
            asset_id, asset_name, ticker, asset_type,
            current_price, expected_price_7d, bull_case, bear_case,
            stop_loss, target_price, risk_reward, stance,
            model_confidence, tracked_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          params.asset_id,
          params.asset_name,
          params.ticker,
          assetType,
          params.current_price,
          params.expected_price_7d,
          params.bull_case,
          params.bear_case,
          stopLoss,
          targetPrice,
          riskReward,
          stance,
          params.model_confidence,
          trackedAt
        );
      const id = Number(info.lastInsertRowid);
      return {
        success: true,
        snapshot_id: id,
        item: {
          id,
          asset_id: params.asset_id,
          asset_name: params.asset_name,
          ticker: params.ticker,
          asset_type: assetType,
          current_price: params.current_price,
          expected_price_7d: params.expected_price_7d,
          bull_case: params.bull_case,
          bear_case: params.bear_case,
          stop_loss: stopLoss,
          target_price: targetPrice,
          risk_reward: riskReward,
          stance,
          model_confidence: params.model_confidence,
          tracked_at: trackedAt,
        },
      };
    }

    const existing = memorySnapshots.find(
      (s) => s.asset_id.toLowerCase() === params.asset_id.toLowerCase()
    );
    if (existing) {
      return { error: 'Već pratite ovaj instrument u Trackeru.' };
    }
    const id = nextSnapshotId++;
    const item: TrackedSnapshot = {
      id,
      asset_id: params.asset_id,
      asset_name: params.asset_name,
      ticker: params.ticker,
      asset_type: assetType,
      current_price: params.current_price,
      expected_price_7d: params.expected_price_7d,
      bull_case: params.bull_case,
      bear_case: params.bear_case,
      stop_loss: stopLoss,
      target_price: targetPrice,
      risk_reward: riskReward,
      stance,
      model_confidence: params.model_confidence,
      tracked_at: trackedAt,
    };
    memorySnapshots.unshift(item);
    return { success: true, snapshot_id: id, item };
  },

  restoreSnapshots(snapshots: Array<Partial<TrackedSnapshot>>): void {
    for (const s of snapshots) {
      if (!s || !s.asset_id || !s.ticker) continue;
      ForecastTrackerService.addTrackedAsset({
        asset_id: String(s.asset_id),
        asset_name: String(s.asset_name || s.ticker),
        ticker: String(s.ticker),
        asset_type: String(s.asset_type || 'crypto'),
        current_price: Number(s.current_price || 0),
        expected_price_7d: Number(s.expected_price_7d || 0),
        bull_case: Number(s.bull_case || 0),
        bear_case: Number(s.bear_case || 0),
        stop_loss: s.stop_loss !== undefined ? Number(s.stop_loss) : undefined,
        target_price: s.target_price !== undefined ? Number(s.target_price) : undefined,
        risk_reward: s.risk_reward !== undefined ? Number(s.risk_reward) : undefined,
        stance: s.stance ? String(s.stance) : undefined,
        model_confidence: Number(s.model_confidence || 0),
        tracked_at: s.tracked_at ? String(s.tracked_at) : undefined,
      });
    }
  },

  getTrackedAssets(): TrackedSnapshot[] {
    const db = sqliteState.db;
    if (db) {
      const rows = db
        .prepare('SELECT * FROM forecast_snapshots ORDER BY id DESC')
        .all() as unknown as TrackedSnapshot[];
      return rows;
    }
    return [...memorySnapshots];
  },

  removeTrackedAsset(snapshotId: number, assetId?: string): boolean {
    const db = sqliteState.db;
    if (db) {
      if (Number.isFinite(snapshotId) && snapshotId > 0) {
        const info = db.prepare('DELETE FROM forecast_snapshots WHERE id = ?').run(snapshotId);
        if (Number(info.changes) > 0) return true;
      }
      if (assetId) {
        const info = db
          .prepare('DELETE FROM forecast_snapshots WHERE LOWER(asset_id) = LOWER(?)')
          .run(assetId);
        return Number(info.changes) > 0;
      }
      return false;
    }
    const idx = memorySnapshots.findIndex(
      (s) =>
        s.id === snapshotId ||
        (assetId ? s.asset_id.toLowerCase() === assetId.toLowerCase() : false)
    );
    if (idx >= 0) {
      memorySnapshots.splice(idx, 1);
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
    created_at?: string;
  }) {
    const db = sqliteState.db;
    const createdAt = params.created_at || formatTimestamp(new Date());
    const currentPrice = params.current_price ?? 0;
    const aiProvider = params.ai_provider ?? 'openrouter';

    if (db) {
      const info = db
        .prepare(
          `INSERT INTO analysis_reports (
            instrument_name, asset_type, ticker, current_price, report_text, ai_provider, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          params.instrument_name,
          params.asset_type,
          params.ticker,
          currentPrice,
          params.report_text,
          aiProvider,
          createdAt
        );
      const id = Number(info.lastInsertRowid);
      return {
        success: true,
        report_id: id,
        report: {
          id,
          instrument_name: params.instrument_name,
          asset_type: params.asset_type,
          ticker: params.ticker,
          current_price: currentPrice,
          report_text: params.report_text,
          ai_provider: aiProvider,
          created_at: createdAt,
        } satisfies StoredAnalysisReport,
      };
    }

    const id = nextReportId++;
    const report: StoredAnalysisReport = {
      id,
      instrument_name: params.instrument_name,
      asset_type: params.asset_type,
      ticker: params.ticker,
      current_price: currentPrice,
      report_text: params.report_text,
      ai_provider: aiProvider,
      created_at: createdAt,
    };
    memoryReports.unshift(report);
    return { success: true, report_id: id, report };
  },

  restoreReports(reports: Array<Partial<StoredAnalysisReport>>): void {
    const existing = MarketAnalysisService.getAllFullReports();
    const seen = new Set(
      existing.map(
        (r) =>
          `${r.ticker.toUpperCase()}|${r.asset_type.toLowerCase()}|${r.created_at}|${(r.report_text || '').slice(0, 60)}`
      )
    );
    for (let i = reports.length - 1; i >= 0; i--) {
      const r = reports[i];
      if (!r || !r.ticker || !r.report_text) continue;
      const key = `${String(r.ticker).toUpperCase()}|${String(r.asset_type || 'crypto').toLowerCase()}|${String(r.created_at || '')}|${String(r.report_text).slice(0, 60)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      MarketAnalysisService.saveReport({
        instrument_name: String(r.instrument_name || r.ticker),
        asset_type: String(r.asset_type || 'crypto'),
        ticker: String(r.ticker),
        report_text: String(r.report_text),
        current_price: Number(r.current_price || 0),
        ai_provider: String(r.ai_provider || 'quantitative-engine'),
        created_at: r.created_at ? String(r.created_at) : undefined,
      });
    }
  },

  getAllFullReports(): StoredAnalysisReport[] {
    const db = sqliteState.db;
    return db
      ? (db.prepare('SELECT * FROM analysis_reports ORDER BY id DESC').all() as unknown as StoredAnalysisReport[])
      : [...memoryReports];
  },

  getAllReports() {
    const list = MarketAnalysisService.getAllFullReports();
    return list.map((r) => ({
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
    const db = sqliteState.db;
    if (db) {
      const row = db
        .prepare('SELECT * FROM analysis_reports WHERE id = ? LIMIT 1')
        .get(reportId) as unknown as StoredAnalysisReport | undefined;
      return row ?? null;
    }
    return memoryReports.find((r) => r.id === reportId) ?? null;
  },

  deleteReport(reportId: number, ticker?: string, createdAt?: string): boolean {
    const db = sqliteState.db;
    if (db) {
      if (Number.isFinite(reportId) && reportId > 0) {
        const info = db.prepare('DELETE FROM analysis_reports WHERE id = ?').run(reportId);
        if (Number(info.changes) > 0) return true;
      }
      if (ticker && createdAt) {
        const info = db
          .prepare('DELETE FROM analysis_reports WHERE UPPER(ticker) = UPPER(?) AND created_at = ?')
          .run(ticker, createdAt);
        return Number(info.changes) > 0;
      }
      return false;
    }
    const idx = memoryReports.findIndex(
      (r) =>
        r.id === reportId ||
        (ticker && createdAt
          ? r.ticker.toUpperCase() === ticker.toUpperCase() && r.created_at === createdAt
          : false)
    );
    if (idx >= 0) {
      memoryReports.splice(idx, 1);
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

export interface WatchlistItem {
  id: number;
  asset_id: string;
  asset_name: string;
  ticker: string;
  asset_type: string;
  icon: string;
  added_at: string;
}

let nextWatchlistId = 1;
const memoryWatchlist: WatchlistItem[] = [];
let watchlistRevision = 1;

export const WatchlistService = {
  getRevision(): number {
    return watchlistRevision;
  },

  getAll(assetType?: string): WatchlistItem[] {
    const db = sqliteState.db;
    const normType = assetType ? assetType.toLowerCase() : null;
    if (db) {
      if (normType) {
        return db
          .prepare('SELECT * FROM watchlist_instruments WHERE LOWER(asset_type) = ? ORDER BY id DESC')
          .all(normType) as unknown as WatchlistItem[];
      }
      return db
        .prepare('SELECT * FROM watchlist_instruments ORDER BY id DESC')
        .all() as unknown as WatchlistItem[];
    }
    return normType
      ? memoryWatchlist.filter((w) => w.asset_type.toLowerCase() === normType)
      : [...memoryWatchlist];
  },

  add(params: {
    asset_id: string;
    asset_name: string;
    ticker: string;
    asset_type: string;
    icon?: string;
  }): { success?: boolean; item?: WatchlistItem; error?: string } {
    const assetId = String(params.asset_id || '').trim();
    const assetType = String(params.asset_type || 'stock').trim().toLowerCase();
    const ticker = String(params.ticker || assetId).trim().toUpperCase();
    const assetName = String(params.asset_name || ticker).trim();
    const icon = String(params.icon || '').trim();
    if (!assetId) return { error: 'Nedostaje ID instrumenta.' };

    const addedAt = formatTimestamp(new Date());
    const db = sqliteState.db;

    if (db) {
      const existing = db
        .prepare(
          'SELECT * FROM watchlist_instruments WHERE LOWER(asset_id) = LOWER(?) AND LOWER(asset_type) = ? LIMIT 1'
        )
        .get(assetId, assetType) as unknown as WatchlistItem | undefined;
      if (existing) {
        return { error: 'Instrument je već dodat u ovu kategoriju.' };
      }
      const info = db
        .prepare(
          'INSERT INTO watchlist_instruments (asset_id, asset_name, ticker, asset_type, icon, added_at) VALUES (?, ?, ?, ?, ?, ?)'
        )
        .run(assetId, assetName, ticker, assetType, icon, addedAt);
      watchlistRevision += 1;
      return {
        success: true,
        item: {
          id: Number(info.lastInsertRowid),
          asset_id: assetId,
          asset_name: assetName,
          ticker,
          asset_type: assetType,
          icon,
          added_at: addedAt,
        },
      };
    }

    const exists = memoryWatchlist.find(
      (w) => w.asset_id.toLowerCase() === assetId.toLowerCase() && w.asset_type === assetType
    );
    if (exists) {
      return { error: 'Instrument je već dodat u ovu kategoriju.' };
    }
    const item: WatchlistItem = {
      id: nextWatchlistId++,
      asset_id: assetId,
      asset_name: assetName,
      ticker,
      asset_type: assetType,
      icon,
      added_at: addedAt,
    };
    memoryWatchlist.unshift(item);
    watchlistRevision += 1;
    return { success: true, item };
  },

  restoreItems(
    items: Array<{
      asset_id: string;
      asset_name: string;
      ticker: string;
      asset_type: string;
      icon?: string;
    }>
  ): void {
    for (const it of items) {
      if (!it || !it.asset_id || !it.asset_type) continue;
      WatchlistService.add({
        asset_id: it.asset_id,
        asset_name: it.asset_name || it.ticker || it.asset_id,
        ticker: it.ticker || it.asset_id,
        asset_type: it.asset_type,
        icon: it.icon || '',
      });
    }
  },

  remove(assetId: string, assetType: string): boolean {
    const normType = String(assetType || '').toLowerCase();
    const db = sqliteState.db;
    if (db) {
      const info = db
        .prepare('DELETE FROM watchlist_instruments WHERE LOWER(asset_id) = LOWER(?) AND LOWER(asset_type) = ?')
        .run(assetId, normType);
      if (Number(info.changes) > 0) {
        watchlistRevision += 1;
        return true;
      }
      return false;
    }
    const idx = memoryWatchlist.findIndex(
      (w) => w.asset_id.toLowerCase() === assetId.toLowerCase() && w.asset_type === normType
    );
    if (idx >= 0) {
      memoryWatchlist.splice(idx, 1);
      watchlistRevision += 1;
      return true;
    }
    return false;
  },
};
