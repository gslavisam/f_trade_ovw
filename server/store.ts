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
  strategy_label?: string;
  target_price_2?: number;
  position_size_pct?: number;
  position_size_usd?: number;
  notes?: string;
  position_status?: 'OPEN' | 'CLOSED';
  exit_price?: number;
  closed_at?: string;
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
        tracked_at TEXT NOT NULL,
        strategy_label TEXT NOT NULL DEFAULT 'BAZNI',
        target_price_2 REAL NOT NULL DEFAULT 0,
        position_size_pct REAL NOT NULL DEFAULT 0,
        position_size_usd REAL NOT NULL DEFAULT 0,
        notes TEXT NOT NULL DEFAULT '',
        position_status TEXT NOT NULL DEFAULT 'OPEN',
        exit_price REAL NOT NULL DEFAULT 0,
        closed_at TEXT NOT NULL DEFAULT ''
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

      CREATE TABLE IF NOT EXISTS daily_price_bars (
        asset_id TEXT NOT NULL,
        asset_type TEXT NOT NULL,
        bar_day TEXT NOT NULL,
        date_label TEXT NOT NULL,
        ts INTEGER NOT NULL,
        open REAL NOT NULL,
        high REAL NOT NULL,
        low REAL NOT NULL,
        price REAL NOT NULL,
        volume REAL NOT NULL DEFAULT 0,
        PRIMARY KEY (asset_id, asset_type, bar_day)
      );

      CREATE INDEX IF NOT EXISTS idx_daily_price_bars_lookup
        ON daily_price_bars(asset_id, asset_type, ts);

      CREATE TABLE IF NOT EXISTS daily_history_meta (
        asset_id TEXT NOT NULL,
        asset_type TEXT NOT NULL,
        covered_days INTEGER NOT NULL DEFAULT 0,
        last_synced_ts INTEGER NOT NULL DEFAULT 0,
        meta_json TEXT,
        PRIMARY KEY (asset_id, asset_type)
      );

      CREATE TABLE IF NOT EXISTS screener_snapshots (
        cache_key TEXT PRIMARY KEY,
        asset_type TEXT NOT NULL,
        items_json TEXT NOT NULL,
        updated_at INTEGER NOT NULL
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
    if (!existingNames.has('strategy_label')) {
      db.exec("ALTER TABLE forecast_snapshots ADD COLUMN strategy_label TEXT NOT NULL DEFAULT 'BAZNI';");
    }
    if (!existingNames.has('target_price_2')) {
      db.exec('ALTER TABLE forecast_snapshots ADD COLUMN target_price_2 REAL NOT NULL DEFAULT 0;');
    }
    if (!existingNames.has('position_size_pct')) {
      db.exec('ALTER TABLE forecast_snapshots ADD COLUMN position_size_pct REAL NOT NULL DEFAULT 0;');
    }
    if (!existingNames.has('position_size_usd')) {
      db.exec('ALTER TABLE forecast_snapshots ADD COLUMN position_size_usd REAL NOT NULL DEFAULT 0;');
    }
    if (!existingNames.has('notes')) {
      db.exec("ALTER TABLE forecast_snapshots ADD COLUMN notes TEXT NOT NULL DEFAULT '';");
    }
    if (!existingNames.has('position_status')) {
      db.exec("ALTER TABLE forecast_snapshots ADD COLUMN position_status TEXT NOT NULL DEFAULT 'OPEN';");
    }
    if (!existingNames.has('exit_price')) {
      db.exec('ALTER TABLE forecast_snapshots ADD COLUMN exit_price REAL NOT NULL DEFAULT 0;');
    }
    if (!existingNames.has('closed_at')) {
      db.exec("ALTER TABLE forecast_snapshots ADD COLUMN closed_at TEXT NOT NULL DEFAULT '';");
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

// Fast timed caches (kept in memory for sub-millisecond reads, bounded to prevent unbounded growth)
const MAX_TIMED_CACHE_ENTRIES = 500;

function setBoundedTimedEntry<T>(map: Map<string, TimedEntry<T>>, key: string, entry: TimedEntry<T>): void {
  if (map.has(key)) {
    map.delete(key);
  } else if (map.size >= MAX_TIMED_CACHE_ENTRIES) {
    const now = Date.now();
    for (const [k, v] of map) {
      if (v.expiresAt <= now) map.delete(k);
    }
    while (map.size >= MAX_TIMED_CACHE_ENTRIES) {
      const oldestKey = map.keys().next().value;
      if (oldestKey === undefined) break;
      map.delete(oldestKey);
    }
  }
  map.set(key, entry);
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

// Fallback memory arrays if SQLite unavailable
let nextSnapshotId = 1;
const memorySnapshots: TrackedSnapshot[] = [];
let nextReportId = 1;
const memoryReports: StoredAnalysisReport[] = [];

const memoryDailyBars = new Map<string, Map<string, PriceHistoryPoint>>();
const memoryDailyMeta = new Map<
  string,
  { coveredDays: number; lastSyncedTs: number; meta: Record<string, unknown> | null }
>();
const memoryScreenerSnapshots = new Map<string, { items: unknown[]; updatedAt: number }>();

export const ScreenerSnapshotService = {
  get<T = unknown>(cacheKey: string): { items: T[]; updatedAt: number } | null {
    const key = String(cacheKey || '').trim();
    if (!key) return null;
    const db = sqliteState.db;
    if (db) {
      const row = db
        .prepare('SELECT items_json, updated_at FROM screener_snapshots WHERE cache_key = ? LIMIT 1')
        .get(key) as { items_json?: string; updated_at?: number } | undefined;
      if (!row?.items_json) return null;
      try {
        const parsed = JSON.parse(row.items_json);
        if (Array.isArray(parsed)) {
          return { items: parsed as T[], updatedAt: Number(row.updated_at || 0) };
        }
      } catch {
        return null;
      }
      return null;
    }
    const mem = memoryScreenerSnapshots.get(key);
    return mem ? { items: mem.items as T[], updatedAt: mem.updatedAt } : null;
  },

  save<T = unknown>(cacheKey: string, assetType: string, items: T[], nowMs = Date.now()): void {
    const key = String(cacheKey || '').trim();
    if (!key || !Array.isArray(items) || items.length === 0) return;
    const db = sqliteState.db;
    if (db) {
      db.prepare(`
        INSERT INTO screener_snapshots (cache_key, asset_type, items_json, updated_at)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(cache_key) DO UPDATE SET
          asset_type = excluded.asset_type,
          items_json = excluded.items_json,
          updated_at = excluded.updated_at
      `).run(key, String(assetType || 'crypto').toLowerCase(), JSON.stringify(items), Math.round(nowMs));
      return;
    }
    memoryScreenerSnapshots.set(key, { items, updatedAt: Math.round(nowMs) });
  },
};

export function toBarDay(tsMs?: number, fallbackDate?: string): string {
  if (typeof tsMs === 'number' && Number.isFinite(tsMs) && tsMs > 0) {
    return new Date(tsMs).toISOString().slice(0, 10);
  }
  return String(fallbackDate || '').slice(0, 10) || '1970-01-01';
}

export const DailyHistoryService = {
  getBars(
    assetId: string,
    assetType: string,
    limitDays?: number
  ): {
    bars: PriceHistoryPoint[];
    coveredDays: number;
    lastSyncedTs: number;
    meta: Record<string, unknown> | null;
  } {
    const normId = (assetId || '').trim().toLowerCase();
    const normType = (assetType || 'crypto').trim().toLowerCase();
    const db = sqliteState.db;

    if (db) {
      const metaRow = db
        .prepare(
          'SELECT covered_days, last_synced_ts, meta_json FROM daily_history_meta WHERE asset_id = ? AND asset_type = ? LIMIT 1'
        )
        .get(normId, normType) as
        | { covered_days?: number; last_synced_ts?: number; meta_json?: string | null }
        | undefined;

      const rows = db
        .prepare(
          'SELECT date_label, ts, open, high, low, price, volume FROM daily_price_bars WHERE asset_id = ? AND asset_type = ? ORDER BY ts ASC'
        )
        .all(normId, normType) as Array<{
        date_label: string;
        ts: number;
        open: number;
        high: number;
        low: number;
        price: number;
        volume: number;
      }>;

      const bars: PriceHistoryPoint[] = rows.map((r) => ({
        date: r.date_label,
        ts: Number(r.ts),
        open: Number(r.open),
        high: Number(r.high),
        low: Number(r.low),
        price: Number(r.price),
        volume: Number(r.volume),
      }));

      let parsedMeta: Record<string, unknown> | null = null;
      if (metaRow?.meta_json) {
        try {
          parsedMeta = JSON.parse(metaRow.meta_json) as Record<string, unknown>;
        } catch {
          parsedMeta = null;
        }
      }

      const sliced = typeof limitDays === 'number' && limitDays > 0 && bars.length > limitDays ? bars.slice(-limitDays) : bars;
      return {
        bars: sliced,
        coveredDays: Number(metaRow?.covered_days || 0),
        lastSyncedTs: Number(metaRow?.last_synced_ts || 0),
        meta: parsedMeta,
      };
    }

    const memKey = `${normId}::${normType}`;
    const barMap = memoryDailyBars.get(memKey);
    const metaInfo = memoryDailyMeta.get(memKey);
    const all = barMap
      ? Array.from(barMap.values()).sort((a, b) => Number(a.ts || 0) - Number(b.ts || 0))
      : [];
    const sliced = typeof limitDays === 'number' && limitDays > 0 && all.length > limitDays ? all.slice(-limitDays) : all;
    return {
      bars: sliced,
      coveredDays: metaInfo?.coveredDays || 0,
      lastSyncedTs: metaInfo?.lastSyncedTs || 0,
      meta: metaInfo?.meta || null,
    };
  },

  upsertBars(
    assetId: string,
    assetType: string,
    bars: PriceHistoryPoint[],
    options?: {
      coveredDays?: number;
      meta?: Record<string, unknown> | null;
      replaceAll?: boolean;
      nowMs?: number;
    }
  ): void {
    const normId = (assetId || '').trim().toLowerCase();
    const normType = (assetType || 'crypto').trim().toLowerCase();
    if (!normId || bars.length === 0) return;

    const nowMs = options?.nowMs ?? Date.now();
    const db = sqliteState.db;

    if (db) {
      const prevMeta = db
        .prepare('SELECT covered_days, meta_json FROM daily_history_meta WHERE asset_id = ? AND asset_type = ? LIMIT 1')
        .get(normId, normType) as { covered_days?: number; meta_json?: string | null } | undefined;

      const nextCovered = options?.replaceAll
        ? Number(options?.coveredDays || bars.length)
        : Math.max(Number(prevMeta?.covered_days || 0), Number(options?.coveredDays || 0));
      const metaJson = options?.meta !== undefined ? (options.meta ? JSON.stringify(options.meta) : null) : prevMeta?.meta_json ?? null;

      db.exec('BEGIN');
      try {
        if (options?.replaceAll) {
          db.prepare('DELETE FROM daily_price_bars WHERE asset_id = ? AND asset_type = ?').run(normId, normType);
        }
        const stmt = db.prepare(`
          INSERT INTO daily_price_bars (asset_id, asset_type, bar_day, date_label, ts, open, high, low, price, volume)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(asset_id, asset_type, bar_day) DO UPDATE SET
            date_label = excluded.date_label,
            ts = excluded.ts,
            open = excluded.open,
            high = excluded.high,
            low = excluded.low,
            price = excluded.price,
            volume = excluded.volume
        `);
        for (const b of bars) {
          if (!(typeof b.price === 'number' && Number.isFinite(b.price) && b.price > 0)) continue;
          const tsVal = typeof b.ts === 'number' && Number.isFinite(b.ts) && b.ts > 0 ? Math.round(b.ts) : nowMs;
          const barDay = toBarDay(tsVal, b.date);
          stmt.run(
            normId,
            normType,
            barDay,
            String(b.date || barDay),
            tsVal,
            Number(b.open ?? b.price),
            Number(b.high ?? b.price),
            Number(b.low ?? b.price),
            Number(b.price),
            Number(b.volume ?? 0)
          );
        }
        db.prepare(`
          INSERT INTO daily_history_meta (asset_id, asset_type, covered_days, last_synced_ts, meta_json)
          VALUES (?, ?, ?, ?, ?)
          ON CONFLICT(asset_id, asset_type) DO UPDATE SET
            covered_days = excluded.covered_days,
            last_synced_ts = excluded.last_synced_ts,
            meta_json = excluded.meta_json
        `).run(normId, normType, nextCovered, nowMs, metaJson);
        db.exec('COMMIT');
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
      return;
    }

    const memKey = `${normId}::${normType}`;
    const existingMap = options?.replaceAll ? new Map<string, PriceHistoryPoint>() : new Map(memoryDailyBars.get(memKey));
    for (const b of bars) {
      if (!(typeof b.price === 'number' && Number.isFinite(b.price) && b.price > 0)) continue;
      const tsVal = typeof b.ts === 'number' && Number.isFinite(b.ts) && b.ts > 0 ? Math.round(b.ts) : nowMs;
      const barDay = toBarDay(tsVal, b.date);
      existingMap.set(barDay, {
        date: String(b.date || barDay),
        ts: tsVal,
        open: Number(b.open ?? b.price),
        high: Number(b.high ?? b.price),
        low: Number(b.low ?? b.price),
        price: Number(b.price),
        volume: Number(b.volume ?? 0),
      });
    }
    memoryDailyBars.set(memKey, existingMap);
    const prev = memoryDailyMeta.get(memKey);
    memoryDailyMeta.set(memKey, {
      coveredDays: options?.replaceAll
        ? Number(options?.coveredDays || bars.length)
        : Math.max(prev?.coveredDays || 0, Number(options?.coveredDays || 0)),
      lastSyncedTs: nowMs,
      meta: options?.meta !== undefined ? options.meta : prev?.meta || null,
    });
  },

  clearBars(assetId: string, assetType: string): void {
    const normId = (assetId || '').trim().toLowerCase();
    const normType = (assetType || 'crypto').trim().toLowerCase();
    const db = sqliteState.db;
    if (db) {
      db.prepare('DELETE FROM daily_price_bars WHERE asset_id = ? AND asset_type = ?').run(normId, normType);
      db.prepare('DELETE FROM daily_history_meta WHERE asset_id = ? AND asset_type = ?').run(normId, normType);
      return;
    }
    const memKey = `${normId}::${normType}`;
    memoryDailyBars.delete(memKey);
    memoryDailyMeta.delete(memKey);
  },

  hasScaleMismatch(existingBars: PriceHistoryPoint[], deltaBars: PriceHistoryPoint[], tolerancePct = 2.5): boolean {
    if (existingBars.length < 3 || deltaBars.length < 3) return false;
    const existingByDay = new Map<string, number>();
    for (const b of existingBars) {
      if (b.price > 0) existingByDay.set(toBarDay(b.ts, b.date), b.price);
    }
    // Exclude the newest day in delta (intraday candle moves continuously)
    const closedDelta = deltaBars.slice(0, -1);
    for (const b of closedDelta) {
      if (!(b.price > 0)) continue;
      const day = toBarDay(b.ts, b.date);
      const oldPx = existingByDay.get(day);
      if (oldPx && oldPx > 0) {
        const diffPct = (Math.abs(b.price - oldPx) / oldPx) * 100;
        if (diffPct > tolerancePct) {
          return true;
        }
      }
    }
    return false;
  },
};

export const PriceHistoryCacheService = {
  getHistory(assetId: string, period: string): PriceHistoryPoint[] | null {
    const key = `${assetId}_${period}`;
    const entry = priceHistoryStore.get(key);
    if (entry && entry.expiresAt > Date.now()) {
      return entry.value;
    }
    if (entry) priceHistoryStore.delete(key);
    return null;
  },

  saveHistory(assetId: string, period: string, data: PriceHistoryPoint[]): void {
    const key = `${assetId}_${period}`;
    const now = Date.now();
    setBoundedTimedEntry(priceHistoryStore, key, {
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
    if (entry) newsSentimentStore.delete(assetId);
    return null;
  },

  cacheSentiment(
    assetId: string,
    sentimentScore: number,
    sentimentCategory: string,
    newsHeadlines: Array<{ text: string; sentiment?: string }>
  ): void {
    const now = Date.now();
    setBoundedTimedEntry(newsSentimentStore, assetId, {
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
    strategy_label?: string;
    target_price_2?: number;
    position_size_pct?: number;
    position_size_usd?: number;
    notes?: string;
    position_status?: 'OPEN' | 'CLOSED';
    exit_price?: number;
    closed_at?: string;
  }): { success?: boolean; snapshot_id?: number; item?: TrackedSnapshot; error?: string } {
    const db = sqliteState.db;
    const trackedAt = params.tracked_at || formatTimestamp(new Date());
    const assetType = params.asset_type || 'crypto';
    const stopLoss = params.stop_loss ?? params.bear_case;
    const targetPrice = params.target_price ?? params.expected_price_7d;
    const riskReward = params.risk_reward ?? 0;
    const stance = params.stance || 'NEUTRAL';
    const strategyLabel = String(params.strategy_label || 'BAZNI').trim().slice(0, 32) || 'BAZNI';
    const targetPrice2 = Number.isFinite(Number(params.target_price_2)) && Number(params.target_price_2) > 0
      ? Number(params.target_price_2)
      : 0;
    const posSizePct = Number.isFinite(Number(params.position_size_pct))
      ? Math.max(0, Math.min(100, Number(params.position_size_pct)))
      : 0;
    const posSizeUsd = Number.isFinite(Number(params.position_size_usd)) && Number(params.position_size_usd) > 0
      ? Number(params.position_size_usd)
      : 0;
    const notes = String(params.notes || '').trim().slice(0, 500);
    const positionStatus: 'OPEN' | 'CLOSED' = params.position_status === 'CLOSED' ? 'CLOSED' : 'OPEN';
    const exitPrice =
      positionStatus === 'CLOSED' && Number.isFinite(Number(params.exit_price)) && Number(params.exit_price) > 0
        ? Number(params.exit_price)
        : 0;
    const closedAt = positionStatus === 'CLOSED' ? String(params.closed_at || formatTimestamp(new Date())) : '';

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
            model_confidence, tracked_at,
            strategy_label, target_price_2, position_size_pct, position_size_usd,
            notes, position_status, exit_price, closed_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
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
          trackedAt,
          strategyLabel,
          targetPrice2,
          posSizePct,
          posSizeUsd,
          notes,
          positionStatus,
          exitPrice,
          closedAt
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
          strategy_label: strategyLabel,
          target_price_2: targetPrice2,
          position_size_pct: posSizePct,
          position_size_usd: posSizeUsd,
          notes,
          position_status: positionStatus,
          exit_price: exitPrice,
          closed_at: closedAt,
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
      strategy_label: strategyLabel,
      target_price_2: targetPrice2,
      position_size_pct: posSizePct,
      position_size_usd: posSizeUsd,
      notes,
      position_status: positionStatus,
      exit_price: exitPrice,
      closed_at: closedAt,
    };
    memorySnapshots.unshift(item);
    return { success: true, snapshot_id: id, item };
  },

  updateTrackedAsset(
    snapshotId: number,
    updates: {
      current_price?: number;
      stop_loss?: number;
      target_price?: number;
      target_price_2?: number;
      risk_reward?: number;
      stance?: string;
      strategy_label?: string;
      position_size_pct?: number;
      position_size_usd?: number;
      notes?: string;
      position_status?: 'OPEN' | 'CLOSED';
      exit_price?: number;
      closed_at?: string;
    },
    assetId?: string
  ): { success?: boolean; item?: TrackedSnapshot; error?: string } {
    const db = sqliteState.db;
    const normalizeUpdate = (existing: TrackedSnapshot): TrackedSnapshot => {
      const nextStatus: 'OPEN' | 'CLOSED' =
        updates.position_status === 'CLOSED'
          ? 'CLOSED'
          : updates.position_status === 'OPEN'
            ? 'OPEN'
            : existing.position_status === 'CLOSED'
              ? 'CLOSED'
              : 'OPEN';
      const nextExitPrice =
        nextStatus === 'CLOSED'
          ? updates.exit_price !== undefined
            ? Math.max(0, Number(updates.exit_price) || 0)
            : Number(existing.exit_price || 0)
          : 0;
      const nextClosedAt =
        nextStatus === 'CLOSED'
          ? updates.closed_at || existing.closed_at || formatTimestamp(new Date())
          : '';
      return {
        ...existing,
        current_price:
          updates.current_price !== undefined && Number(updates.current_price) > 0
            ? Number(updates.current_price)
            : existing.current_price,
        stop_loss:
          updates.stop_loss !== undefined ? Math.max(0, Number(updates.stop_loss) || 0) : existing.stop_loss,
        target_price:
          updates.target_price !== undefined
            ? Math.max(0, Number(updates.target_price) || 0)
            : existing.target_price,
        target_price_2:
          updates.target_price_2 !== undefined
            ? Math.max(0, Number(updates.target_price_2) || 0)
            : Number(existing.target_price_2 || 0),
        risk_reward:
          updates.risk_reward !== undefined
            ? Math.max(0, Number(updates.risk_reward) || 0)
            : existing.risk_reward,
        stance: updates.stance !== undefined ? String(updates.stance).trim().slice(0, 20) || 'NEUTRAL' : existing.stance,
        strategy_label:
          updates.strategy_label !== undefined
            ? String(updates.strategy_label).trim().slice(0, 32) || 'CUSTOM'
            : existing.strategy_label || 'BAZNI',
        position_size_pct:
          updates.position_size_pct !== undefined
            ? Math.max(0, Math.min(100, Number(updates.position_size_pct) || 0))
            : Number(existing.position_size_pct || 0),
        position_size_usd:
          updates.position_size_usd !== undefined
            ? Math.max(0, Number(updates.position_size_usd) || 0)
            : Number(existing.position_size_usd || 0),
        notes:
          updates.notes !== undefined
            ? String(updates.notes).trim().slice(0, 500)
            : existing.notes || '',
        position_status: nextStatus,
        exit_price: nextExitPrice,
        closed_at: nextClosedAt,
      };
    };

    if (db) {
      let existing: TrackedSnapshot | undefined;
      if (Number.isFinite(snapshotId) && snapshotId > 0) {
        existing = db
          .prepare('SELECT * FROM forecast_snapshots WHERE id = ? LIMIT 1')
          .get(snapshotId) as unknown as TrackedSnapshot | undefined;
      }
      if (!existing && assetId) {
        existing = db
          .prepare('SELECT * FROM forecast_snapshots WHERE LOWER(asset_id) = LOWER(?) LIMIT 1')
          .get(assetId) as unknown as TrackedSnapshot | undefined;
      }
      if (!existing) {
        return { error: 'Zapis nije pronađen u bazi.' };
      }
      const next = normalizeUpdate(existing);
      db.prepare(
        `UPDATE forecast_snapshots SET
          current_price = ?,
          stop_loss = ?,
          target_price = ?,
          target_price_2 = ?,
          risk_reward = ?,
          stance = ?,
          strategy_label = ?,
          position_size_pct = ?,
          position_size_usd = ?,
          notes = ?,
          position_status = ?,
          exit_price = ?,
          closed_at = ?
        WHERE id = ?`
      ).run(
        next.current_price,
        next.stop_loss,
        next.target_price,
        next.target_price_2 ?? 0,
        next.risk_reward,
        next.stance,
        next.strategy_label ?? 'BAZNI',
        next.position_size_pct ?? 0,
        next.position_size_usd ?? 0,
        next.notes ?? '',
        next.position_status ?? 'OPEN',
        next.exit_price ?? 0,
        next.closed_at ?? '',
        existing.id
      );
      return { success: true, item: next };
    }

    const idx = memorySnapshots.findIndex((s) => {
      if (Number.isFinite(snapshotId) && snapshotId > 0 && s.id === snapshotId) return true;
      if (assetId && s.asset_id.toLowerCase() === assetId.toLowerCase()) return true;
      return false;
    });
    if (idx === -1) {
      return { error: 'Zapis nije pronađen u bazi.' };
    }
    const next = normalizeUpdate(memorySnapshots[idx]);
    memorySnapshots[idx] = next;
    return { success: true, item: next };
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
        strategy_label: s.strategy_label ? String(s.strategy_label) : undefined,
        target_price_2: s.target_price_2 !== undefined ? Number(s.target_price_2) : undefined,
        position_size_pct: s.position_size_pct !== undefined ? Number(s.position_size_pct) : undefined,
        position_size_usd: s.position_size_usd !== undefined ? Number(s.position_size_usd) : undefined,
        notes: s.notes !== undefined ? String(s.notes) : undefined,
        position_status: s.position_status === 'CLOSED' ? 'CLOSED' : 'OPEN',
        exit_price: s.exit_price !== undefined ? Number(s.exit_price) : undefined,
        closed_at: s.closed_at ? String(s.closed_at) : undefined,
      });
    }
  },

  replaceSnapshots(snapshots: Array<Partial<TrackedSnapshot>>): TrackedSnapshot[] {
    const seenAssets = new Set<string>();
    const seenIds = new Set<number>();
    const clean: TrackedSnapshot[] = [];
    let fallbackId = 1;

    for (const raw of snapshots) {
      if (!raw || !raw.asset_id || !raw.ticker) continue;
      const assetId = String(raw.asset_id).trim();
      if (!assetId) continue;
      const assetKey = assetId.toLowerCase();
      if (seenAssets.has(assetKey)) continue;
      seenAssets.add(assetKey);

      const rawId = Number(raw.id);
      let id: number;
      if (Number.isSafeInteger(rawId) && rawId > 0 && !seenIds.has(rawId)) {
        id = rawId;
        if (id >= fallbackId) fallbackId = id + 1;
      } else {
        while (seenIds.has(fallbackId)) fallbackId++;
        id = fallbackId++;
      }
      seenIds.add(id);

      const expected7d = Number(raw.expected_price_7d || 0);
      const bearCase = Number(raw.bear_case || 0);
      const positionStatus: 'OPEN' | 'CLOSED' = raw.position_status === 'CLOSED' ? 'CLOSED' : 'OPEN';
      clean.push({
        id,
        asset_id: assetId,
        asset_name: String(raw.asset_name || raw.ticker),
        ticker: String(raw.ticker),
        asset_type: String(raw.asset_type || 'crypto'),
        current_price: Number(raw.current_price || 0),
        expected_price_7d: expected7d,
        bull_case: Number(raw.bull_case || 0),
        bear_case: bearCase,
        stop_loss: raw.stop_loss !== undefined ? Number(raw.stop_loss) : bearCase,
        target_price: raw.target_price !== undefined ? Number(raw.target_price) : expected7d,
        risk_reward: raw.risk_reward !== undefined ? Number(raw.risk_reward) : 0,
        stance: raw.stance ? String(raw.stance) : 'NEUTRAL',
        model_confidence: Number(raw.model_confidence || 0),
        tracked_at: raw.tracked_at ? String(raw.tracked_at) : formatTimestamp(new Date()),
        strategy_label: raw.strategy_label ? String(raw.strategy_label).trim().slice(0, 32) : 'BAZNI',
        target_price_2: raw.target_price_2 !== undefined && Number(raw.target_price_2) > 0 ? Number(raw.target_price_2) : 0,
        position_size_pct: raw.position_size_pct !== undefined ? Math.max(0, Math.min(100, Number(raw.position_size_pct) || 0)) : 0,
        position_size_usd: raw.position_size_usd !== undefined && Number(raw.position_size_usd) > 0 ? Number(raw.position_size_usd) : 0,
        notes: raw.notes ? String(raw.notes).trim().slice(0, 500) : '',
        position_status: positionStatus,
        exit_price: positionStatus === 'CLOSED' && Number(raw.exit_price) > 0 ? Number(raw.exit_price) : 0,
        closed_at: positionStatus === 'CLOSED' ? String(raw.closed_at || '') : '',
      });
    }

    const db = sqliteState.db;
    if (db) {
      db.exec('BEGIN');
      try {
        db.exec('DELETE FROM forecast_snapshots');
        const stmt = db.prepare(
          `INSERT INTO forecast_snapshots (
            id, asset_id, asset_name, ticker, asset_type,
            current_price, expected_price_7d, bull_case, bear_case,
            stop_loss, target_price, risk_reward, stance,
            model_confidence, tracked_at,
            strategy_label, target_price_2, position_size_pct, position_size_usd,
            notes, position_status, exit_price, closed_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        );
        for (const s of clean) {
          stmt.run(
            s.id,
            s.asset_id,
            s.asset_name,
            s.ticker,
            s.asset_type,
            s.current_price,
            s.expected_price_7d,
            s.bull_case,
            s.bear_case,
            s.stop_loss,
            s.target_price,
            s.risk_reward,
            s.stance,
            s.model_confidence,
            s.tracked_at,
            s.strategy_label ?? 'BAZNI',
            s.target_price_2 ?? 0,
            s.position_size_pct ?? 0,
            s.position_size_usd ?? 0,
            s.notes ?? '',
            s.position_status ?? 'OPEN',
            s.exit_price ?? 0,
            s.closed_at ?? ''
          );
        }
        db.exec('COMMIT');
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
      return db
        .prepare('SELECT * FROM forecast_snapshots ORDER BY id DESC')
        .all() as unknown as TrackedSnapshot[];
    }

    memorySnapshots.length = 0;
    memorySnapshots.push(...clean);
    nextSnapshotId = fallbackId;
    return [...memorySnapshots];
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
    const instrumentName = String(params.instrument_name || params.ticker || 'Asset');
    const assetType = String(params.asset_type || 'crypto');
    const ticker = String(params.ticker || params.instrument_name || 'N/A');
    const reportText = String(params.report_text || '');
    const createdAt = params.created_at || formatTimestamp(new Date());
    const currentPrice = Number(params.current_price ?? 0) || 0;
    const aiProvider = String(params.ai_provider ?? 'openrouter');

    if (db) {
      const info = db
        .prepare(
          `INSERT INTO analysis_reports (
            instrument_name, asset_type, ticker, current_price, report_text, ai_provider, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          instrumentName,
          assetType,
          ticker,
          currentPrice,
          reportText,
          aiProvider,
          createdAt
        );
      const id = Number(info.lastInsertRowid);
      return {
        success: true,
        report_id: id,
        report: {
          id,
          instrument_name: instrumentName,
          asset_type: assetType,
          ticker,
          current_price: currentPrice,
          report_text: reportText,
          ai_provider: aiProvider,
          created_at: createdAt,
        } satisfies StoredAnalysisReport,
      };
    }

    const id = nextReportId++;
    const report: StoredAnalysisReport = {
      id,
      instrument_name: instrumentName,
      asset_type: assetType,
      ticker,
      current_price: currentPrice,
      report_text: reportText,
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
    if (entry) assetIndicatorStore.delete(key);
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
    setBoundedTimedEntry(assetIndicatorStore, key, {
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

  replaceItems(
    items: Array<{
      asset_id: string;
      asset_name: string;
      ticker: string;
      asset_type: string;
      icon?: string;
      added_at?: string;
    }>
  ): WatchlistItem[] {
    const seen = new Set<string>();
    const clean: Array<{
      asset_id: string;
      asset_name: string;
      ticker: string;
      asset_type: string;
      icon: string;
      added_at: string;
    }> = [];
    for (const it of items) {
      if (!it || !it.asset_id || !it.asset_type) continue;
      const assetId = String(it.asset_id).trim();
      const assetType = String(it.asset_type).trim().toLowerCase();
      if (!assetId || !assetType) continue;
      const key = `${assetId.toLowerCase()}::${assetType}`;
      if (seen.has(key)) continue;
      seen.add(key);
      clean.push({
        asset_id: assetId,
        asset_name: String(it.asset_name || it.ticker || assetId).trim(),
        ticker: String(it.ticker || assetId).trim().toUpperCase(),
        asset_type: assetType,
        icon: String(it.icon || '').trim(),
        added_at: it.added_at ? String(it.added_at) : formatTimestamp(new Date()),
      });
    }

    const current = WatchlistService.getAll();
    const currentKeys = new Set(
      current.map((w) => `${w.asset_id.toLowerCase()}::${w.asset_type.toLowerCase()}`)
    );
    const changed =
      currentKeys.size !== seen.size || Array.from(seen).some((k) => !currentKeys.has(k));
    if (!changed) {
      return current;
    }

    const db = sqliteState.db;
    if (db) {
      db.exec('BEGIN');
      try {
        db.exec('DELETE FROM watchlist_instruments');
        const stmt = db.prepare(
          'INSERT INTO watchlist_instruments (asset_id, asset_name, ticker, asset_type, icon, added_at) VALUES (?, ?, ?, ?, ?, ?)'
        );
        for (const it of clean) {
          stmt.run(it.asset_id, it.asset_name, it.ticker, it.asset_type, it.icon, it.added_at);
        }
        db.exec('COMMIT');
        watchlistRevision += 1;
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
      return db
        .prepare('SELECT * FROM watchlist_instruments ORDER BY id DESC')
        .all() as unknown as WatchlistItem[];
    }

    memoryWatchlist.length = 0;
    for (const it of clean) {
      memoryWatchlist.push({
        id: nextWatchlistId++,
        ...it,
      });
    }
    watchlistRevision += 1;
    return [...memoryWatchlist];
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
