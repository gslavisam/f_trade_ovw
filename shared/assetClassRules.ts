export type AssetClassKey =
  | 'CRYPTO'
  | 'STABLECOIN'
  | 'TOKENIZED_RWA'
  | 'EQUITY'
  | 'ETF'
  | 'INDEX'
  | 'COMMODITY_FUTURES';

export interface EtfProfileInfo {
  ticker: string;
  fund_category: 'INDEKSNI_ETF' | 'SEKTORSKI_ETF' | 'OBVEZNICKI_ETF' | 'ROBNI_TRUST' | 'TEMATSKI_ETF';
  fund_category_label: string;
  benchmark: string;
  exposure_focus: string;
  duration_or_commodity_note?: string;
}

export interface FuturesContractMetadata {
  ticker: string;
  underlying: string;
  exchange: string;
  series_type: 'CONTINUOUS_FRONT';
  series_label: string;
  contract_size: number;
  contract_unit: string;
  tick_size: number;
  tick_value_usd: number;
  quote_divisor?: number;
  roll_methodology: string;
  expiration_note: string;
}

export interface FuturesRiskEvaluation {
  one_contract_notional_usd: number;
  stop_distance_usd_per_unit: number;
  risk_per_contract_usd: number;
  allowed_risk_usd: number;
  executable_contracts: number;
  exceeds_risk_budget: boolean;
  warning_note: string | null;
}

export interface AssetClassProfile {
  key: AssetClassKey;
  badgeLabel: string;
  supportsSwingSignals: boolean;
  isDirectlyTradable: boolean;
  sizingMode: 'SPOT_CAP' | 'CONTRACT_MULTIPLIER' | 'PROXY_ONLY' | 'NONE';
  swingHorizonLabel: string;
  forecastCalendarLabel: 'kalendarski dani' | 'trgovački dani';
  etfProfile: EtfProfileInfo | null;
  futuresContract: FuturesContractMetadata | null;
  indexProxyHint: string | null;
}

const TOKENIZED_RWA_TICKERS = new Set([
  'FIGR_HELOC',
  'FIGRHELOC',
  'HELOC',
  'USDY',
  'OUSG',
  'BUIDL',
  'BENJI',
  'USTB',
  'TBILL',
  'STBT',
  'USDM',
]);

const TOKENIZED_RWA_IDS = new Set([
  'figure-heloc',
  'ondo-us-dollar-yield',
  'ondo-short-term-us-government-treasuries',
  'blackrock-usd-institutional-digital-liquidity-fund',
  'franklin-onchain-us-government-money-fund',
  'openeden-tbill',
  'matrixdock-short-term-treasury-bill-token',
]);

export function isTokenizedRwaAsset(
  id?: string,
  ticker?: string,
  name?: string,
  assetType?: string
): boolean {
  if (assetType && assetType.toLowerCase() !== 'crypto') return false;
  const rawUpper = (ticker || '').trim().toUpperCase();
  const cleanUpper = rawUpper.replace(/[^A-Z0-9_]/g, '');
  const idLower = (id || '').trim().toLowerCase();
  const nameLower = (name || '').trim().toLowerCase();

  if (TOKENIZED_RWA_TICKERS.has(rawUpper) || TOKENIZED_RWA_TICKERS.has(cleanUpper)) {
    return true;
  }
  if (TOKENIZED_RWA_IDS.has(idLower)) {
    return true;
  }
  if (
    nameLower.includes('heloc') ||
    nameLower.includes('figure heloc') ||
    nameLower.includes('tokenized credit') ||
    nameLower.includes('treasury bill token') ||
    nameLower.includes('us government money')
  ) {
    return true;
  }
  return false;
}

const ETF_PROFILE_CATALOG: Record<string, EtfProfileInfo> = {
  SPY: {
    ticker: 'SPY',
    fund_category: 'INDEKSNI_ETF',
    fund_category_label: 'Indeksni ETF (Large-Cap US)',
    benchmark: 'S&P 500 Index',
    exposure_focus: '500 vodećih američkih kompanija; visoka likvidnost opcija i uski spreadovi.',
  },
  VOO: {
    ticker: 'VOO',
    fund_category: 'INDEKSNI_ETF',
    fund_category_label: 'Indeksni ETF (Large-Cap US)',
    benchmark: 'S&P 500 Index',
    exposure_focus: 'Dugoročno praćenje S&P 500 indeksa sa niskim troškovima fonda.',
  },
  VTI: {
    ticker: 'VTI',
    fund_category: 'INDEKSNI_ETF',
    fund_category_label: 'Indeksni ETF (Total US Market)',
    benchmark: 'CRSP US Total Market Index',
    exposure_focus: 'Široka izloženost kompletnom američkom tržištu akcija.',
  },
  QQQ: {
    ticker: 'QQQ',
    fund_category: 'INDEKSNI_ETF',
    fund_category_label: 'Indeksni ETF (Growth / Tech)',
    benchmark: 'Nasdaq-100 Index',
    exposure_focus: '100 najvećih nefinansijskih kompanija na Nasdaq berzi (visok udeo tehnologije i AI lidera).',
  },
  IWM: {
    ticker: 'IWM',
    fund_category: 'INDEKSNI_ETF',
    fund_category_label: 'Indeksni ETF (Small-Cap US)',
    benchmark: 'Russell 2000 Index',
    exposure_focus: 'Američke kompanije manje tržišne kapitalizacije; izrazita osetljivost na kamatne stope i kreditne uslove.',
  },
  DIA: {
    ticker: 'DIA',
    fund_category: 'INDEKSNI_ETF',
    fund_category_label: 'Indeksni ETF (Blue-Chip US)',
    benchmark: 'Dow Jones Industrial Average',
    exposure_focus: '30 vodećih blue-chip američkih industrijskih i finansijskih kompanija.',
  },
  XLK: {
    ticker: 'XLK',
    fund_category: 'SEKTORSKI_ETF',
    fund_category_label: 'Sektorski ETF (Tehnologija)',
    benchmark: 'Technology Select Sector Index',
    exposure_focus: 'Koncentrisana izloženost američkom IT i softversko-hardverskom sektoru (visok udeo mega-cap lidera).',
  },
  XLE: {
    ticker: 'XLE',
    fund_category: 'SEKTORSKI_ETF',
    fund_category_label: 'Sektorski ETF (Energija)',
    benchmark: 'Energy Select Sector Index',
    exposure_focus: 'Velike naftne, gasne i servisne kompanije; snažna korelacija sa WTI/Brent cenom nafte.',
  },
  XLF: {
    ticker: 'XLF',
    fund_category: 'SEKTORSKI_ETF',
    fund_category_label: 'Sektorski ETF (Finansije)',
    benchmark: 'Financial Select Sector Index',
    exposure_focus: 'Banke, osiguravači i investicione institucije; osetljivost na krivu prinosa (US 10Y) i kreditne cikluse.',
  },
  XLV: {
    ticker: 'XLV',
    fund_category: 'SEKTORSKI_ETF',
    fund_category_label: 'Sektorski ETF (Zdravstvo)',
    benchmark: 'Health Care Select Sector Index',
    exposure_focus: 'Farmacija, biotehnologija i medicinska oprema (defanzivno-mešovita sektorska rotacija).',
  },
  XLI: {
    ticker: 'XLI',
    fund_category: 'SEKTORSKI_ETF',
    fund_category_label: 'Sektorski ETF (Industrija)',
    benchmark: 'Industrial Select Sector Index',
    exposure_focus: 'Ciklične industrijske, logističke i aerospace/defense kompanije.',
  },
  SMH: {
    ticker: 'SMH',
    fund_category: 'SEKTORSKI_ETF',
    fund_category_label: 'Sektorski ETF (Poluprovodnici)',
    benchmark: 'MVIS US Listed Semiconductor 25 Index',
    exposure_focus: 'Visoka beta izloženost proizvođačima čipova i AI infrastrukture (NVDA, TSM, AVGO).',
  },
  SOXX: {
    ticker: 'SOXX',
    fund_category: 'SEKTORSKI_ETF',
    fund_category_label: 'Sektorski ETF (Poluprovodnici)',
    benchmark: 'NYSE Semiconductor Index',
    exposure_focus: 'Široka korpa američkih proizvođača poluprovodnika i opreme za čipove.',
  },
  TLT: {
    ticker: 'TLT',
    fund_category: 'OBVEZNICKI_ETF',
    fund_category_label: 'Obveznički ETF (Long Duration Treasury)',
    benchmark: 'ICE U.S. Treasury 20+ Year Bond Index',
    exposure_focus: 'Dugoročne američke državne obveznice (20+ godina) — inverzna veza sa rastom US 10Y/20Y prinosa.',
    duration_or_commodity_note: 'Visoka duration osetljivost (~16–17 god.): rast dugoročnih prinosa obara cenu TLT-a i obrnuto.',
  },
  IEF: {
    ticker: 'IEF',
    fund_category: 'OBVEZNICKI_ETF',
    fund_category_label: 'Obveznički ETF (7–10Y Treasury)',
    benchmark: 'ICE U.S. Treasury 7–10 Year Bond Index',
    exposure_focus: 'Srednjoročne američke državne obveznice sa umerenom osetljivošću na kamatne stope.',
    duration_or_commodity_note: 'Umereni duration (~7.5 god.) direktno prati kretanje US 10Y prinosa.',
  },
  SHY: {
    ticker: 'SHY',
    fund_category: 'OBVEZNICKI_ETF',
    fund_category_label: 'Obveznički ETF (1–3Y Treasury)',
    benchmark: 'ICE U.S. Treasury 1–3 Year Bond Index',
    exposure_focus: 'Kratkoročni državni zapisi niske volatilnosti; služi za defanzivno parkiranje kapitala.',
  },
  HYG: {
    ticker: 'HYG',
    fund_category: 'OBVEZNICKI_ETF',
    fund_category_label: 'Kreditni ETF (High-Yield Bonds)',
    benchmark: 'Markit iBoxx USD Liquid High Yield Index',
    exposure_focus: 'Korporativne obveznice nižeg kreditnog rejtinga — indikator kreditnih spreadova i risk-on apetita.',
  },
  LQD: {
    ticker: 'LQD',
    fund_category: 'OBVEZNICKI_ETF',
    fund_category_label: 'Kreditni ETF (Investment-Grade Bonds)',
    benchmark: 'Markit iBoxx USD Liquid Investment Grade Index',
    exposure_focus: 'Kvalitetne korporativne obveznice; reaguje i na prinose i na kreditne spreadove.',
  },
  GLD: {
    ticker: 'GLD',
    fund_category: 'ROBNI_TRUST',
    fund_category_label: 'Robni Trust (Fizičko zlato)',
    benchmark: 'LBMA Gold Price PM',
    exposure_focus: 'Direktna spot izloženost ceni zlata (bez korporativnih zarada ili SEC 10-K bilansa kompanije).',
    duration_or_commodity_note: 'Reaguje na kretanje realnih kamatnih stopa, USD (DXY) i potražnju za sigurnim utočištem.',
  },
  SLV: {
    ticker: 'SLV',
    fund_category: 'ROBNI_TRUST',
    fund_category_label: 'Robni Trust (Fizičko srebro)',
    benchmark: 'LBMA Silver Price',
    exposure_focus: 'Direktna spot izloženost ceni srebra (kombinacija plemenitog i industrijskog metala).',
    duration_or_commodity_note: 'Viša volatilnost od zlata (GLD); prati DXY, realne prinose i industrijski ciklus.',
  },
  USO: {
    ticker: 'USO',
    fund_category: 'ROBNI_TRUST',
    fund_category_label: 'Robni ETF (WTI Nafta Futures)',
    benchmark: 'WTI Light Sweet Crude Oil Futures',
    exposure_focus: 'Izloženost naftnim fjučers ugovorima (podložan contango/backwardation efektima rollover-a).',
    duration_or_commodity_note: 'Prinos ETF-a može odstupati od spot cene nafte usled troškova rolovanja fjučers ugovora.',
  },
  UNG: {
    ticker: 'UNG',
    fund_category: 'ROBNI_TRUST',
    fund_category_label: 'Robni ETF (Prirodni gas Futures)',
    benchmark: 'Henry Hub Natural Gas Futures',
    exposure_focus: 'Izloženost front-month fjučersima prirodnog gasa uz visoku sezonsku i rollover volatilnost.',
    duration_or_commodity_note: 'Visok rizik contango erozije na dužim periodima držanja.',
  },
};

export function resolveEtfProfile(ticker?: string, name?: string, assetType?: string): EtfProfileInfo | null {
  const normType = (assetType || '').trim().toLowerCase();
  if (normType && normType !== 'stock') return null;
  const upper = (ticker || '').trim().toUpperCase();
  if (upper && ETF_PROFILE_CATALOG[upper]) {
    return ETF_PROFILE_CATALOG[upper];
  }
  const n = (name || '').trim();
  if (
    upper &&
    /\b(ETF|SPDR|iShares|Invesco|VanEck|Vanguard|Trust|Select Sector|Treasury Bond)\b/i.test(n)
  ) {
    const isBond = /treasury|bond|yield|fixed income/i.test(n);
    const isCommodity = /gold|silver|oil|gas|commodity/i.test(n);
    return {
      ticker: upper,
      fund_category: isBond ? 'OBVEZNICKI_ETF' : isCommodity ? 'ROBNI_TRUST' : 'TEMATSKI_ETF',
      fund_category_label: isBond ? 'Obveznički ETF' : isCommodity ? 'Robni ETF / Trust' : 'Tematski / Sektorski ETF',
      benchmark: n || `${upper} Referentni indeks`,
      exposure_focus: 'Diverzifikovana ETF korpa bez pojedinačnog korporativnog earnings ili 10-K bilansnog rizika.',
    };
  }
  return null;
}

const FUTURES_CONTRACT_CATALOG: Record<string, FuturesContractMetadata> = {
  'CL=F': {
    ticker: 'CL=F',
    underlying: 'WTI Light Sweet Crude Oil',
    exchange: 'NYMEX (CME Group)',
    series_type: 'CONTINUOUS_FRONT',
    series_label: 'Continuous Front-Month (CL=F)',
    contract_size: 1000,
    contract_unit: 'barela (bbl)',
    tick_size: 0.01,
    tick_value_usd: 10.0,
    roll_methodology: 'Aktivni front-month ugovor koji se automatski prebacuje (roll) pre isteka isporuke.',
    expiration_note: 'Proveriti datum isteka i roll-a tekućeg mesečnog ugovora pre ulaska u 3–14D poziciju.',
  },
  'BZ=F': {
    ticker: 'BZ=F',
    underlying: 'Brent Crude Oil',
    exchange: 'ICE Futures Europe',
    series_type: 'CONTINUOUS_FRONT',
    series_label: 'Continuous Front-Month (BZ=F)',
    contract_size: 1000,
    contract_unit: 'barela (bbl)',
    tick_size: 0.01,
    tick_value_usd: 10.0,
    roll_methodology: 'Kontinuirana front-month serija za globalnu Brent referentnu naftu.',
    expiration_note: 'Brent ugovori rolaju krajem meseca (ranije od WTI); proveriti aktivni mesec isporuke.',
  },
  'GC=F': {
    ticker: 'GC=F',
    underlying: 'Gold (Zlato)',
    exchange: 'COMEX (CME Group)',
    series_type: 'CONTINUOUS_FRONT',
    series_label: 'Continuous Front-Month (GC=F)',
    contract_size: 100,
    contract_unit: 'troy unci (oz)',
    tick_size: 0.1,
    tick_value_usd: 10.0,
    roll_methodology: 'Kontinuirani COMEX ugovor na aktivni mesec (najčešće Feb, Apr, Jun, Aug, Dec).',
    expiration_note: 'Za manje račune razmotriti Micro Gold (MGC, 10 oz) ako 1 standardni ugovor prelazi budžet rizika.',
  },
  'SI=F': {
    ticker: 'SI=F',
    underlying: 'Silver (Srebro)',
    exchange: 'COMEX (CME Group)',
    series_type: 'CONTINUOUS_FRONT',
    series_label: 'Continuous Front-Month (SI=F)',
    contract_size: 5000,
    contract_unit: 'troy unci (oz)',
    tick_size: 0.005,
    tick_value_usd: 25.0,
    roll_methodology: 'Kontinuirana COMEX serija srebra sa visokom nominalnom vrednošću ugovora.',
    expiration_note: 'Standardni ugovor (5,000 oz) ima visok nominalni rizik; proveriti Micro Silver (SIL, 1,000 oz) ili SLV.',
  },
  'HG=F': {
    ticker: 'HG=F',
    underlying: 'High Grade Copper (Bakar)',
    exchange: 'COMEX (CME Group)',
    series_type: 'CONTINUOUS_FRONT',
    series_label: 'Continuous Front-Month (HG=F)',
    contract_size: 25000,
    contract_unit: 'funti (lbs)',
    tick_size: 0.0005,
    tick_value_usd: 12.5,
    roll_methodology: 'Kontinuirani ugovor za industrijski bakar na COMEX berzi.',
    expiration_note: 'Proveriti aktivni mesec isporuke i makro vesti o industrijskoj potražnji.',
  },
  'NG=F': {
    ticker: 'NG=F',
    underlying: 'Henry Hub Natural Gas',
    exchange: 'NYMEX (CME Group)',
    series_type: 'CONTINUOUS_FRONT',
    series_label: 'Continuous Front-Month (NG=F)',
    contract_size: 10000,
    contract_unit: 'MMBtu',
    tick_size: 0.001,
    tick_value_usd: 10.0,
    roll_methodology: 'Kontinuirana front-month serija; izrazita sezonalnost i česti roll gapovi između meseci.',
    expiration_note: 'Izuzetno visoka volatilnost oko isteka mesečnih ugovora i EIA izveštaja o zalihama.',
  },
  'PL=F': {
    ticker: 'PL=F',
    underlying: 'Platinum (Platina)',
    exchange: 'NYMEX (CME Group)',
    series_type: 'CONTINUOUS_FRONT',
    series_label: 'Continuous Front-Month (PL=F)',
    contract_size: 50,
    contract_unit: 'troy unci (oz)',
    tick_size: 0.1,
    tick_value_usd: 5.0,
    roll_methodology: 'Kontinuirani NYMEX ugovor na aktivni tromesečni mesec.',
    expiration_note: 'Niža likvidnost nego kod zlata; pratiti bid-ask spread i termin rolovanja.',
  },
  'PA=F': {
    ticker: 'PA=F',
    underlying: 'Palladium (Paladijum)',
    exchange: 'NYMEX (CME Group)',
    series_type: 'CONTINUOUS_FRONT',
    series_label: 'Continuous Front-Month (PA=F)',
    contract_size: 100,
    contract_unit: 'troy unci (oz)',
    tick_size: 0.1,
    tick_value_usd: 10.0,
    roll_methodology: 'Kontinuirani NYMEX fjučers ugovor.',
    expiration_note: 'Povišena volatilnost i širi spreadovi zahtevaju oprez pri izvršenju.',
  },
  'ZC=F': {
    ticker: 'ZC=F',
    underlying: 'Corn (Kukuruz)',
    exchange: 'CBOT (CME Group)',
    series_type: 'CONTINUOUS_FRONT',
    series_label: 'Continuous Front-Month (ZC=F)',
    contract_size: 5000,
    contract_unit: 'bušela (bu)',
    tick_size: 0.25,
    tick_value_usd: 12.5,
    quote_divisor: 100,
    roll_methodology: 'Kontinuirana CBOT serija (kotirana u centima po bušelu).',
    expiration_note: 'Pratiti USDA WASDE izveštaje, sezonalnost setve/žetve i datum prve najave isporuke (FND).',
  },
  'ZW=F': {
    ticker: 'ZW=F',
    underlying: 'Chicago SRW Wheat (Pšenica)',
    exchange: 'CBOT (CME Group)',
    series_type: 'CONTINUOUS_FRONT',
    series_label: 'Continuous Front-Month (ZW=F)',
    contract_size: 5000,
    contract_unit: 'bušela (bu)',
    tick_size: 0.25,
    tick_value_usd: 12.5,
    quote_divisor: 100,
    roll_methodology: 'Kontinuirana CBOT serija (kotirana u centima po bušelu).',
    expiration_note: 'Osetljivost na izvozne kvote, vreme i mesečni roll pre First Notice Day.',
  },
  'ZS=F': {
    ticker: 'ZS=F',
    underlying: 'Soybeans (Soja)',
    exchange: 'CBOT (CME Group)',
    series_type: 'CONTINUOUS_FRONT',
    series_label: 'Continuous Front-Month (ZS=F)',
    contract_size: 5000,
    contract_unit: 'bušela (bu)',
    tick_size: 0.25,
    tick_value_usd: 12.5,
    quote_divisor: 100,
    roll_methodology: 'Kontinuirana CBOT serija (kotirana u centima po bušelu).',
    expiration_note: 'Pratiti USDA izveštaje i datume prelaska ugovora.',
  },
  'KC=F': {
    ticker: 'KC=F',
    underlying: 'Coffee C (Kafa)',
    exchange: 'ICE Futures U.S.',
    series_type: 'CONTINUOUS_FRONT',
    series_label: 'Continuous Front-Month (KC=F)',
    contract_size: 37500,
    contract_unit: 'funti (lbs)',
    tick_size: 0.05,
    tick_value_usd: 18.75,
    quote_divisor: 100,
    roll_methodology: 'Kontinuirana ICE serija (kotirana u centima po funti).',
    expiration_note: 'Visoka osetljivost na vremenske uslove u Brazilu i datum isteka ugovora.',
  },
  'CC=F': {
    ticker: 'CC=F',
    underlying: 'Cocoa (Kakao)',
    exchange: 'ICE Futures U.S.',
    series_type: 'CONTINUOUS_FRONT',
    series_label: 'Continuous Front-Month (CC=F)',
    contract_size: 10,
    contract_unit: 'metričkih tona (MT)',
    tick_size: 1.0,
    tick_value_usd: 10.0,
    roll_methodology: 'Kontinuirana ICE serija ($/MT).',
    expiration_note: 'Izraziti trendovi ponude iz Zapadne Afrike; proveriti margine pre ulaska.',
  },
  'SB=F': {
    ticker: 'SB=F',
    underlying: 'Sugar #11 (Šećer)',
    exchange: 'ICE Futures U.S.',
    series_type: 'CONTINUOUS_FRONT',
    series_label: 'Continuous Front-Month (SB=F)',
    contract_size: 112000,
    contract_unit: 'funti (lbs)',
    tick_size: 0.01,
    tick_value_usd: 11.2,
    quote_divisor: 100,
    roll_methodology: 'Kontinuirana ICE serija (kotirana u centima po funti).',
    expiration_note: 'Proveriti aktivni mesec isporuke i rollover kalendar pre zauzimanja pozicije.',
  },
};

export function resolveFuturesContract(ticker?: string, name?: string, assetType?: string): FuturesContractMetadata | null {
  const normType = (assetType || '').trim().toLowerCase();
  const upper = (ticker || '').trim().toUpperCase();
  if (normType && normType !== 'commodity' && !upper.endsWith('=F')) {
    return null;
  }
  if (upper && FUTURES_CONTRACT_CATALOG[upper]) {
    return FUTURES_CONTRACT_CATALOG[upper];
  }
  if (normType === 'commodity' || upper.endsWith('=F')) {
    return {
      ticker: upper || 'FUTURES',
      underlying: name || upper || 'Robni fjučers',
      exchange: 'CME / ICE',
      series_type: 'CONTINUOUS_FRONT',
      series_label: `Continuous Front-Month (${upper || 'Fjučers'})`,
      contract_size: 100,
      contract_unit: 'ugovornih jedinica',
      tick_size: 0.01,
      tick_value_usd: 1.0,
      roll_methodology: 'Kontinuirana front-month serija povezana na najaktivniji mesečni ugovor.',
      expiration_note: 'Proveriti tačnu specifikaciju, multiplikator i datum isteka ugovora kod brokera pre izvršenja.',
    };
  }
  return null;
}

export function evaluateFuturesContractRisk(params: {
  contract: FuturesContractMetadata;
  currentPrice: number;
  stopLoss: number;
  capitalUsd?: number;
  riskPct?: number;
}): FuturesRiskEvaluation {
  const { contract, currentPrice, stopLoss, capitalUsd = 10000, riskPct = 1.0 } = params;
  const divisor = contract.quote_divisor && currentPrice > 50 ? contract.quote_divisor : 1;
  const pxUsd = Math.max(0, currentPrice) / divisor;
  const slUsd = Math.max(0, stopLoss) / divisor;
  const stopDistanceUsd = Math.abs(pxUsd - slUsd);
  const oneContractNotional = Number((pxUsd * contract.contract_size).toFixed(2));
  const riskPerContract = Number((stopDistanceUsd * contract.contract_size).toFixed(2));
  const allowedRisk = Number(((Math.max(100, capitalUsd) * Math.max(0.1, riskPct)) / 100).toFixed(2));
  const executableContracts = riskPerContract > 0 ? Math.floor(allowedRisk / riskPerContract) : 0;
  const exceedsBudget = riskPerContract > allowedRisk;

  const warningNote = exceedsBudget
    ? `1 standardni ugovor (${contract.contract_size.toLocaleString('en-US')} ${contract.contract_unit}) nosi SL rizik od ~$${Math.round(riskPerContract).toLocaleString('en-US')}, što premašuje ${riskPct}% budžet ($${Math.round(allowedRisk).toLocaleString('en-US')}) za kapital od $${Math.round(capitalUsd).toLocaleString('en-US')} — za izvršenje je potreban micro/mini ugovor, ETF proxy ili veći račun.`
    : null;

  return {
    one_contract_notional_usd: oneContractNotional,
    stop_distance_usd_per_unit: Number(stopDistanceUsd.toFixed(4)),
    risk_per_contract_usd: riskPerContract,
    allowed_risk_usd: allowedRisk,
    executable_contracts: executableContracts,
    exceeds_risk_budget: exceedsBudget,
    warning_note: warningNote,
  };
}

const INDEX_PROXY_HINTS: Record<string, string> = {
  '^GSPC': 'SPY / VOO / E-mini S&P 500 (ES=F)',
  '^IXIC': 'QQQ / ONEQ / Nasdaq fjučersi',
  '^NDX': 'QQQ / QQQM / E-mini Nasdaq-100 (NQ=F)',
  '^DJI': 'DIA / E-mini Dow (YM=F)',
  '^RUT': 'IWM / E-mini Russell 2000 (RTY=F)',
  '^SOX': 'SOXX / SMH (Semiconductor ETF)',
  '^GDAXI': 'EWG / DAX ETF / FDAX fjučers',
  '^STOXX50E': 'FEZ / SX5E fjučers',
  '^FTSE': 'EWU / FTSE 100 fjučers',
  '^FCHI': 'EWQ / CAC 40 fjučers',
  '^N225': 'EWJ / Nikkei 225 fjučers (NKD=F)',
  '^HSI': 'EWH / Hang Seng fjučers',
  '^VIX': 'VIX fjučersi / opcije (spot VIX nije direktno trgovljiv)',
  '^VXN': 'Nasdaq-100 volatilnost (samo analitički referentni indeks)',
};

export function resolveIndexProxyHint(ticker?: string): string {
  const upper = (ticker || '').trim().toUpperCase();
  return INDEX_PROXY_HINTS[upper] || 'Odgovarajući indeksni ETF ili fjučers ugovor';
}

export function resolveAssetClassProfile(params: {
  assetType?: string;
  ticker?: string;
  id?: string;
  name?: string;
  isStablecoin?: boolean;
}): AssetClassProfile {
  const normType = (params.assetType || 'crypto').trim().toLowerCase();
  const upperTicker = (params.ticker || '').trim().toUpperCase();
  const etfProfile = resolveEtfProfile(upperTicker, params.name, normType);
  const futuresContract = resolveFuturesContract(upperTicker, params.name, normType);
  const isRwa = normType === 'crypto' && isTokenizedRwaAsset(params.id, params.ticker, params.name, normType);

  if (params.isStablecoin) {
    return {
      key: 'STABLECOIN',
      badgeLabel: 'STABLECOIN',
      supportsSwingSignals: false,
      isDirectlyTradable: true,
      sizingMode: 'NONE',
      swingHorizonLabel: 'N/A (Stablecoin peg praćenje)',
      forecastCalendarLabel: 'kalendarski dani',
      etfProfile: null,
      futuresContract: null,
      indexProxyHint: null,
    };
  }

  if (isRwa) {
    return {
      key: 'TOKENIZED_RWA',
      badgeLabel: 'RWA / TOKENIZOVANI KREDIT',
      supportsSwingSignals: false,
      isDirectlyTradable: true,
      sizingMode: 'NONE',
      swingHorizonLabel: 'N/A (Tokenizovani RWA / kreditni instrument)',
      forecastCalendarLabel: 'kalendarski dani',
      etfProfile: null,
      futuresContract: null,
      indexProxyHint: null,
    };
  }

  if (normType === 'crypto') {
    return {
      key: 'CRYPTO',
      badgeLabel: 'CRYPTO 24/7',
      supportsSwingSignals: true,
      isDirectlyTradable: true,
      sizingMode: 'SPOT_CAP',
      swingHorizonLabel: '3–14 kalendarskih dana (24/7)',
      forecastCalendarLabel: 'kalendarski dani',
      etfProfile: null,
      futuresContract: null,
      indexProxyHint: null,
    };
  }

  if (normType === 'index') {
    return {
      key: 'INDEX',
      badgeLabel: 'INDEKS · TEORIJSKI',
      supportsSwingSignals: true,
      isDirectlyTradable: false,
      sizingMode: 'PROXY_ONLY',
      swingHorizonLabel: '3–14 trgovačkih dana',
      forecastCalendarLabel: 'trgovački dani',
      etfProfile: null,
      futuresContract: null,
      indexProxyHint: resolveIndexProxyHint(upperTicker),
    };
  }

  if (normType === 'commodity' || futuresContract) {
    return {
      key: 'COMMODITY_FUTURES',
      badgeLabel: 'ROBNI FJUČERS',
      supportsSwingSignals: true,
      isDirectlyTradable: true,
      sizingMode: 'CONTRACT_MULTIPLIER',
      swingHorizonLabel: '3–14 trgovačkih sesija (proveriti istek ugovora)',
      forecastCalendarLabel: 'trgovački dani',
      etfProfile: null,
      futuresContract,
      indexProxyHint: null,
    };
  }

  if (etfProfile) {
    return {
      key: 'ETF',
      badgeLabel: 'ETF',
      supportsSwingSignals: true,
      isDirectlyTradable: true,
      sizingMode: 'SPOT_CAP',
      swingHorizonLabel: '3–14 trgovačkih dana',
      forecastCalendarLabel: 'trgovački dani',
      etfProfile,
      futuresContract: null,
      indexProxyHint: null,
    };
  }

  return {
    key: 'EQUITY',
    badgeLabel: 'AKCIJA',
    supportsSwingSignals: true,
    isDirectlyTradable: true,
    sizingMode: 'SPOT_CAP',
    swingHorizonLabel: '3–14 trgovačkih dana',
    forecastCalendarLabel: 'trgovački dani',
    etfProfile: null,
    futuresContract: null,
    indexProxyHint: null,
  };
}

export function derivePortfolioActionNote(params: {
  assetClassKey: AssetClassKey;
  tradeAction: string;
  setupStatus?: string;
  indexProxyHint?: string | null;
}): string {
  const { assetClassKey, tradeAction, setupStatus, indexProxyHint } = params;
  if (assetClassKey === 'INDEX') {
    return `N/A — indeks nije direktno trgovljiv; za izvršenje koristiti proxy (${indexProxyHint || 'ETF ili fjučers'})`;
  }
  if (assetClassKey === 'STABLECOIN') {
    return 'Praćenje $1.00 pega i likvidnosti (bez smernog trejda)';
  }
  if (assetClassKey === 'TOKENIZED_RWA') {
    return 'Tokenizovani RWA / kredit — bez smernih swing BUY/SELL signala';
  }
  const act = (tradeAction || 'HOLD').toUpperCase();
  if (act === 'REDUCE' || act === 'SELL') {
    return `${act} važi ako već držiš poziciju (smanjenje izloženosti); N/A ako nemaš postojeću poziciju (${setupStatus || 'CONDITIONAL'})`;
  }
  if (act === 'BUY') {
    return 'Potvrđen LONG ulaz uz 1% SL rizik / 25% cap portfolija';
  }
  return `Bez novog ulaza (${act} / ${setupStatus || 'CONDITIONAL'}) — čekati potvrdu Pullback ili Breakout nivoa`;
}
