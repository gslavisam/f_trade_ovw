import { marketCache } from '../cacheManager.ts';
import { isEtfAsset, isStablecoinAsset, isTokenizedRwaAsset, type OptionsContextInfo } from '../types.ts';

export interface NormalizedOptionContract {
  expiry: string; // YYYY-MM-DD
  daysToExpiry: number;
  strike: number;
  type: 'C' | 'P';
  oi: number;
  volume: number;
  ivPct: number | null;
  midUsd: number | null;
}

const MONTH_MAP: Record<string, string> = {
  JAN: '01',
  FEB: '02',
  MAR: '03',
  APR: '04',
  MAY: '05',
  JUN: '06',
  JUL: '07',
  AUG: '08',
  SEP: '09',
  OCT: '10',
  NOV: '11',
  DEC: '12',
};

const DERIBIT_DIRECT_CURRENCIES = new Set(['BTC', 'ETH']);
const DERIBIT_USDC_BASES = new Set(['SOL', 'XRP', 'AVAX', 'TRX', 'HYPE', 'BTC', 'ETH']);
const BINANCE_EAPI_BASES = new Set(['BTC', 'ETH', 'SOL', 'BNB', 'XRP', 'DOGE', 'XAU', 'XAG']);

const REQUEST_TIMEOUT_MS = 7000;
const OPTIONS_RESULT_TTL_SEC = 600; // 10 min
const BULK_RAW_TTL_SEC = 300; // 5 min

const HEDGING_NOTE =
  'Put/Call OI često uključuje zaštitne (hedging) pozicije — nije samostalan smerovni signal.';

function parseCleanNumber(val: unknown): number | null {
  if (typeof val === 'number') return Number.isFinite(val) ? val : null;
  if (typeof val !== 'string') return null;
  const cleaned = val.replace(/[$,%\s,]/g, '').trim();
  if (!cleaned || cleaned === '--' || cleaned === 'N/A' || cleaned === '-') return null;
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : null;
}

function roundPrice(v: number, ref: number): number {
  const dec = ref > 0 && ref < 2 ? 4 : ref < 20 ? 3 : ref < 500 ? 2 : 0;
  return Number(v.toFixed(dec));
}

function formatPriceBrief(v: number, ref: number): string {
  const dec = ref > 0 && ref < 2 ? 4 : ref < 20 ? 3 : ref < 500 ? 2 : 0;
  return `$${v.toLocaleString('en-US', { minimumFractionDigits: dec, maximumFractionDigits: dec })}`;
}

function daysUntilExpiry(isoDate: string, nowMs: number): number {
  const ts = Date.parse(`${isoDate}T08:00:00Z`);
  if (!Number.isFinite(ts)) return 0;
  return Math.max(0, Math.round((ts - nowMs) / 86_400_000));
}

function parseDeribitDate(raw: string): string | null {
  const m = /^(\d{1,2})([A-Z]{3})(\d{2})$/i.exec(raw.trim());
  if (!m) return null;
  const dd = m[1].padStart(2, '0');
  const mm = MONTH_MAP[m[2].toUpperCase()];
  const yyyy = `20${m[3]}`;
  if (!mm) return null;
  return `${yyyy}-${mm}-${dd}`;
}

function parseBinanceYYMMDD(raw: string): string | null {
  const m = /^(\d{2})(\d{2})(\d{2})$/.exec(raw.trim());
  if (!m) return null;
  return `20${m[1]}-${m[2]}-${m[3]}`;
}

function parseNasdaqExpiry(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  const parsed = Date.parse(`${trimmed} UTC`);
  if (!Number.isFinite(parsed)) {
    const fallback = Date.parse(trimmed);
    if (!Number.isFinite(fallback)) return null;
    return new Date(fallback).toISOString().slice(0, 10);
  }
  return new Date(parsed).toISOString().slice(0, 10);
}

async function fetchJsonWithTimeout<T>(url: string, headers: Record<string, string> = {}): Promise<T | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      headers: {
        Accept: 'application/json',
        ...headers,
      },
      signal: controller.signal,
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export function computeMaxPain(
  contracts: Array<{ strike: number; type: 'C' | 'P'; oi: number }>
): number | null {
  if (!contracts.length) return null;
  const byStrike = new Map<number, { callOi: number; putOi: number }>();
  let totalOi = 0;
  for (const c of contracts) {
    if (!(c.strike > 0) || !(c.oi > 0)) continue;
    const prev = byStrike.get(c.strike) || { callOi: 0, putOi: 0 };
    if (c.type === 'C') prev.callOi += c.oi;
    else prev.putOi += c.oi;
    byStrike.set(c.strike, prev);
    totalOi += c.oi;
  }
  if (totalOi <= 0 || byStrike.size < 2) return null;

  const strikes = Array.from(byStrike.keys()).sort((a, b) => a - b);
  let bestStrike: number | null = null;
  let minPayout = Number.POSITIVE_INFINITY;

  for (const settle of strikes) {
    let payout = 0;
    for (const [k, { callOi, putOi }] of byStrike.entries()) {
      if (settle > k && callOi > 0) payout += (settle - k) * callOi;
      if (settle < k && putOi > 0) payout += (k - settle) * putOi;
    }
    if (payout < minPayout) {
      minPayout = payout;
      bestStrike = settle;
    }
  }
  return bestStrike;
}

export function buildOptionsSummary(params: {
  symbol: string;
  source: OptionsContextInfo['source'];
  contracts: NormalizedOptionContract[];
  spotPrice: number;
  nowMs?: number;
}): OptionsContextInfo | null {
  const { symbol, source, contracts, spotPrice, nowMs = Date.now() } = params;
  if (!(spotPrice > 0) || !contracts.length) return null;

  const byExpiry = new Map<string, NormalizedOptionContract[]>();
  for (const c of contracts) {
    if (!c.expiry || !(c.strike > 0)) continue;
    if (c.oi <= 0 && c.volume <= 0 && (c.ivPct === null || c.ivPct <= 0) && (c.midUsd === null || c.midUsd <= 0)) {
      continue;
    }
    const list = byExpiry.get(c.expiry) || [];
    list.push(c);
    byExpiry.set(c.expiry, list);
  }
  if (byExpiry.size === 0) return null;

  const expiryMeta = Array.from(byExpiry.entries())
    .map(([expiry, list]) => ({
      expiry,
      dte: list[0]?.daysToExpiry ?? daysUntilExpiry(expiry, nowMs),
      totalOi: list.reduce((s, x) => s + Math.max(0, x.oi), 0),
      totalVol: list.reduce((s, x) => s + Math.max(0, x.volume), 0),
      list,
    }))
    .filter((e) => e.dte >= 1)
    .sort((a, b) => a.dte - b.dte);

  if (expiryMeta.length === 0) return null;

  // Prefer nearest swing-relevant expiry (>= 7 DTE with activity) so 0DTE/1DTE noise doesn't distort levels
  const target =
    expiryMeta.find((e) => e.dte >= 7 && (e.totalOi > 0 || e.totalVol > 0)) ||
    expiryMeta.find((e) => e.dte >= 3 && (e.totalOi > 0 || e.totalVol > 0)) ||
    expiryMeta[0];

  const targetContracts = target.list;
  let totalCallOi = 0;
  let totalPutOi = 0;
  let totalCallVol = 0;
  let totalPutVol = 0;
  const strikeMap = new Map<number, { callOi: number; putOi: number; call?: NormalizedOptionContract; put?: NormalizedOptionContract }>();

  for (const c of targetContracts) {
    const entry = strikeMap.get(c.strike) || { callOi: 0, putOi: 0 };
    if (c.type === 'C') {
      totalCallOi += Math.max(0, c.oi);
      totalCallVol += Math.max(0, c.volume);
      entry.callOi += Math.max(0, c.oi);
      entry.call = c;
    } else {
      totalPutOi += Math.max(0, c.oi);
      totalPutVol += Math.max(0, c.volume);
      entry.putOi += Math.max(0, c.oi);
      entry.put = c;
    }
    strikeMap.set(c.strike, entry);
  }

  const totalOi = totalCallOi + totalPutOi;
  const putCallOiRatio =
    totalCallOi > 0 && totalPutOi >= 0 ? Number((totalPutOi / totalCallOi).toFixed(2)) : null;
  const putCallVolRatio =
    totalCallVol > 0 && totalPutVol >= 0 ? Number((totalPutVol / totalCallVol).toFixed(2)) : null;

  let callWall: number | null = null;
  let maxCallOiAbove = 0;
  let fallbackCallWall: number | null = null;
  let maxCallOiAny = 0;

  let putWall: number | null = null;
  let maxPutOiBelow = 0;
  let fallbackPutWall: number | null = null;
  let maxPutOiAny = 0;

  for (const [strike, entry] of strikeMap.entries()) {
    if (entry.callOi > maxCallOiAny) {
      maxCallOiAny = entry.callOi;
      fallbackCallWall = strike;
    }
    if (strike >= spotPrice * 0.98 && entry.callOi > maxCallOiAbove) {
      maxCallOiAbove = entry.callOi;
      callWall = strike;
    }
    if (entry.putOi > maxPutOiAny) {
      maxPutOiAny = entry.putOi;
      fallbackPutWall = strike;
    }
    if (strike <= spotPrice * 1.02 && entry.putOi > maxPutOiBelow) {
      maxPutOiBelow = entry.putOi;
      putWall = strike;
    }
  }
  if (callWall === null && maxCallOiAny > 0) callWall = fallbackCallWall;
  if (putWall === null && maxPutOiAny > 0) putWall = fallbackPutWall;

  const maxPainRaw = totalOi > 0 ? computeMaxPain(targetContracts) : null;
  const maxPain = maxPainRaw !== null ? roundPrice(maxPainRaw, spotPrice) : null;

  // ATM strike selection for IV and Expected Move (straddle mid preferred, 1-sigma IV fallback)
  const strikesSorted = Array.from(strikeMap.entries())
    .map(([strike, entry]) => ({ strike, dist: Math.abs(strike - spotPrice) / spotPrice, entry }))
    .sort((a, b) => a.dist - b.dist);

  let atmIvPct: number | null = null;
  let expectedMovePct: number | null = null;

  for (const candidate of strikesSorted.slice(0, 4)) {
    const ivs: number[] = [];
    if (typeof candidate.entry.call?.ivPct === 'number' && candidate.entry.call.ivPct > 1 && candidate.entry.call.ivPct < 500) {
      ivs.push(candidate.entry.call.ivPct);
    }
    if (typeof candidate.entry.put?.ivPct === 'number' && candidate.entry.put.ivPct > 1 && candidate.entry.put.ivPct < 500) {
      ivs.push(candidate.entry.put.ivPct);
    }
    if (atmIvPct === null && ivs.length > 0) {
      atmIvPct = Number((ivs.reduce((a, b) => a + b, 0) / ivs.length).toFixed(1));
    }

    const cMid = candidate.entry.call?.midUsd;
    const pMid = candidate.entry.put?.midUsd;
    if (expectedMovePct === null && typeof cMid === 'number' && cMid > 0 && typeof pMid === 'number' && pMid > 0) {
      const em = ((cMid + pMid) / spotPrice) * 100;
      if (em > 0.1 && em < 85) {
        expectedMovePct = Number(em.toFixed(1));
      }
    }
    if (atmIvPct !== null && expectedMovePct !== null) break;
  }

  if (expectedMovePct === null && atmIvPct !== null && target.dte > 0) {
    const emIv = atmIvPct * Math.sqrt(target.dte / 365);
    if (emIv > 0.1 && emIv < 85) expectedMovePct = Number(emIv.toFixed(1));
  }

  // Bail out if we didn't get any useful metric at all
  if (totalOi <= 0 && atmIvPct === null && expectedMovePct === null && putCallVolRatio === null) {
    return null;
  }

  const expectedMoveLow =
    expectedMovePct !== null ? roundPrice(spotPrice * (1 - expectedMovePct / 100), spotPrice) : null;
  const expectedMoveHigh =
    expectedMovePct !== null ? roundPrice(spotPrice * (1 + expectedMovePct / 100), spotPrice) : null;

  const summaryParts: string[] = [
    `${source} · istek ${target.expiry} (${target.dte}d)`,
  ];
  if (atmIvPct !== null) summaryParts.push(`ATM IV ${atmIvPct}%`);
  if (expectedMovePct !== null) summaryParts.push(`Očekivani pomak ±${expectedMovePct}%`);
  if (putCallOiRatio !== null) summaryParts.push(`Put/Call (OI) ${putCallOiRatio}`);
  else if (putCallVolRatio !== null) summaryParts.push(`Put/Call (Vol) ${putCallVolRatio}`);
  if (callWall !== null) summaryParts.push(`Call zid ${formatPriceBrief(callWall, spotPrice)}`);
  if (putWall !== null) summaryParts.push(`Put zid ${formatPriceBrief(putWall, spotPrice)}`);
  if (maxPain !== null) summaryParts.push(`Max Pain ${formatPriceBrief(maxPain, spotPrice)}`);

  return {
    symbol: symbol.toUpperCase(),
    source,
    nearest_expiry: target.expiry,
    days_to_expiry: target.dte,
    atm_iv_pct: atmIvPct,
    expected_move_pct: expectedMovePct,
    expected_move_low: expectedMoveLow,
    expected_move_high: expectedMoveHigh,
    put_call_oi_ratio: putCallOiRatio,
    put_call_vol_ratio: putCallVolRatio,
    total_call_oi: Number(totalCallOi.toFixed(2)),
    total_put_oi: Number(totalPutOi.toFixed(2)),
    total_oi: Number(totalOi.toFixed(2)),
    call_wall: callWall !== null ? roundPrice(callWall, spotPrice) : null,
    put_wall: putWall !== null ? roundPrice(putWall, spotPrice) : null,
    max_pain: maxPain,
    contracts_count: targetContracts.length,
    spot_ref: roundPrice(spotPrice, spotPrice),
    summary: summaryParts.join(' | '),
    hedging_note: HEDGING_NOTE,
    as_of_iso: new Date(nowMs).toISOString(),
  };
}

export interface DeribitBookSummaryRow {
  instrument_name?: string;
  open_interest?: number;
  volume?: number;
  mark_iv?: number;
  mark_price?: number;
  bid_price?: number | null;
  ask_price?: number | null;
  underlying_price?: number;
}

export function parseDeribitOptionsSummary(params: {
  rows: DeribitBookSummaryRow[];
  baseTicker: string;
  isUsdcQuoted: boolean;
  spotPrice: number;
  nowMs?: number;
}): OptionsContextInfo | null {
  const { rows, baseTicker, isUsdcQuoted, spotPrice, nowMs = Date.now() } = params;
  if (!Array.isArray(rows) || rows.length === 0 || !(spotPrice > 0)) return null;
  const upper = baseTicker.toUpperCase();
  const expectedPrefix = isUsdcQuoted ? `${upper}_USDC` : upper;

  const contracts: NormalizedOptionContract[] = [];
  for (const r of rows) {
    const name = String(r?.instrument_name || '').trim();
    const m = /^([A-Z0-9]+(?:_[A-Z0-9]+)?)-(\d{1,2}[A-Z]{3}\d{2})-(\d+(?:\.\d+)?)-([CP])$/i.exec(name);
    if (!m) continue;
    if (m[1].toUpperCase() !== expectedPrefix) continue;
    const expiry = parseDeribitDate(m[2]);
    const strike = Number(m[3]);
    const type = m[4].toUpperCase() === 'C' ? 'C' : 'P';
    if (!expiry || !Number.isFinite(strike) || strike <= 0) continue;

    const uPrice = typeof r.underlying_price === 'number' && r.underlying_price > 0 ? r.underlying_price : spotPrice;
    const rawMark = typeof r.mark_price === 'number' && r.mark_price > 0 ? r.mark_price : null;
    const midUsd = rawMark !== null ? (isUsdcQuoted ? rawMark : rawMark * uPrice) : null;
    const ivPct = typeof r.mark_iv === 'number' && r.mark_iv > 0 ? r.mark_iv : null;

    contracts.push({
      expiry,
      daysToExpiry: daysUntilExpiry(expiry, nowMs),
      strike,
      type,
      oi: typeof r.open_interest === 'number' && r.open_interest > 0 ? r.open_interest : 0,
      volume: typeof r.volume === 'number' && r.volume > 0 ? r.volume : 0,
      ivPct,
      midUsd,
    });
  }

  return buildOptionsSummary({
    symbol: upper,
    source: 'Deribit',
    contracts,
    spotPrice,
    nowMs,
  });
}

export interface BinanceEapiTickerRow {
  symbol?: string;
  volume?: string | number;
  bidPrice?: string | number;
  askPrice?: string | number;
  lastPrice?: string | number;
  strikePrice?: string | number;
}

export interface BinanceEapiMarkRow {
  symbol?: string;
  markPrice?: string | number;
  markIV?: string | number;
}

export interface BinanceEapiOiRow {
  symbol?: string;
  sumOpenInterest?: string | number;
  sumOpenInterestUsd?: string | number;
}

export function parseBinanceEapiOptions(params: {
  tickers: BinanceEapiTickerRow[];
  marks: BinanceEapiMarkRow[];
  openInterestRows?: BinanceEapiOiRow[];
  baseTicker: string;
  spotPrice: number;
  nowMs?: number;
}): OptionsContextInfo | null {
  const { tickers, marks, openInterestRows = [], baseTicker, spotPrice, nowMs = Date.now() } = params;
  if (!Array.isArray(tickers) || !Array.isArray(marks) || !(spotPrice > 0)) return null;
  const upper = baseTicker.toUpperCase();

  const markMap = new Map<string, BinanceEapiMarkRow>();
  for (const m of marks) {
    if (m?.symbol) markMap.set(String(m.symbol).toUpperCase(), m);
  }
  const oiMap = new Map<string, number>();
  for (const o of openInterestRows) {
    if (!o?.symbol) continue;
    const oi = parseCleanNumber(o.sumOpenInterest);
    if (oi !== null && oi > 0) oiMap.set(String(o.symbol).toUpperCase(), oi);
  }

  const contracts: NormalizedOptionContract[] = [];
  for (const t of tickers) {
    const sym = String(t?.symbol || '').trim().toUpperCase();
    const m = /^([A-Z0-9]+)-(\d{6})-(\d+(?:\.\d+)?)-([CP])$/.exec(sym);
    if (!m || m[1] !== upper) continue;
    const expiry = parseBinanceYYMMDD(m[2]);
    const strike = Number(m[3]);
    const type = m[4] === 'C' ? 'C' : 'P';
    if (!expiry || !Number.isFinite(strike) || strike <= 0) continue;

    const mark = markMap.get(sym);
    const markIvRaw = parseCleanNumber(mark?.markIV);
    const ivPct = markIvRaw !== null && markIvRaw > 0 ? (markIvRaw < 5 ? markIvRaw * 100 : markIvRaw) : null;
    const markPx = parseCleanNumber(mark?.markPrice);
    const bid = parseCleanNumber(t.bidPrice);
    const ask = parseCleanNumber(t.askPrice);
    const midUsd =
      markPx !== null && markPx > 0
        ? markPx
        : bid !== null && ask !== null && bid > 0 && ask > 0
          ? (bid + ask) / 2
          : null;

    contracts.push({
      expiry,
      daysToExpiry: daysUntilExpiry(expiry, nowMs),
      strike,
      type,
      oi: oiMap.get(sym) ?? 0,
      volume: parseCleanNumber(t.volume) ?? 0,
      ivPct,
      midUsd,
    });
  }

  return buildOptionsSummary({
    symbol: upper,
    source: 'Binance Options',
    contracts,
    spotPrice,
    nowMs,
  });
}

export interface NasdaqOptionRow {
  expiryDate?: string;
  expirygroup?: string;
  strike?: string;
  c_Openinterest?: string;
  p_Openinterest?: string;
  c_Volume?: string;
  p_Volume?: string;
  c_Bid?: string;
  c_Ask?: string;
  p_Bid?: string;
  p_Ask?: string;
  c_Last?: string;
  p_Last?: string;
  drillDownURL?: string | null;
}

function calcOptionMid(bidRaw?: string, askRaw?: string, lastRaw?: string): number | null {
  const bid = parseCleanNumber(bidRaw);
  const ask = parseCleanNumber(askRaw);
  if (bid !== null && ask !== null && bid > 0 && ask >= bid) {
    return (bid + ask) / 2;
  }
  const last = parseCleanNumber(lastRaw);
  return last !== null && last > 0 ? last : null;
}

function parseNasdaqDrillDownExpiry(url?: string | null): string | null {
  if (!url) return null;
  const m = /--(\d{6})[cp]/i.exec(url);
  if (!m) return null;
  return parseBinanceYYMMDD(m[1]);
}

export function parseNasdaqOptionsChain(params: {
  rows: NasdaqOptionRow[];
  ticker: string;
  spotPrice: number;
  nowMs?: number;
}): OptionsContextInfo | null {
  const { rows, ticker, spotPrice, nowMs = Date.now() } = params;
  if (!Array.isArray(rows) || rows.length === 0 || !(spotPrice > 0)) return null;

  const contracts: NormalizedOptionContract[] = [];
  let currentExpiry: string | null = null;

  for (const r of rows) {
    if (r?.expirygroup && !r?.strike) {
      const groupExp = parseNasdaqExpiry(r.expirygroup);
      if (groupExp) currentExpiry = groupExp;
      continue;
    }
    const strike = parseCleanNumber(r?.strike);
    if (strike === null || strike <= 0) continue;

    // Nasdaq row expiryDate often omits the year ("Dec 23"); prefer header expirygroup or drillDownURL YYMMDD
    const fullDateExp =
      r?.expiryDate && /\b20\d{2}\b/.test(r.expiryDate) ? parseNasdaqExpiry(r.expiryDate) : null;
    const expiry = fullDateExp || parseNasdaqDrillDownExpiry(r.drillDownURL) || currentExpiry;
    if (!expiry) continue;
    const dte = daysUntilExpiry(expiry, nowMs);

    const cOi = parseCleanNumber(r.c_Openinterest) ?? 0;
    const pOi = parseCleanNumber(r.p_Openinterest) ?? 0;
    const cVol = parseCleanNumber(r.c_Volume) ?? 0;
    const pVol = parseCleanNumber(r.p_Volume) ?? 0;
    const cMid = calcOptionMid(r.c_Bid, r.c_Ask, r.c_Last);
    const pMid = calcOptionMid(r.p_Bid, r.p_Ask, r.p_Last);

    if (cOi > 0 || cVol > 0 || cMid !== null) {
      contracts.push({
        expiry,
        daysToExpiry: dte,
        strike,
        type: 'C',
        oi: cOi,
        volume: cVol,
        ivPct: null,
        midUsd: cMid,
      });
    }
    if (pOi > 0 || pVol > 0 || pMid !== null) {
      contracts.push({
        expiry,
        daysToExpiry: dte,
        strike,
        type: 'P',
        oi: pOi,
        volume: pVol,
        ivPct: null,
        midUsd: pMid,
      });
    }
  }

  return buildOptionsSummary({
    symbol: ticker.toUpperCase(),
    source: 'Nasdaq',
    contracts,
    spotPrice,
    nowMs,
  });
}

async function fetchDeribitRaw(currency: 'BTC' | 'ETH' | 'USDC', force: boolean): Promise<DeribitBookSummaryRow[]> {
  const key = `options_deribit_raw_${currency}`;
  if (!force) {
    const cached = marketCache.get<DeribitBookSummaryRow[]>(key);
    if (cached) return cached;
  }
  const url = `https://www.deribit.com/api/v2/public/get_book_summary_by_currency?currency=${currency}&kind=option`;
  const data = await fetchJsonWithTimeout<{ result?: DeribitBookSummaryRow[] }>(url);
  const rows = Array.isArray(data?.result) ? data.result : [];
  if (rows.length > 0) marketCache.set(key, rows, BULK_RAW_TTL_SEC);
  return rows;
}

async function fetchBinanceEapiBulk(force: boolean): Promise<{
  tickers: BinanceEapiTickerRow[];
  marks: BinanceEapiMarkRow[];
}> {
  const key = 'options_binance_eapi_bulk';
  if (!force) {
    const cached = marketCache.get<{ tickers: BinanceEapiTickerRow[]; marks: BinanceEapiMarkRow[] }>(key);
    if (cached) return cached;
  }
  const [tickers, marks] = await Promise.all([
    fetchJsonWithTimeout<BinanceEapiTickerRow[]>('https://eapi.binance.com/eapi/v1/ticker'),
    fetchJsonWithTimeout<BinanceEapiMarkRow[]>('https://eapi.binance.com/eapi/v1/mark'),
  ]);
  const bundle = {
    tickers: Array.isArray(tickers) ? tickers : [],
    marks: Array.isArray(marks) ? marks : [],
  };
  if (bundle.tickers.length > 0 && bundle.marks.length > 0) {
    marketCache.set(key, bundle, BULK_RAW_TTL_SEC);
  }
  return bundle;
}

async function fetchBinanceEapiOiForExpiry(baseTicker: string, expiryIso: string): Promise<BinanceEapiOiRow[]> {
  const yymmdd = expiryIso.replace(/-/g, '').slice(2);
  if (!/^\d{6}$/.test(yymmdd)) return [];
  const url = `https://eapi.binance.com/eapi/v1/openInterest?underlyingAsset=${encodeURIComponent(baseTicker.toUpperCase())}&expiration=${yymmdd}`;
  const data = await fetchJsonWithTimeout<BinanceEapiOiRow[]>(url);
  return Array.isArray(data) ? data : [];
}

function normalizeCryptoBase(ticker: string): string {
  const clean = (ticker || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (clean.endsWith('USDT') && clean.length > 4) return clean.slice(0, -4);
  if (clean.endsWith('USDC') && clean.length > 4) return clean.slice(0, -4);
  if (clean.endsWith('USD') && clean.length > 3) return clean.slice(0, -3);
  return clean;
}

async function fetchCryptoOptions(baseTicker: string, spotPrice: number, force: boolean): Promise<OptionsContextInfo | null> {
  if (DERIBIT_DIRECT_CURRENCIES.has(baseTicker)) {
    const rows = await fetchDeribitRaw(baseTicker as 'BTC' | 'ETH', force);
    const parsed = parseDeribitOptionsSummary({
      rows,
      baseTicker,
      isUsdcQuoted: false,
      spotPrice,
    });
    if (parsed) return parsed;
  } else if (DERIBIT_USDC_BASES.has(baseTicker)) {
    const rows = await fetchDeribitRaw('USDC', force);
    const parsed = parseDeribitOptionsSummary({
      rows,
      baseTicker,
      isUsdcQuoted: true,
      spotPrice,
    });
    if (parsed) return parsed;
  }

  if (BINANCE_EAPI_BASES.has(baseTicker)) {
    const bulk = await fetchBinanceEapiBulk(force);
    const initial = parseBinanceEapiOptions({
      tickers: bulk.tickers,
      marks: bulk.marks,
      baseTicker,
      spotPrice,
    });
    if (initial?.nearest_expiry) {
      const oiRows = await fetchBinanceEapiOiForExpiry(baseTicker, initial.nearest_expiry);
      if (oiRows.length > 0) {
        const enriched = parseBinanceEapiOptions({
          tickers: bulk.tickers,
          marks: bulk.marks,
          openInterestRows: oiRows,
          baseTicker,
          spotPrice,
        });
        if (enriched) return enriched;
      }
      return initial;
    }
  }

  return null;
}

async function fetchNasdaqOptions(
  ticker: string,
  isEtf: boolean,
  spotPrice: number
): Promise<OptionsContextInfo | null> {
  const sym = ticker.trim().toUpperCase().replace(/[^A-Z0-9.-]/g, '');
  if (!sym) return null;
  const assetClass = isEtf ? 'etf' : 'stocks';
  const url = `https://api.nasdaq.com/api/quote/${encodeURIComponent(sym)}/option-chain?assetclass=${assetClass}&limit=600`;
  const data = await fetchJsonWithTimeout<{ data?: { table?: { rows?: NasdaqOptionRow[] } | null } | null }>(url, {
    'User-Agent':
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
    Origin: 'https://www.nasdaq.com',
    Referer: 'https://www.nasdaq.com/',
  });
  const rows = data?.data?.table?.rows;
  if (!Array.isArray(rows) || rows.length === 0) return null;
  return parseNasdaqOptionsChain({ rows, ticker: sym, spotPrice });
}

export async function getOptionsContext(params: {
  assetType: string;
  ticker: string;
  assetName?: string;
  assetId?: string;
  spotPrice: number;
  force?: boolean;
}): Promise<OptionsContextInfo | null> {
  const { assetType, ticker, assetName, assetId, spotPrice, force = false } = params;
  const normType = (assetType || '').toLowerCase();
  if (!(spotPrice > 0) || !ticker) return null;
  if (isStablecoinAsset(assetId, ticker, assetName, normType)) return null;
  if (isTokenizedRwaAsset(assetId, ticker, assetName, normType)) return null;

  const isCrypto = normType === 'crypto';
  const isStock = normType === 'stock';
  if (!isCrypto && !isStock) return null;

  const baseSym = isCrypto ? normalizeCryptoBase(ticker) : ticker.trim().toUpperCase();
  if (isCrypto && !DERIBIT_DIRECT_CURRENCIES.has(baseSym) && !DERIBIT_USDC_BASES.has(baseSym) && !BINANCE_EAPI_BASES.has(baseSym)) {
    return null;
  }

  const cacheKey = `options_ctx_v1_${normType}_${baseSym}`;
  if (!force) {
    const cached = marketCache.get<OptionsContextInfo | null>(cacheKey);
    if (cached !== null) return cached;
    const negCached = marketCache.get<string>(`${cacheKey}_empty`);
    if (negCached === '1') return null;
  }

  try {
    const result = isCrypto
      ? await fetchCryptoOptions(baseSym, spotPrice, force)
      : await fetchNasdaqOptions(baseSym, isEtfAsset(baseSym, assetName, normType), spotPrice);

    if (result) {
      marketCache.set(cacheKey, result, OPTIONS_RESULT_TTL_SEC);
      return result;
    }
    marketCache.set(`${cacheKey}_empty`, '1', 300);
    return null;
  } catch {
    return null;
  }
}
