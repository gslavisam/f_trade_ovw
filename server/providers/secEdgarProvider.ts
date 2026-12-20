import { marketCache } from '../cacheManager.ts';
import {
  formatCompactUsd,
  type SecCompanyProfile,
  type SecEdgarFundamentals,
  type SecFilingItem,
  type SecQuarterMetrics,
} from '../types.ts';

const SEC_USER_AGENT = 'MarketPulseAI/1.0 (analytics@marketpulse.local)';

interface SecTickerEntry {
  cik_str?: number | string;
  ticker?: string;
  title?: string;
}

interface SecFactUnit {
  start?: string;
  end?: string;
  val?: number;
  form?: string;
  filed?: string;
  frame?: string;
  fp?: string;
}

interface SecCompanyFacts {
  entityName?: string;
  facts?: {
    'us-gaap'?: Record<
      string,
      {
        units?: Record<string, SecFactUnit[]>;
      }
    >;
    dei?: Record<
      string,
      {
        units?: Record<string, SecFactUnit[]>;
      }
    >;
  };
}

interface SecAddress {
  city?: string;
  stateOrCountry?: string;
  stateOrCountryDescription?: string;
}

interface SecSubmissions {
  name?: string;
  sic?: string;
  sicDescription?: string;
  category?: string;
  exchanges?: string[];
  website?: string;
  investorWebsite?: string;
  fiscalYearEnd?: string;
  addresses?: {
    business?: SecAddress;
    mailing?: SecAddress;
  };
  formerNames?: Array<{ name?: string; from?: string; to?: string }>;
  filings?: {
    recent?: {
      accessionNumber?: string[];
      filingDate?: string[];
      form?: string[];
      primaryDocument?: string[];
      primaryDocDescription?: string[];
    };
  };
}

function sanitizeHttpUrl(raw?: string): string | undefined {
  const s = String(raw || '').trim();
  if (!s) return undefined;
  const candidate = /^https?:\/\//i.test(s) ? s : `https://${s}`;
  try {
    const u = new URL(candidate);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return undefined;
    if (!u.hostname || !u.hostname.includes('.')) return undefined;
    return u.toString();
  } catch {
    return undefined;
  }
}

const FY_MONTHS_SR: Record<string, string> = {
  '01': 'jan',
  '02': 'feb',
  '03': 'mar',
  '04': 'apr',
  '05': 'maj',
  '06': 'jun',
  '07': 'jul',
  '08': 'avg',
  '09': 'sep',
  '10': 'okt',
  '11': 'nov',
  '12': 'dec',
};

function formatFiscalYearEnd(raw?: string): string | undefined {
  const s = String(raw || '').trim();
  if (!/^\d{4}$/.test(s)) return undefined;
  const mm = s.slice(0, 2);
  const dd = Number.parseInt(s.slice(2, 4), 10);
  const mLabel = FY_MONTHS_SR[mm];
  if (!mLabel || !Number.isFinite(dd) || dd < 1 || dd > 31) return undefined;
  return `${dd}. ${mLabel}`;
}

export function buildCompanyProfileFromSubmissions(subs?: SecSubmissions | null): SecCompanyProfile | null {
  if (!subs) return null;
  const sic = String(subs.sic || '').trim() || undefined;
  const sicDesc = String(subs.sicDescription || '').trim() || undefined;
  const category = String(subs.category || '').trim() || undefined;
  const exchanges = Array.isArray(subs.exchanges)
    ? Array.from(new Set(subs.exchanges.map((e) => String(e || '').trim()).filter(Boolean)))
    : [];
  const addr = subs.addresses?.business || subs.addresses?.mailing;
  const city = String(addr?.city || '').trim();
  const region = String(addr?.stateOrCountryDescription || addr?.stateOrCountry || '').trim();
  const headquarters = [city, region].filter(Boolean).join(', ') || undefined;
  const fiscalYearEnd = formatFiscalYearEnd(subs.fiscalYearEnd);
  const website = sanitizeHttpUrl(subs.website);
  const investorWebsite = sanitizeHttpUrl(subs.investorWebsite);
  const formerName = Array.isArray(subs.formerNames) && subs.formerNames[0]?.name
    ? String(subs.formerNames[0].name).trim() || undefined
    : undefined;

  if (
    !sic &&
    !sicDesc &&
    exchanges.length === 0 &&
    !category &&
    !headquarters &&
    !fiscalYearEnd &&
    !website &&
    !investorWebsite
  ) {
    return null;
  }

  return {
    sic,
    sic_description: sicDesc,
    exchanges: exchanges.length > 0 ? exchanges : undefined,
    category,
    headquarters,
    fiscal_year_end: fiscalYearEnd,
    website,
    investor_website: investorWebsite && investorWebsite !== website ? investorWebsite : undefined,
    former_name: formerName,
  };
}

async function fetchSecJson<T>(url: string, timeoutMs = 6000): Promise<T | null> {
  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': SEC_USER_AGENT,
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

async function getTickerCikMap(): Promise<Record<string, { cik: string; title: string }>> {
  const cacheKey = 'sec_ticker_cik_map_v1';
  const cached = marketCache.get<Record<string, { cik: string; title: string }>>(cacheKey);
  if (cached) return cached;

  const raw = await fetchSecJson<Record<string, SecTickerEntry>>(
    'https://www.sec.gov/files/company_tickers.json',
    8000
  );
  if (!raw || typeof raw !== 'object') return {};

  const map: Record<string, { cik: string; title: string }> = {};
  for (const entry of Object.values(raw)) {
    const t = String(entry.ticker || '').trim().toUpperCase();
    const cikNum = String(entry.cik_str || '').trim();
    if (!t || !cikNum) continue;
    map[t] = {
      cik: cikNum.padStart(10, '0'),
      title: String(entry.title || t),
    };
  }
  if (Object.keys(map).length > 100) {
    marketCache.set(cacheKey, map, 86400);
  }
  return map;
}

function periodDays(u: SecFactUnit): number | null {
  if (!u.start || !u.end) return null;
  const s = Date.parse(u.start);
  const e = Date.parse(u.end);
  if (!Number.isFinite(s) || !Number.isFinite(e)) return null;
  return (e - s) / 86400000;
}

function pickLatestFact(
  gaap: Record<string, { units?: Record<string, SecFactUnit[]> }> | undefined,
  concepts: string[],
  unitKey = 'USD',
  preferAnnualOrRecent: 'annual' | 'quarter' | 'recent' | 'instant' = 'recent'
): { val: number; end: string; form: string; filed: string } | null {
  if (!gaap) return null;

  const candidates: Array<{
    val: number;
    end: string;
    form: string;
    filed: string;
    conceptIdx: number;
    days: number | null;
    fp: string;
  }> = [];

  concepts.forEach((concept, conceptIdx) => {
    const units = gaap[concept]?.units?.[unitKey];
    if (!Array.isArray(units) || units.length === 0) return;

    for (const u of units) {
      if (
        typeof u.val !== 'number' ||
        !Number.isFinite(u.val) ||
        !u.end ||
        !u.filed ||
        !['10-K', '10-Q', '20-F', '40-F'].includes(u.form || '')
      ) {
        continue;
      }

      const days = periodDays(u);
      if (preferAnnualOrRecent === 'annual') {
        const isAnnualForm = u.form === '10-K' || u.form === '20-F' || u.form === '40-F' || u.fp === 'FY';
        if (!isAnnualForm) continue;
        // Require full-year duration (~320-395 days) when start date is present
        if (days !== null && (days < 320 || days > 395)) continue;
      } else if (preferAnnualOrRecent === 'quarter') {
        if (days === null || days < 70 || days > 110) continue;
      }

      candidates.push({
        val: u.val,
        end: String(u.end),
        form: String(u.form),
        filed: String(u.filed),
        conceptIdx,
        days,
        fp: String(u.fp || ''),
      });
    }
  });

  if (candidates.length === 0) return null;

  candidates.sort((a, b) => {
    const endCmp = b.end.localeCompare(a.end);
    if (endCmp !== 0) return endCmp;
    const filedCmp = b.filed.localeCompare(a.filed);
    if (filedCmp !== 0) return filedCmp;
    return a.conceptIdx - b.conceptIdx;
  });

  const top = candidates[0];
  return {
    val: top.val,
    end: top.end,
    form: top.form,
    filed: top.filed,
  };
}

function pickFactForEnd(
  gaap: Record<string, { units?: Record<string, SecFactUnit[]> }> | undefined,
  concepts: string[],
  targetEnd: string | undefined,
  unitKey = 'USD'
): { val: number; end: string; form: string; filed: string } | null {
  if (!gaap) return null;
  if (!targetEnd) return pickLatestFact(gaap, concepts, unitKey, 'instant');
  const candidates: Array<{
    val: number;
    end: string;
    form: string;
    filed: string;
    conceptIdx: number;
  }> = [];
  concepts.forEach((concept, conceptIdx) => {
    const units = gaap[concept]?.units?.[unitKey];
    if (!Array.isArray(units)) return;
    for (const u of units) {
      if (
        typeof u.val !== 'number' ||
        !Number.isFinite(u.val) ||
        u.end !== targetEnd ||
        !u.filed ||
        !['10-K', '10-Q', '20-F', '40-F'].includes(u.form || '')
      ) {
        continue;
      }
      candidates.push({
        val: u.val,
        end: String(u.end),
        form: String(u.form),
        filed: String(u.filed),
        conceptIdx,
      });
    }
  });
  if (candidates.length === 0) return null;
  candidates.sort((a, b) => b.filed.localeCompare(a.filed) || a.conceptIdx - b.conceptIdx);
  const top = candidates[0];
  return { val: top.val, end: top.end, form: top.form, filed: top.filed };
}

function computeTtmFromQuarters(
  gaap: Record<string, { units?: Record<string, SecFactUnit[]> }> | undefined,
  concepts: string[],
  unitKey = 'USD'
): { val: number; latestEnd: string; earliestEnd: string; filed: string } | null {
  if (!gaap) return null;
  const byQuarterEnd = new Map<string, { val: number; end: string; filed: string; conceptIdx: number }>();

  concepts.forEach((concept, conceptIdx) => {
    const units = gaap[concept]?.units?.[unitKey];
    if (!Array.isArray(units)) return;
    for (const u of units) {
      if (
        typeof u.val !== 'number' ||
        !Number.isFinite(u.val) ||
        !u.end ||
        !u.filed ||
        !['10-K', '10-Q'].includes(u.form || '')
      ) {
        continue;
      }
      const days = periodDays(u);
      if (days === null || days < 70 || days > 110) continue;
      const existing = byQuarterEnd.get(u.end);
      if (
        !existing ||
        String(u.filed) > existing.filed ||
        (String(u.filed) === existing.filed && conceptIdx < existing.conceptIdx)
      ) {
        byQuarterEnd.set(u.end, {
          val: u.val,
          end: String(u.end),
          filed: String(u.filed),
          conceptIdx,
        });
      }
    }
  });

  const quarters = Array.from(byQuarterEnd.values()).sort((a, b) => b.end.localeCompare(a.end));
  if (quarters.length < 4) return null;
  const last4 = quarters.slice(0, 4);
  const newestMs = Date.parse(last4[0].end);
  const oldestMs = Date.parse(last4[3].end);
  if (!Number.isFinite(newestMs) || !Number.isFinite(oldestMs)) return null;
  // 4 consecutive quarters span ~245 to ~315 days between Q1 end and Q4 end
  const spanDays = (newestMs - oldestMs) / 86400000;
  if (spanDays < 240 || spanDays > 320) return null;

  return {
    val: last4.reduce((s, q) => s + q.val, 0),
    latestEnd: last4[0].end,
    earliestEnd: last4[3].end,
    filed: last4[0].filed,
  };
}

export const SecEdgarProvider = {
  async getFundamentals(
    ticker: string,
    currentPrice = 0,
    force = false
  ): Promise<SecEdgarFundamentals | null> {
    const cleanTicker = (ticker || '').trim().toUpperCase().replace(/[^A-Z0-9.-]/g, '');
    if (!cleanTicker || cleanTicker.startsWith('^') || cleanTicker.includes('=')) {
      return null;
    }

    const cacheKey = `sec_fund_v2_${cleanTicker}`;
    const cached = force ? null : marketCache.get<SecEdgarFundamentals>(cacheKey);
    if (cached) {
      return SecEdgarProvider._enrichWithPrice(cached, currentPrice);
    }

    const cikMap = await getTickerCikMap();
    const mapped = cikMap[cleanTicker] || cikMap[cleanTicker.replace('.', '-')];
    if (!mapped) {
      return null;
    }

    const [facts, subs] = await Promise.all([
      fetchSecJson<SecCompanyFacts>(`https://data.sec.gov/api/xbrl/companyfacts/CIK${mapped.cik}.json`, 7000),
      fetchSecJson<SecSubmissions>(`https://data.sec.gov/submissions/CIK${mapped.cik}.json`, 6000),
    ]);

    if (!facts && !subs) return null;

    const gaap = facts?.facts?.['us-gaap'];
    const dei = facts?.facts?.dei;

    const revConcepts = [
      'RevenueFromContractWithCustomerExcludingAssessedTax',
      'RevenueFromContractWithCustomerIncludingAssessedTax',
      'Revenues',
      'SalesRevenueNet',
    ];
    const capexConcepts = [
      'PaymentsToAcquirePropertyPlantAndEquipment',
      'PaymentsToAcquireProductiveAssets',
      'PaymentsToAcquirePropertyAndEquipment',
    ];

    const revAnnual = pickLatestFact(gaap, revConcepts, 'USD', 'annual');
    const revQuarter = pickLatestFact(gaap, revConcepts, 'USD', 'quarter');
    const revTtm = computeTtmFromQuarters(gaap, revConcepts, 'USD');

    const ebitAnnual = pickLatestFact(gaap, ['OperatingIncomeLoss'], 'USD', 'annual');
    const ebitQuarter = pickLatestFact(gaap, ['OperatingIncomeLoss'], 'USD', 'quarter');
    const ebitTtm = computeTtmFromQuarters(gaap, ['OperatingIncomeLoss'], 'USD');

    const netIncAnnual = pickLatestFact(gaap, ['NetIncomeLoss'], 'USD', 'annual');
    const netIncQuarter = pickLatestFact(gaap, ['NetIncomeLoss'], 'USD', 'quarter');
    const netIncTtm = computeTtmFromQuarters(gaap, ['NetIncomeLoss'], 'USD');

    const epsAnnual = pickLatestFact(gaap, ['EarningsPerShareDiluted'], 'USD/shares', 'annual');
    const epsQuarter = pickLatestFact(gaap, ['EarningsPerShareDiluted'], 'USD/shares', 'quarter');

    const cash = pickLatestFact(
      gaap,
      ['CashAndCashEquivalentsAtCarryingValue', 'CashCashEquivalentsAndShortTermInvestments'],
      'USD',
      'instant'
    );
    const balanceSheetDate = cash?.end;
    const stiFact = pickFactForEnd(
      gaap,
      ['ShortTermInvestments', 'MarketableSecuritiesCurrent', 'AvailableForSaleSecuritiesDebtSecuritiesCurrent'],
      balanceSheetDate,
      'USD'
    );
    const cashAndStiFact = pickFactForEnd(
      gaap,
      ['CashCashEquivalentsAndShortTermInvestments'],
      balanceSheetDate,
      'USD'
    );
    const debtLong =
      pickFactForEnd(
        gaap,
        ['LongTermDebtNoncurrent', 'LongTermDebtAndCapitalLeaseObligations', 'LongTermDebt'],
        balanceSheetDate,
        'USD'
      ) ??
      pickLatestFact(
        gaap,
        ['LongTermDebtNoncurrent', 'LongTermDebtAndCapitalLeaseObligations', 'LongTermDebt'],
        'USD',
        'instant'
      );
    const debtShort = pickFactForEnd(
      gaap,
      ['LongTermDebtCurrent', 'ShortTermBorrowings', 'DebtCurrent'],
      debtLong?.end ?? balanceSheetDate,
      'USD'
    );
    const ocfAnnual = pickLatestFact(
      gaap,
      ['NetCashProvidedByUsedInOperatingActivities'],
      'USD',
      'annual'
    );
    const ocfQuarter = pickLatestFact(
      gaap,
      ['NetCashProvidedByUsedInOperatingActivities'],
      'USD',
      'quarter'
    );
    const ocfTtm = computeTtmFromQuarters(gaap, ['NetCashProvidedByUsedInOperatingActivities'], 'USD');

    const capexAnnual = pickLatestFact(gaap, capexConcepts, 'USD', 'annual');
    const capexQuarter = pickLatestFact(gaap, capexConcepts, 'USD', 'quarter');
    const capexTtm = computeTtmFromQuarters(gaap, capexConcepts, 'USD');

    const shares =
      pickLatestFact(dei, ['EntityCommonStockSharesOutstanding'], 'shares', 'instant') ||
      pickLatestFact(gaap, ['CommonStockSharesOutstanding', 'WeightedAverageNumberOfDilutedSharesOutstanding'], 'shares', 'instant');

    const recentFilings: SecFilingItem[] = [];
    const rec = subs?.filings?.recent;
    if (rec?.form && rec.filingDate && rec.accessionNumber) {
      for (let i = 0; i < rec.form.length && recentFilings.length < 6; i++) {
        const form = rec.form[i];
        if (!form || !['10-K', '10-Q', '8-K', '40-F', '20-F', '6-K'].includes(form)) continue;
        const acc = (rec.accessionNumber[i] || '').replace(/-/g, '');
        const doc = rec.primaryDocument?.[i] || '';
        const cikNum = String(Number.parseInt(mapped.cik, 10));
        recentFilings.push({
          form,
          filing_date: rec.filingDate[i] || '',
          description: rec.primaryDocDescription?.[i] || form,
          url: acc && doc ? `https://www.sec.gov/Archives/edgar/data/${cikNum}/${acc}/${doc}` : undefined,
        });
      }
    }

    const revVal = revAnnual?.val ?? null;
    const ebitVal = ebitAnnual?.val ?? null;
    const samePeriodForMargin =
      revAnnual?.end &&
      ebitAnnual?.end &&
      Math.abs(Date.parse(revAnnual.end) - Date.parse(ebitAnnual.end)) <= 45 * 86400000;
    const opMargin =
      samePeriodForMargin && revVal && ebitVal !== null && revVal > 0
        ? Number(((ebitVal / revVal) * 100).toFixed(1))
        : null;
    const totalDebt =
      debtLong || debtShort ? (debtLong?.val || 0) + (debtShort?.val || 0) : null;
    const cashVal = cash?.val ?? null;
    const stiVal = stiFact?.val ?? null;
    const cashPlusStiVal =
      cashAndStiFact?.val ??
      (cashVal !== null && stiVal !== null ? cashVal + stiVal : null);
    const netDebt =
      totalDebt !== null && cashVal !== null ? totalDebt - cashVal : null;
    const netDebtInclSti =
      totalDebt !== null && cashPlusStiVal !== null ? totalDebt - cashPlusStiVal : null;
    const cashCoveragePct =
      cashVal !== null && totalDebt !== null && totalDebt > 0
        ? Math.round((cashVal / totalDebt) * 100)
        : null;
    const effectiveBsDate = balanceSheetDate || debtLong?.end;
    const balanceSheetScope =
      totalDebt !== null && cashVal !== null && netDebt !== null
        ? `Bilans (${effectiveBsDate || 'N/A'}): Neto dug = Ukupan dug (${formatCompactUsd(totalDebt)}) − Gotovina i ekvivalenti (${formatCompactUsd(cashVal)}) = ${formatCompactUsd(netDebt)} | Pokriće gotovinom = ${cashCoveragePct !== null ? `${cashCoveragePct}%` : 'N/A'}${stiVal !== null && cashPlusStiVal !== null && netDebtInclSti !== null ? ` (isključuje ${formatCompactUsd(stiVal)} kratkoročnih ulaganja; sa njima Cash+STI=${formatCompactUsd(cashPlusStiVal)}, neto dug=${formatCompactUsd(netDebtInclSti)})` : ''}`
        : undefined;
    const ocfVal = ocfAnnual?.val ?? null;
    const capexVal = capexAnnual?.val ?? null;
    const samePeriodForFcf =
      ocfAnnual?.end &&
      capexAnnual?.end &&
      Math.abs(Date.parse(ocfAnnual.end) - Date.parse(capexAnnual.end)) <= 45 * 86400000;
    const fcfVal =
      ocfVal !== null && capexVal !== null && samePeriodForFcf
        ? ocfVal - Math.abs(capexVal)
        : ocfVal;

    // TTM (only when valid 4-quarter sum exists and is at least as recent as annual)
    const ttmRevVal = revTtm && (!revAnnual?.end || revTtm.latestEnd >= revAnnual.end) ? revTtm.val : null;
    const ttmEbitVal = ebitTtm && (!ebitAnnual?.end || ebitTtm.latestEnd >= ebitAnnual.end) ? ebitTtm.val : null;
    const ttmNetVal = netIncTtm && (!netIncAnnual?.end || netIncTtm.latestEnd >= netIncAnnual.end) ? netIncTtm.val : null;
    const ttmOcfVal = ocfTtm && (!ocfAnnual?.end || ocfTtm.latestEnd >= ocfAnnual.end) ? ocfTtm.val : null;
    const ttmCapexVal = capexTtm && (!capexAnnual?.end || capexTtm.latestEnd >= capexAnnual.end) ? capexTtm.val : null;
    const ttmFcfVal =
      ocfTtm && capexTtm && ocfTtm.latestEnd === capexTtm.latestEnd && ttmOcfVal !== null
        ? ocfTtm.val - Math.abs(capexTtm.val)
        : ttmOcfVal;
    const ttmPeriodLabel = revTtm
      ? `TTM (${revTtm.earliestEnd.slice(0, 7)} – ${revTtm.latestEnd.slice(0, 7)})`
      : ocfTtm
        ? `TTM (${ocfTtm.earliestEnd.slice(0, 7)} – ${ocfTtm.latestEnd.slice(0, 7)})`
        : undefined;

    let latestQuarter: SecQuarterMetrics | null = null;
    if (revQuarter && (!revAnnual?.end || revQuarter.end > revAnnual.end)) {
      const qEbit =
        ebitQuarter && Math.abs(Date.parse(ebitQuarter.end) - Date.parse(revQuarter.end)) <= 35 * 86400000
          ? ebitQuarter.val
          : null;
      const qNet =
        netIncQuarter && Math.abs(Date.parse(netIncQuarter.end) - Date.parse(revQuarter.end)) <= 35 * 86400000
          ? netIncQuarter.val
          : null;
      const qEps =
        epsQuarter && Math.abs(Date.parse(epsQuarter.end) - Date.parse(revQuarter.end)) <= 35 * 86400000
          ? epsQuarter.val
          : null;
      const qOcf =
        ocfQuarter && Math.abs(Date.parse(ocfQuarter.end) - Date.parse(revQuarter.end)) <= 35 * 86400000
          ? ocfQuarter.val
          : null;
      const qCapex =
        capexQuarter && Math.abs(Date.parse(capexQuarter.end) - Date.parse(revQuarter.end)) <= 35 * 86400000
          ? capexQuarter.val
          : null;
      const qFcf = qOcf !== null && qCapex !== null ? qOcf - Math.abs(qCapex) : qOcf;
      latestQuarter = {
        form: revQuarter.form,
        fiscal_period_end: revQuarter.end,
        filed_date: revQuarter.filed,
        revenue: revQuarter.val,
        operating_income: qEbit,
        operating_margin_pct:
          qEbit !== null && revQuarter.val > 0 ? Number(((qEbit / revQuarter.val) * 100).toFixed(1)) : null,
        net_income: qNet,
        eps_diluted: qEps,
        free_cash_flow: qFcf,
      };
    }

    const latestMeta = revAnnual || ebitAnnual || cash || recentFilings[0];
    const annualLabel = `${revAnnual?.form || recentFilings.find((f) => ['10-K', '20-F', '40-F'].includes(f.form))?.form || 'FY'} (${revAnnual?.end || cash?.end || 'N/A'})`;
    const valuationBasis: 'TTM' | 'ANNUAL_FILING' =
      ttmRevVal || ttmFcfVal ? 'TTM' : 'ANNUAL_FILING';
    const valuationPeriodLabel =
      valuationBasis === 'TTM' && ttmPeriodLabel ? ttmPeriodLabel : annualLabel;

    const basisNetForAnomaly = ttmNetVal ?? netIncAnnual?.val ?? null;
    const basisEbitForAnomaly = ttmEbitVal ?? ebitVal ?? null;
    let oneTimeGainAnomaly: SecEdgarFundamentals['one_time_gain_anomaly'] = null;
    if (
      basisNetForAnomaly !== null &&
      basisEbitForAnomaly !== null &&
      basisEbitForAnomaly > 0 &&
      basisNetForAnomaly > basisEbitForAnomaly * 1.05
    ) {
      const lbl = ttmNetVal !== null && ttmPeriodLabel ? ttmPeriodLabel : annualLabel;
      oneTimeGainAnomaly = {
        detected: true,
        net_income: basisNetForAnomaly,
        operating_income: basisEbitForAnomaly,
        period_label: lbl,
        note: `Neto dobit (${formatCompactUsd(basisNetForAnomaly)}) prelazi operativnu dobit EBIT (${formatCompactUsd(basisEbitForAnomaly)}) u ${lbl} — ukazuje na značajne jednokratne/neoperativne dobitke (npr. investicije), pa P/E može delovati veštački nizak.`,
      };
    } else if (
      latestQuarter?.net_income &&
      latestQuarter?.operating_income &&
      latestQuarter.operating_income > 0 &&
      latestQuarter.net_income > latestQuarter.operating_income * 1.35
    ) {
      oneTimeGainAnomaly = {
        detected: true,
        net_income: latestQuarter.net_income,
        operating_income: latestQuarter.operating_income,
        period_label: `${latestQuarter.form} ${latestQuarter.fiscal_period_end}`,
        note: `U kvartalu ${latestQuarter.fiscal_period_end} neto dobit (${formatCompactUsd(latestQuarter.net_income)}) znatno premašuje EBIT (${formatCompactUsd(latestQuarter.operating_income)}) — prisutni su jednokratni neoperativni dobici.`,
      };
    }

    const companyProfile = buildCompanyProfileFromSubmissions(subs);

    const base: SecEdgarFundamentals = {
      ticker: cleanTicker,
      cik: mapped.cik,
      entity_name: facts?.entityName || subs?.name || mapped.title,
      company_profile: companyProfile,
      fiscal_period_end: revAnnual?.end || cash?.end,
      latest_form: revAnnual?.form || recentFilings[0]?.form,
      valuation_basis: valuationBasis,
      valuation_period_label: valuationPeriodLabel,
      revenue: revVal,
      operating_income: ebitVal,
      operating_margin_pct: opMargin,
      net_income: netIncAnnual?.val ?? null,
      eps_diluted: epsAnnual?.val ?? null,
      cash_and_equivalents: cashVal,
      short_term_investments: stiVal,
      cash_and_short_term_investments: cashPlusStiVal,
      total_debt: totalDebt,
      net_debt: netDebt,
      net_debt_incl_sti: netDebtInclSti,
      cash_coverage_pct: cashCoveragePct,
      balance_sheet_date: effectiveBsDate,
      balance_sheet_scope: balanceSheetScope,
      operating_cash_flow: ocfVal,
      capex: capexVal,
      free_cash_flow: fcfVal,
      ttm_revenue: ttmRevVal,
      ttm_operating_income: ttmEbitVal,
      ttm_net_income: ttmNetVal,
      ttm_operating_cash_flow: ttmOcfVal,
      ttm_capex: ttmCapexVal,
      ttm_free_cash_flow: ttmFcfVal,
      ttm_period_label: ttmPeriodLabel,
      one_time_gain_anomaly: oneTimeGainAnomaly,
      latest_quarter: latestQuarter,
      shares_outstanding: shares?.val ?? null,
      recent_filings: recentFilings,
      source: 'SEC EDGAR',
      as_of_filing_date:
        (latestMeta && 'filed' in latestMeta ? latestMeta.filed : recentFilings[0]?.filing_date) || undefined,
      note:
        latestQuarter || ttmRevVal
          ? 'Zvanični SEC EDGAR XBRL podaci (kombinacija poslednjeg 10-Q/TTM i godišnjeg izveštaja).'
          : 'Zvanični SEC EDGAR XBRL podaci (poslednji dostupni godišnji izveštaj; bez kvartalnih 10-Q XBRL tagova).',
    };

    marketCache.set(cacheKey, base, 21600);
    return SecEdgarProvider._enrichWithPrice(base, currentPrice);
  },

  _enrichWithPrice(base: SecEdgarFundamentals, currentPrice: number, referenceDateIso?: string): SecEdgarFundamentals {
    const todayIso = referenceDateIso || new Date().toISOString().slice(0, 10);
    const todayMs = Date.parse(`${todayIso}T00:00:00Z`);
    let futureCount = 0;
    const validatedFilings = (base.recent_filings || []).map((f) => {
      const filedMs = f.filing_date ? Date.parse(`${f.filing_date}T00:00:00Z`) : NaN;
      const daysAgo = Number.isFinite(filedMs) && Number.isFinite(todayMs)
        ? Math.round((todayMs - filedMs) / 86400000)
        : undefined;
      const isFuture = Boolean(f.filing_date && f.filing_date > todayIso);
      if (isFuture) futureCount++;
      return {
        ...f,
        days_ago: daysAgo,
        is_future_dated: isFuture,
      };
    });

    const out: SecEdgarFundamentals = {
      ...base,
      recent_filings: validatedFilings,
      filing_date_check: {
        checked_against: todayIso,
        all_filings_past_or_today: futureCount === 0,
        future_dated_count: futureCount,
        note:
          futureCount === 0
            ? `Svi SEC datumi prijava su verifikovani u kodu zaključno sa ${todayIso} (nema budućih datuma).`
            : `Upozorenje koda: ${futureCount} prijava ima datum posle ${todayIso}.`,
      },
    };
    if (currentPrice > 0 && out.shares_outstanding && out.shares_outstanding > 0) {
      const mcap = currentPrice * out.shares_outstanding;
      out.computed_market_cap = Math.round(mcap);

      const basisRev = out.ttm_revenue && out.ttm_revenue > 0 ? out.ttm_revenue : out.revenue;
      const basisEbit =
        out.ttm_operating_income && out.ttm_operating_income > 0
          ? out.ttm_operating_income
          : out.operating_income;
      const basisFcf =
        out.ttm_free_cash_flow && out.ttm_free_cash_flow > 0
          ? out.ttm_free_cash_flow
          : out.free_cash_flow;

      const basisLabel =
        out.ttm_free_cash_flow && out.ttm_free_cash_flow > 0 && out.ttm_period_label
          ? out.ttm_period_label
          : `${out.latest_form || 'FY'} ${out.fiscal_period_end || ''}`.trim();

      if (basisRev && basisRev > 0) {
        out.price_to_sales = Number((mcap / basisRev).toFixed(2));
      }
      if (basisFcf && basisFcf > 0) {
        const yld = Number(((basisFcf / mcap) * 100).toFixed(2));
        out.fcf_yield_pct = yld;
        out.fcf_yield_formula = `${formatCompactUsd(basisFcf)} (${basisLabel}) ÷ ${formatCompactUsd(mcap)} MCap = ${yld}%`;
      }
      if (basisEbit && basisEbit > 0) {
        const ev = mcap + (out.net_debt ?? 0);
        out.ev_to_ebit = Number((ev / basisEbit).toFixed(2));
      }
    }
    return out;
  },
};
