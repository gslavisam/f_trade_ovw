import 'dotenv/config';
import express from 'express';
import { marketCache } from './cacheManager.ts';
import {
  AIServiceProvider,
  FinancialAgentService,
  MultiAssetDataProvider,
  type MarketAssetItem,
} from './externalApis.ts';
import {
  clampInt,
  createRateLimiter,
  normalizeAssetType,
  parsePositiveId,
} from './middleware.ts';
import {
  ForecastTrackerService,
  getStorageInfo,
  MarketAnalysisService,
  NewsAndSentimentService,
  PriceHistoryCacheService,
  ScreenerSnapshotService,
  type TrackedSnapshot,
  WatchlistService,
} from './store.ts';
import { isEtfAsset } from './types.ts';

export const apiRouter = express.Router();

const aiRateLimitMax = clampInt(process.env.AI_RATE_LIMIT_PER_MIN, 30, 5, 600);
const aiRateLimiter = createRateLimiter({
  windowMs: 60_000,
  maxRequests: aiRateLimitMax,
  message: 'Previše AI zahteva u minuti. Sačekajte trenutak pa pokušajte ponovo.',
});

// --- MARKET ROUTES ---

apiRouter.get('/health', (_req, res) => {
  res.json({
    status: 'Sistemi operativni',
    service: 'Market Pulse AI',
    storage: getStorageInfo(),
  });
});

apiRouter.get('/market/global', async (req, res) => {
  try {
    const assetType = normalizeAssetType(req.query.asset_type, 'crypto');
    const cacheKey = `global_stats_${assetType}`;
    const data = await marketCache.getOrCompute(
      cacheKey,
      60,
      () => MultiAssetDataProvider.getGlobalMarketData(assetType),
      { shouldCache: (v) => Boolean(v) }
    );
    if (!data) {
      return res.status(500).json({ detail: 'Greška pri dohvatanju globalnih podataka' });
    }
    return res.json(data);
  } catch (err) {
    return res.status(500).json({ detail: err instanceof Error ? err.message : 'Greška na serveru' });
  }
});

apiRouter.get('/market/macro', async (req, res) => {
  try {
    const force = req.query.force === '1' || req.query.force === 'true';
    const data = await MultiAssetDataProvider.getMacroContext(force);
    if (!data) {
      return res.status(503).json({ detail: 'Makro kontekst (DXY / US10Y / VIX) trenutno nije dostupan.' });
    }
    return res.json(data);
  } catch (err) {
    return res.status(500).json({ detail: err instanceof Error ? err.message : 'Greška na serveru' });
  }
});

async function getCombinedMarketAssets(assetType: string, limit: number): Promise<MarketAssetItem[]> {
  const rev = WatchlistService.getRevision();
  const cacheKey = `top_assets_${assetType}_${limit}_v${rev}`;
  const cached = marketCache.get<MarketAssetItem[]>(cacheKey);
  if (cached) return cached;

  const baseData = await MultiAssetDataProvider.getTopAssets(assetType, limit);
  const customRows = WatchlistService.getAll(assetType);

  if (customRows.length === 0) {
    if (baseData && baseData.length > 0) {
      marketCache.set(cacheKey, baseData, 60);
    }
    return baseData;
  }

  const customLookup = new Set(customRows.map((r) => r.asset_id.toLowerCase()));
  const markedBase: MarketAssetItem[] = baseData.map((item) =>
    customLookup.has(item.id.toLowerCase()) ? { ...item, is_custom: true } : item
  );
  const baseIds = new Set(baseData.map((item) => item.id.toLowerCase()));
  const missingCustom = customRows.filter((row) => !baseIds.has(row.asset_id.toLowerCase()));

  const extraItems: MarketAssetItem[] = await Promise.all(
    missingCustom.map(async (row) => {
      try {
        const det = await MultiAssetDataProvider.getAssetDetails(row.asset_id, row.asset_type);
        if (det) {
          return {
            ...det,
            name: det.name || row.asset_name,
            ticker: det.ticker || row.ticker,
            icon: det.icon || row.icon || '',
            instrument_kind:
              row.asset_type.toLowerCase() === 'stock'
                ? det.instrument_kind || (isEtfAsset(det.ticker || row.ticker, det.name || row.asset_name, 'stock') ? 'etf' : 'equity')
                : undefined,
            is_custom: true,
          };
        }
      } catch {
        // fallback below
      }
      return {
        id: row.asset_id,
        name: row.asset_name,
        ticker: row.ticker,
        current_price: 0,
        market_cap: 0,
        volume_24h: 0,
        change_24h: 0,
        icon: row.icon || '',
        asset_type: row.asset_type,
        instrument_kind:
          row.asset_type.toLowerCase() === 'stock'
            ? isEtfAsset(row.ticker, row.asset_name, 'stock')
              ? 'etf'
              : 'equity'
            : undefined,
        is_custom: true,
      };
    })
  );

  const combined = [...extraItems, ...markedBase];
  if (combined.length > 0) {
    marketCache.set(cacheKey, combined, 60);
  }
  return combined;
}

apiRouter.get('/market/top', async (req, res) => {
  try {
    const assetType = normalizeAssetType(req.query.asset_type, 'crypto');
    const limit = clampInt(req.query.limit, 10, 1, 50);
    const combined = await getCombinedMarketAssets(assetType, limit);
    return res.json(combined);
  } catch (err) {
    return res.status(500).json({ detail: err instanceof Error ? err.message : 'Greška na serveru' });
  }
});

const SCREENER_SNAPSHOT_MAX_AGE_MS = 30 * 60 * 1000;
const SCREENER_STALE_REVALIDATE_MS = 3 * 60 * 1000;

async function computeAndPersistScreener(
  assetType: string,
  limit: number,
  cacheKey: string,
  force = false
) {
  return marketCache.getOrCompute(
    cacheKey,
    180,
    async () => {
      const baseAssets = await getCombinedMarketAssets(assetType, limit);
      const screened = await AIServiceProvider.getMarketScreener(baseAssets, assetType, force);
      if (screened.length > 0) {
        ScreenerSnapshotService.save(cacheKey, assetType, screened);
      }
      return screened;
    },
    { force, shouldCache: (rows) => Array.isArray(rows) && rows.length > 0 }
  );
}

export async function warmDefaultScreenerSnapshots(): Promise<void> {
  const rev = WatchlistService.getRevision();
  const targets: Array<{ assetType: 'crypto' | 'stock'; limit: number }> = [
    { assetType: 'crypto', limit: 10 },
    { assetType: 'stock', limit: 25 },
  ];
  for (const { assetType, limit } of targets) {
    const cacheKey = `screener_v3_${assetType}_${limit}_v${rev}`;
    try {
      await computeAndPersistScreener(assetType, limit, cacheKey, false);
    } catch {
      // non-fatal background warm-up
    }
  }
  try {
    await MultiAssetDataProvider.getMacroContext(false);
  } catch {
    // non-fatal background warm-up
  }
}

apiRouter.get('/market/screener', async (req, res) => {
  try {
    const assetType = normalizeAssetType(req.query.asset_type, 'crypto');
    const limit = clampInt(req.query.limit, 10, 1, 50);
    const force = req.query.force === '1' || req.query.force === 'true';
    const rev = WatchlistService.getRevision();
    const cacheKey = `screener_v3_${assetType}_${limit}_v${rev}`;

    if (!force) {
      const memCached = marketCache.get(cacheKey);
      if (memCached) {
        const snap = ScreenerSnapshotService.get(cacheKey);
        res.setHeader('X-Screener-Updated-At', String(snap?.updatedAt || Date.now()));
        return res.json(memCached);
      }

      const persisted = ScreenerSnapshotService.get(cacheKey);
      if (persisted && persisted.items.length > 0) {
        const ageMs = Date.now() - persisted.updatedAt;
        if (ageMs <= SCREENER_SNAPSHOT_MAX_AGE_MS) {
          if (ageMs > SCREENER_STALE_REVALIDATE_MS) {
            void computeAndPersistScreener(assetType, limit, cacheKey, false).catch(() => {});
          }
          res.setHeader('X-Screener-Updated-At', String(persisted.updatedAt));
          return res.json(persisted.items);
        }
      }
    }

    const screened = await computeAndPersistScreener(assetType, limit, cacheKey, force);
    res.setHeader('X-Screener-Updated-At', String(Date.now()));
    return res.json(screened);
  } catch (err) {
    return res.status(500).json({ detail: err instanceof Error ? err.message : 'Greška u Swing Screener-u' });
  }
});

apiRouter.get('/market/discover', async (req, res) => {
  try {
    const assetType = normalizeAssetType(req.query.asset_type, 'crypto');
    const rawMode = String(req.query.mode || 'trending').toLowerCase();
    const mode = (
      rawMode === 'most_traded' || rawMode === 'movers' || rawMode === 'etf' ? rawMode : 'trending'
    ) as 'trending' | 'most_traded' | 'movers' | 'etf';

    const cacheKey = `discover_${assetType}_${mode}`;
    const data = await marketCache.getOrCompute(
      cacheKey,
      120,
      () => MultiAssetDataProvider.getDiscoveryAssets(assetType, mode),
      { shouldCache: (rows) => Array.isArray(rows) && rows.length > 0 }
    );
    return res.json(data);
  } catch (err) {
    return res.status(500).json({ detail: err instanceof Error ? err.message : 'Greška pri otkrivanju tržišta' });
  }
});

apiRouter.get('/watchlist', (req, res) => {
  const assetType = req.query.asset_type ? String(req.query.asset_type).toLowerCase() : undefined;
  return res.json(WatchlistService.getAll(assetType));
});

apiRouter.post('/watchlist', (req, res) => {
  const { asset_id, asset_name, ticker, asset_type = 'stock', icon = '' } = req.body || {};
  const result = WatchlistService.add({
    asset_id: String(asset_id || ''),
    asset_name: String(asset_name || ticker || asset_id || ''),
    ticker: String(ticker || asset_id || ''),
    asset_type: String(asset_type || 'stock'),
    icon: String(icon || ''),
  });

  if (result.error) {
    return res.status(400).json({ detail: result.error });
  }
  return res.json({ success: true, item: result.item });
});

apiRouter.post('/watchlist/sync', (req, res) => {
  const storage = getStorageInfo();
  res.setHeader('X-Storage-Persistent', storage.persistent ? 'true' : 'false');
  if (!storage.persistent && Array.isArray(req.body?.items)) {
    return res.json(WatchlistService.replaceItems(req.body.items));
  }
  return res.json(WatchlistService.getAll());
});

apiRouter.delete('/watchlist', (req, res) => {
  const assetId = String(req.query.asset_id || req.body?.asset_id || '').trim();
  const assetType = String(req.query.asset_type || req.body?.asset_type || '').trim();
  if (!assetId || !assetType) {
    return res.status(400).json({ detail: 'Potrebni su asset_id i asset_type.' });
  }
  const ok = WatchlistService.remove(assetId, assetType);
  if (!ok) {
    return res.status(404).json({ detail: 'Instrument nije pronađen u listi.' });
  }
  return res.json({ success: true });
});

apiRouter.get('/asset/search', async (req, res) => {
  try {
    const q = String(req.query.q || '').trim();
    if (!q) return res.json([]);
    const assetTypeFilter = req.query.asset_type
      ? String(req.query.asset_type).toLowerCase()
      : undefined;
    const cacheKey = `search_${assetTypeFilter || 'all'}_${q.toLowerCase()}`;
    const cached = marketCache.get(cacheKey);
    if (cached) return res.json(cached);

    const results = await MultiAssetDataProvider.searchAssets(q, assetTypeFilter);
    marketCache.set(cacheKey, results, 120);
    return res.json(results);
  } catch (err) {
    return res.status(500).json({ detail: err instanceof Error ? err.message : 'Greška pri pretrazi' });
  }
});

apiRouter.get('/asset/:assetId', async (req, res) => {
  try {
    const assetId = req.params.assetId;
    const assetType = String(req.query.asset_type || 'crypto');
    const data = await MultiAssetDataProvider.getAssetDetails(assetId, assetType);
    if (!data) {
      return res.status(404).json({ detail: 'Instrument nije pronađen' });
    }
    return res.json(data);
  } catch (err) {
    return res.status(500).json({ detail: err instanceof Error ? err.message : 'Greška na serveru' });
  }
});

apiRouter.get('/asset/:assetId/history', async (req, res) => {
  try {
    const assetId = req.params.assetId;
    const days = clampInt(req.query.days, 7, 1, 750);
    const assetType = normalizeAssetType(req.query.asset_type, 'crypto');
    const force = req.query.force === '1' || req.query.force === 'true';
    const cached =
      !force && days <= 7 ? PriceHistoryCacheService.getHistory(`${assetId}_${assetType}`, String(days)) : null;
    if (cached) {
      return res.json(cached);
    }
    const inflightKey = `hist_inflight_${assetType}_${assetId.toLowerCase()}_${days}`;
    const data = await marketCache.getOrCompute(
      inflightKey,
      days <= 7 ? 60 : 30,
      () => MultiAssetDataProvider.getPriceHistory(assetId, assetType, days, force),
      { force, shouldCache: (rows) => Array.isArray(rows) && rows.length > 0 }
    );
    if (days <= 7 && data && data.length > 0) {
      PriceHistoryCacheService.saveHistory(`${assetId}_${assetType}`, String(days), data);
    }
    return res.json(data);
  } catch (err) {
    return res.status(500).json({ detail: err instanceof Error ? err.message : 'Greška na serveru' });
  }
});

apiRouter.get('/asset/:assetId/brief', async (req, res) => {
  try {
    const assetId = req.params.assetId;
    const assetType = normalizeAssetType(req.query.asset_type, 'crypto');
    const name = String(req.query.name || assetId);
    const ticker = String(req.query.ticker || assetId);
    const price = Number(req.query.price || 0) || 0;
    const change = Number(req.query.change || 0) || 0;
    const force = req.query.force === '1' || req.query.force === 'true';
    const cacheKey = `brief_v1_${assetType}_${assetId.toLowerCase()}`;
    const data = await marketCache.getOrCompute(
      cacheKey,
      60,
      () => AIServiceProvider.getAssetBrief(assetId, assetType, name, ticker, price, change, force),
      { force }
    );
    return res.json(data);
  } catch (err) {
    return res.status(500).json({ detail: err instanceof Error ? err.message : 'Greška pri dohvatanju brzog pregleda' });
  }
});

apiRouter.get('/asset/:assetId/telemetry', async (req, res) => {
  try {
    const assetId = req.params.assetId;
    const assetType = normalizeAssetType(req.query.asset_type, 'crypto');
    const name = String(req.query.name || assetId);
    const ticker = String(req.query.ticker || assetId);
    const force = req.query.force === '1' || req.query.force === 'true';
    const cacheKey = `telemetry_v5_${assetType}_${assetId.toLowerCase()}`;
    const data = await marketCache.getOrCompute(
      cacheKey,
      300,
      () => AIServiceProvider.getAssetTelemetry(assetId, assetType, name, ticker, force),
      { force }
    );
    return res.json(data);
  } catch (err) {
    return res.status(500).json({ detail: err instanceof Error ? err.message : 'Greška pri dohvatanju telemetrije' });
  }
});

// --- AI ROUTES ---

apiRouter.post('/ai/analysis', aiRateLimiter.middleware, async (req, res) => {
  try {
    const {
      asset_name,
      ticker,
      asset_type = 'crypto',
      current_price,
      change_24h,
      history = [],
      force = false,
    } = req.body || {};

    const effectiveName = String(asset_name || ticker || '').trim();
    const effectiveTicker = String(ticker || asset_name || '').trim();
    if (!effectiveName) {
      return res.status(400).json({ detail: 'Potreban je naziv ili ticker instrumenta.' });
    }
    const normalizedType = normalizeAssetType(asset_type, 'crypto');
    const forceRefresh = force === true || force === '1' || force === 'true';
    const aiKey = marketCache.generateAiKey(
      effectiveName,
      Number(current_price || 0),
      normalizedType,
      effectiveTicker
    );
    const cachedAi = forceRefresh ? null : marketCache.get(`ai_${aiKey}`);
    if (cachedAi) {
      return res.json(cachedAi);
    }

    const assetIdKey = effectiveName.toLowerCase();
    const dbNews = NewsAndSentimentService.getCachedSentiment(assetIdKey);

    const analysis = await AIServiceProvider.getMarketAnalysis(
      effectiveName,
      effectiveTicker,
      normalizedType,
      Number(current_price || 0),
      Number(change_24h || 0),
      Array.isArray(history) ? history : [],
      forceRefresh
    );

    if (!analysis || 'error' in analysis) {
      return res.status(500).json({
        detail: (analysis && String(analysis.error)) || 'AI analiza trenutno nije dostupna',
      });
    }

    if (!dbNews && analysis.news_sentiment && typeof analysis.news_sentiment === 'object') {
      const ns = analysis.news_sentiment as { score?: string; headline?: string };
      const score = ns.score === 'BULLISH' ? 1.0 : ns.score === 'BEARISH' ? 0.0 : 0.5;
      NewsAndSentimentService.cacheSentiment(assetIdKey, score, ns.score || 'NEUTRAL', [
        { text: ns.headline || '' },
      ]);
    }

    marketCache.set(`ai_${aiKey}`, analysis, 420);
    return res.json(analysis);
  } catch (err) {
    return res.status(500).json({ detail: err instanceof Error ? err.message : 'AI analiza trenutno nije dostupna' });
  }
});

apiRouter.post('/chat', aiRateLimiter.middleware, async (req, res) => {
  try {
    const { messages = [], use_portfolio_context = false, asset_context } = req.body || {};
    const msgList = Array.isArray(messages) ? messages : [];
    let portfolioContext: string | undefined;

    if (use_portfolio_context) {
      const userAssets = ForecastTrackerService.getTrackedAssets();
      if (userAssets.length > 0) {
        const assetsInfo = userAssets
          .map(
            (a) =>
              `- ${a.asset_name} (${a.ticker}): Ulaz $${a.current_price.toFixed(2)}, Cilj $${(
                a.target_price || a.expected_price_7d
              ).toFixed(2)}, Stop-Loss $${(a.stop_loss || a.bear_case).toFixed(2)}`
          )
          .join('\n');
        portfolioContext = `VAŽNO: Korisnik u svom portfoliju prati sledeće swing pozicije:\n${assetsInfo}\nKada odgovaraš na pitanja, uzmi u obzir ove instrumente, njihove ciljeve i stop-loss nivoe.`;
      }
    }

    const result = await AIServiceProvider.getChatResponse(msgList, asset_context, portfolioContext);
    return res.json(result);
  } catch (err) {
    return res.status(500).json({
      detail: err instanceof Error ? err.message : 'AI asistent trenutno nije dostupan.',
    });
  }
});

// --- TRACKER ROUTES ---

async function buildTrackerLiveResponse(snapshots: TrackedSnapshot[], forceRefresh = false) {
  const enriched = await Promise.all(
    snapshots.map(async (snap) => {
      const cacheKey = `live_px_${snap.asset_type}_${snap.asset_id.toLowerCase()}`;
      let livePrice = forceRefresh ? null : marketCache.get<number>(cacheKey);
      if (livePrice === null) {
        try {
          const det = await MultiAssetDataProvider.getAssetDetails(snap.asset_id, snap.asset_type);
          livePrice = det?.current_price || snap.current_price;
          if (livePrice > 0) marketCache.set(cacheKey, livePrice, 60);
        } catch {
          livePrice = snap.current_price;
        }
      }
      const entry = (snap.current_price || 0) > 0 ? snap.current_price : livePrice;
      const target = (snap.target_price || 0) > 0 ? snap.target_price : (snap.expected_price_7d || 0);
      const stop = (snap.stop_loss || 0) > 0 ? snap.stop_loss : (snap.bear_case || 0);
      const isClosed = snap.position_status === 'CLOSED';
      const evalPrice =
        isClosed && Number(snap.exit_price || 0) > 0 ? Number(snap.exit_price) : livePrice;
      const actualPct = entry > 0 ? ((evalPrice - entry) / entry) * 100 : 0;
      const expectedPct = entry > 0 ? ((target - entry) / entry) * 100 : 0;
      const stanceUpper = String(snap.stance || 'NEUTRAL').toUpperCase();
      const isShort =
        stanceUpper === 'SHORT' ||
        stanceUpper === 'BEARISH' ||
        (entry > 0 && target > 0 && target < entry);

      let status: 'TARGET_HIT' | 'STOP_HIT' | 'ON_TRACK' | 'OFF_TRACK' | 'CLOSED' = 'ON_TRACK';
      if (isClosed) {
        status = 'CLOSED';
      } else if (isShort) {
        if (livePrice <= target && target > 0) status = 'TARGET_HIT';
        else if (livePrice >= stop && stop > 0) status = 'STOP_HIT';
        else if (livePrice <= entry) status = 'ON_TRACK';
        else status = 'OFF_TRACK';
      } else {
        if (livePrice >= target && target > 0) status = 'TARGET_HIT';
        else if (livePrice <= stop && stop > 0) status = 'STOP_HIT';
        else if (livePrice >= entry) status = 'ON_TRACK';
        else status = 'OFF_TRACK';
      }

      const directedReturnPct = isShort ? -actualPct : actualPct;
      const sizeUsd = Number(snap.position_size_usd || 0);
      const pnlUsd = sizeUsd > 0 ? Number(((sizeUsd * directedReturnPct) / 100).toFixed(2)) : undefined;

      return {
        ...snap,
        live_price: livePrice,
        actual_change_pct: Number(actualPct.toFixed(2)),
        directed_return_pct: Number(directedReturnPct.toFixed(2)),
        expected_change_pct: Number(expectedPct.toFixed(2)),
        pnl_usd: pnlUsd,
        status,
      };
    })
  );

  const total = enriched.length;
  const openCount = enriched.filter((i) => i.status !== 'CLOSED').length;
  const closedCount = enriched.filter((i) => i.status === 'CLOSED').length;
  const onTrackCount = enriched.filter((i) =>
    i.status === 'CLOSED'
      ? i.directed_return_pct > 0
      : i.status === 'TARGET_HIT' || i.status === 'ON_TRACK'
  ).length;
  const targetHits = enriched.filter((i) => i.status === 'TARGET_HIT').length;
  const winRatePct = total > 0 ? Math.round((onTrackCount / total) * 100) : 0;
  const avgReturnPct =
    total > 0
      ? Number((enriched.reduce((s, i) => s + i.directed_return_pct, 0) / total).toFixed(2))
      : 0;
  const totalPnlUsd = Number(
    enriched.reduce((s, i) => s + (typeof i.pnl_usd === 'number' ? i.pnl_usd : 0), 0).toFixed(2)
  );

  return {
    items: enriched,
    summary: {
      total,
      open_count: openCount,
      closed_count: closedCount,
      on_track_count: onTrackCount,
      target_hits: targetHits,
      win_rate_pct: winRatePct,
      avg_return_pct: avgReturnPct,
      total_pnl_usd: totalPnlUsd,
    },
    storage: getStorageInfo(),
  };
}

apiRouter.get('/tracker', (_req, res) => {
  const storage = getStorageInfo();
  res.setHeader('X-Storage-Persistent', storage.persistent ? 'true' : 'false');
  res.json(ForecastTrackerService.getTrackedAssets());
});

apiRouter.post('/tracker/sync', (req, res) => {
  const storage = getStorageInfo();
  res.setHeader('X-Storage-Persistent', storage.persistent ? 'true' : 'false');
  if (!storage.persistent && Array.isArray(req.body?.snapshots)) {
    return res.json(ForecastTrackerService.replaceSnapshots(req.body.snapshots));
  }
  return res.json(ForecastTrackerService.getTrackedAssets());
});

apiRouter.get('/tracker/live', async (_req, res) => {
  try {
    const snapshots = ForecastTrackerService.getTrackedAssets();
    return res.json(await buildTrackerLiveResponse(snapshots, false));
  } catch (err) {
    return res.status(500).json({ detail: err instanceof Error ? err.message : 'Greška u Trackeru' });
  }
});

apiRouter.post('/tracker/live', async (req, res) => {
  try {
    const storage = getStorageInfo();
    res.setHeader('X-Storage-Persistent', storage.persistent ? 'true' : 'false');
    const snapshots =
      !storage.persistent && Array.isArray(req.body?.snapshots)
        ? ForecastTrackerService.replaceSnapshots(req.body.snapshots)
        : ForecastTrackerService.getTrackedAssets();
    return res.json(await buildTrackerLiveResponse(snapshots, Boolean(req.body?.force)));
  } catch (err) {
    return res.status(500).json({ detail: err instanceof Error ? err.message : 'Greška u Trackeru' });
  }
});

apiRouter.post('/tracker', (req, res) => {
  const {
    asset_id,
    asset_name,
    ticker,
    asset_type = 'crypto',
    current_price,
    expected_price_7d,
    bull_case,
    bear_case,
    stop_loss,
    target_price,
    target_price_2,
    risk_reward,
    stance,
    model_confidence,
    strategy_label,
    position_size_pct,
    position_size_usd,
    notes,
    position_status,
    exit_price,
  } = req.body || {};

  const numPrice = Number(current_price || 0);
  const numStop = stop_loss !== undefined ? Number(stop_loss) : undefined;
  const numTarget = target_price !== undefined ? Number(target_price) : undefined;
  const numTarget2 = target_price_2 !== undefined ? Number(target_price_2) : undefined;
  const numExit = exit_price !== undefined ? Number(exit_price) : undefined;
  if (numPrice > 0) {
    const offScale = (v?: number) => typeof v === 'number' && v > 0 && (v < numPrice * 0.1 || v > numPrice * 10);
    if (offScale(numStop) || offScale(numTarget) || offScale(numTarget2) || offScale(numExit)) {
      return res.status(400).json({
        detail: 'Target, Stop-Loss ili Exit nivoi nisu usklađeni sa ulaznom cenom instrumenta.',
      });
    }
  }

  const result = ForecastTrackerService.addTrackedAsset({
    asset_id,
    asset_name,
    ticker,
    asset_type,
    current_price: numPrice,
    expected_price_7d: Number(expected_price_7d || 0),
    bull_case: Number(bull_case || 0),
    bear_case: Number(bear_case || 0),
    stop_loss: numStop,
    target_price: numTarget,
    target_price_2: numTarget2,
    risk_reward: risk_reward !== undefined ? Number(risk_reward) : undefined,
    stance: stance ? String(stance) : undefined,
    model_confidence: Number(model_confidence || 0),
    strategy_label: strategy_label ? String(strategy_label) : undefined,
    position_size_pct: position_size_pct !== undefined ? Number(position_size_pct) : undefined,
    position_size_usd: position_size_usd !== undefined ? Number(position_size_usd) : undefined,
    notes: notes !== undefined ? String(notes) : undefined,
    position_status: position_status === 'CLOSED' ? 'CLOSED' : 'OPEN',
    exit_price: numExit,
  });

  if ('error' in result && result.error) {
    return res.status(400).json({ detail: result.error });
  }
  return res.json(result);
});

apiRouter.patch('/tracker/:snapshotId', (req, res) => {
  const id = parsePositiveId(req.params.snapshotId);
  const body = req.body || {};
  const assetId = body.asset_id ? String(body.asset_id).trim() : undefined;
  if (id === null && !assetId) {
    return res.status(400).json({ detail: 'Neispravan ID zapisa.' });
  }

  const numPrice = body.current_price !== undefined ? Number(body.current_price) : undefined;
  const numStop = body.stop_loss !== undefined ? Number(body.stop_loss) : undefined;
  const numTarget = body.target_price !== undefined ? Number(body.target_price) : undefined;
  const numTarget2 = body.target_price_2 !== undefined ? Number(body.target_price_2) : undefined;
  const numExit = body.exit_price !== undefined ? Number(body.exit_price) : undefined;

  if (numPrice !== undefined && (!Number.isFinite(numPrice) || numPrice <= 0)) {
    return res.status(400).json({ detail: 'Ulazna cena mora biti pozitivan broj.' });
  }

  const refPrice = numPrice && numPrice > 0 ? numPrice : 0;
  if (refPrice > 0) {
    const offScale = (v?: number) => typeof v === 'number' && v > 0 && (v < refPrice * 0.1 || v > refPrice * 10);
    if (offScale(numStop) || offScale(numTarget) || offScale(numTarget2) || offScale(numExit)) {
      return res.status(400).json({
        detail: 'Target, Stop-Loss ili Exit nivoi nisu usklađeni sa ulaznom cenom instrumenta.',
      });
    }
  }

  const result = ForecastTrackerService.updateTrackedAsset(
    id ?? -1,
    {
      current_price: numPrice,
      stop_loss: numStop,
      target_price: numTarget,
      target_price_2: numTarget2,
      risk_reward: body.risk_reward !== undefined ? Number(body.risk_reward) : undefined,
      stance: body.stance !== undefined ? String(body.stance) : undefined,
      strategy_label: body.strategy_label !== undefined ? String(body.strategy_label) : undefined,
      position_size_pct: body.position_size_pct !== undefined ? Number(body.position_size_pct) : undefined,
      position_size_usd: body.position_size_usd !== undefined ? Number(body.position_size_usd) : undefined,
      notes: body.notes !== undefined ? String(body.notes) : undefined,
      position_status:
        body.position_status === 'CLOSED'
          ? 'CLOSED'
          : body.position_status === 'OPEN'
            ? 'OPEN'
            : undefined,
      exit_price: numExit,
    },
    assetId
  );

  if ('error' in result && result.error) {
    return res.status(404).json({ detail: result.error });
  }
  return res.json(result);
});

apiRouter.delete('/tracker/:snapshotId', (req, res) => {
  const id = parsePositiveId(req.params.snapshotId);
  const assetId = req.query.asset_id ? String(req.query.asset_id).trim() : undefined;
  if (id === null && !assetId) {
    return res.status(400).json({ detail: 'Neispravan ID zapisa.' });
  }
  const ok = ForecastTrackerService.removeTrackedAsset(id ?? -1, assetId);
  if (!ok) {
    return res.status(404).json({ detail: 'Zapis nije pronađen u bazi.' });
  }
  return res.json({ success: true });
});

// --- FINANCIAL AGENT REPORT ROUTES ---

apiRouter.post('/analysis/run', aiRateLimiter.middleware, async (req, res) => {
  try {
    const {
      instrument_name,
      asset_type = 'crypto',
      ticker,
      save = true,
      force = false,
    } = req.body || {};

    const normalizedType = normalizeAssetType(asset_type, 'crypto');
    const effectiveTicker = String(ticker || instrument_name || '').trim();
    const effectiveInstrumentName = String(instrument_name || ticker || '').trim();
    if (!effectiveTicker) {
      return res.status(400).json({ detail: 'Potreban je ticker ili naziv instrumenta.' });
    }

    const forceRefresh = force === true || force === '1' || force === 'true';
    const runKey = `run_${effectiveTicker.toUpperCase()}_${normalizedType}`;
    const cachedRun = forceRefresh
      ? null
      : marketCache.get<{
          instrument_name: string;
          asset_type: string;
          ticker: string;
          current_price: number;
          report: string;
          ai_provider: string;
        }>(runKey);

    if (cachedRun) {
      let savedReport = undefined;
      if (save) {
        const saved = MarketAnalysisService.saveReport({
          instrument_name: cachedRun.instrument_name,
          asset_type: cachedRun.asset_type,
          ticker: cachedRun.ticker,
          report_text: cachedRun.report,
          current_price: cachedRun.current_price,
          ai_provider: cachedRun.ai_provider,
        });
        savedReport = saved.report;
      }
      return res.json({ ...cachedRun, saved_report: savedReport });
    }

    const result = await FinancialAgentService.runAnalysis(
      effectiveInstrumentName,
      normalizedType,
      effectiveTicker,
      forceRefresh
    );

    if ('error' in result) {
      return res.status(500).json({ detail: result.error });
    }

    let savedReport = undefined;
    if (save) {
      const saved = MarketAnalysisService.saveReport({
        instrument_name: result.instrument_name || effectiveInstrumentName,
        asset_type: result.asset_type || normalizedType,
        ticker: result.ticker || effectiveTicker,
        report_text: result.report,
        current_price: result.current_price,
        ai_provider: result.ai_provider,
      });
      savedReport = saved.report;
    }

    marketCache.set(runKey, result, 900);
    return res.json({ ...result, saved_report: savedReport });
  } catch (err) {
    return res.status(500).json({ detail: err instanceof Error ? err.message : 'Greška pri analizi' });
  }
});

apiRouter.get('/analysis', (_req, res) => {
  res.json(MarketAnalysisService.getAllReports());
});

apiRouter.get('/analysis/sync', (_req, res) => {
  const storage = getStorageInfo();
  const full = storage.persistent
    ? MarketAnalysisService.getAllFullReports().map((r) => ({
        ...r,
        preview: (r.report_text || '').slice(0, 200),
      }))
    : [];
  return res.json({ persistent: storage.persistent, reports: full });
});

apiRouter.post('/analysis/sync', (req, res) => {
  const storage = getStorageInfo();
  if (!storage.persistent && Array.isArray(req.body?.reports)) {
    MarketAnalysisService.restoreReports(req.body.reports);
  }
  const full = MarketAnalysisService.getAllFullReports().map((r) => ({
    ...r,
    preview: (r.report_text || '').slice(0, 200),
  }));
  return res.json(full);
});

apiRouter.get('/analysis/:reportId', (req, res) => {
  const id = parsePositiveId(req.params.reportId);
  if (id === null) {
    return res.status(400).json({ detail: 'Neispravan ID izveštaja.' });
  }
  const report = MarketAnalysisService.getReport(id);
  if (!report) {
    return res.status(404).json({ detail: 'Izveštaj nije pronađen.' });
  }
  return res.json(report);
});

apiRouter.delete('/analysis/:reportId', (req, res) => {
  const id = parsePositiveId(req.params.reportId);
  const ticker = req.query.ticker ? String(req.query.ticker).trim() : undefined;
  const createdAt = req.query.created_at ? String(req.query.created_at).trim() : undefined;
  if (id === null && !(ticker && createdAt)) {
    return res.status(400).json({ detail: 'Neispravan ID izveštaja.' });
  }
  const ok = MarketAnalysisService.deleteReport(id ?? -1, ticker, createdAt);
  if (!ok) {
    return res.status(404).json({ detail: 'Izveštaj nije pronađen.' });
  }
  return res.json({ success: true });
});
