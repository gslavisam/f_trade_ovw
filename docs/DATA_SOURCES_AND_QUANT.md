# Izvori podataka, kvantitativni model i AI mehanizam

Ovaj dokument detaljno objašnjava koje žive izvore podataka **Market Pulse AI** koristi, kako se sirovi podaci pretvaraju u tehničke i strukturne swing parametre po klasama imovine (`Quant Engine v2.1`), kako rade **SEC EDGAR**, **TradingView Konsenzus**, **Forecast Engine v2** i **Financial Intelligence Report v2.1** (Opcija 1 + `Self-Check 5/5`).

---

## 1. Živi izvori podataka (bez lažnih/mock podataka)

| Izvor | Tip podataka | Gde se koristi | Napomena |
| :--- | :--- | :--- | :--- |
| **CoinGecko REST API (`/api/v3`)** | Cene, Market Cap, 24h volumen, BTC dominacija, pretraga kripta, discovery (`trending`, `volume_desc`) | Kripto lista, globalne kartice, pretraga, discovery | Automatski prelazi na Binance 24hr ticker ako CoinGecko vrati rate limit |
| **Binance Spot REST (`/api/v3/klines`)** | Dnevni i 4h OHLCV podaci (do 750 svećica) | Grafikon svećica, 200D+ indikatori, Forecast Engine v2 | Perzistira se u SQLite (`daily_price_bars`) uz delta sync |
| **Binance L2 Order Book (`/api/v3/depth?limit=200`)** | 200 nivoa bid/ask knjige naloga | `Indikatori & L2`, AI analiza, Chat, Izveštaji | Računa kumulativnu `±2%` i `±5%` USD dubinu i grupisane zidove |
| **Binance Futures (`fapi.binance.com`)** | `premiumIndex` (Funding Rate, Mark Price) i `openInterest` | `Indikatori & L2`, AI analiza, Izveštaji | Otkriva pregrejane long/short pozicije |
| **Yahoo Finance Chart & Screener (`v8/chart`, `v1/screener`, `v1/trending`)** | Dnevni OHLCV podaci (do `750` dana, `1y` strogi 52W prozor), trenutna cena, volumen, market movers | Akcije, indeksi, robe, S&P 500 (`^GSPC`) benchmark, Swing Screener, Forecast Engine v2 | Radi bez API ključa; koristi delta sync (30D) i split-detection reset |
| **Yahoo Finance Makro (`DX-Y.NYB`, `^TNX`, `^VIX`)** | Živa vrednost US Dollar Index-a, US 10Y prinosa i VIX indeksa volatilnosti (1D i 20D promena) + `Risk Mood` (`RISK_ON` / `NEUTRAL` / `RISK_OFF`) | Gornja makro traka na Pregledu tržišta, `Indikatori & L2`, quant scoring, izveštaji | Keširano 10 min; opisuje se isključivo kao korelacija |
| **Yahoo Finance Search (`v1/finance/search`)** | Pretraga tikera po imenu ili simbolu | Globalna pretraga, `InstrumentPickerModal` i modal za novi izveštaj | Kombinuje se sa CoinGecko pretragom |
| **SEC EDGAR (`data.sec.gov`)** | Zvanični XBRL `companyfacts` i `submissions` (`10-K`, `10-Q`, `8-K`, `20-F`, `40-F`, `6-K`) | Pojedinačne akcije (`EQUITY`): `DetailsView`, AI analiza, Izveštaji | Godišnji, **TTM** (prihod, EBIT, neto dobit, OCF, CapEx, FCF), poslednji kvartal, **`company_profile`** (`SIC`, berze, sedište, fiskalna godina, linkovi), eksplicitne formule neto duga (`Ukupan dug − Gotovina` i sa `STI`), `P/S`, `EV/EBIT`, `FCF Yield`, detekcija jednokratnih dobitaka i provera datuma prijava |
| **TradingView Scanner (`scanner.tradingview.com`)** | Tehnički konsenzus (MA + Oscilatori), Wall Street Analyst Rating (`1.0–5.0` skala), distribucija analitičara i 1Y ciljne cene | `DetailsView`, telemetrija, Izveštaji | Bira primarnu US berzu (`NYSE`/`NASDAQ`/`AMEX`), keširano 15 min |
| **Yahoo Finance Ticker RSS & Google News RSS** | Vesti za ticker i šire tržišne naslove | `Vesti & Polymarket`, ponderisani sentiment, `Earnings prozor (<72h)` | Filtrira quote-page spam i klasifikuje 12 tipova događaja |
| **CoinDesk / TheBlock / CoinTelegraph RSS** | Specijalizovane kripto vesti | Vesti i katalizatori za kripto | Filtrira naslove koji pominju izabrani kripto instrument |
| **Polymarket Gamma API & CLOB (`gamma-api.polymarket.com`, `clob.polymarket.com`)** | Tržišta predikcija i verovatnoće | `Vesti & Polymarket`, AI analiza, Izveštaji | Automatski izbacuje sportske/irelevantne/istekle opklade i boduje finansijske |
| **Alternative.me (`api.alternative.me/fng/`)** | Fear & Greed indeks (0–100) | Kripto globalni pregled | Mera tržišnog raspoloženja |

---

## 2. Normalizacija, Pravila po klasama imovine i Delta Sync

- **Alijasi (`MultiAssetDataProvider.resolveAsset`)**: Predefinisani alijasi (npr. `btc -> crypto/bitcoin`, `zlato / gold -> commodity/GC=F`, `nafta / oil -> commodity/CL=F`, `sp500 -> index/^GSPC`, `nvda -> stock/NVDA`), plus prefiks `^` za indekse i sufiks `=F` za robe.
- **Asset-Class Rules v2.1 (`shared/assetClassRules.ts`)**: Svaki instrument se klasifikuje u jednu od 7 klasa imovine sa sopstvenim pravilima izvršenja, kalendara i rizika:
  - **`CRYPTO`**: 24/7 tržište, Forecast koristi `kalendarski dani`, spot pozicioniranje sa 25% cap limitom.
  - **`STABLECOIN`** & **`TOKENIZED_RWA`** (npr. `USDT`, `USDC`, `FIGR_HELOC`, `USDY`, `OUSG`): Smerni swing signali, pozicioniranje i Forecast Engine su isključeni (`NOT_APPLICABLE`).
  - **`EQUITY`**: Puna podrška za SEC EDGAR, TradingView konsenzus, `Earnings prozor (<72h)` i `trgovački dani` kalendar.
  - **`ETF`** (indeksni, sektorski, obveznički, robni trustovi): Smerni signali su aktivni uz katalog fonda i benčmark, bez lažnog upozorenja na korporativne kvartalne rezultate (earnings).
  - **`INDEX`** (`^GSPC`, `^DJI`, `^NDX`, `^STOXX50E`, `^VIX` itd.): Nije direktno trgujući spot instrument — `sizingMode: 'PROXY_ONLY'`, izveštaj i UI obavezno upućuju na likvidni proxy (npr. `SPY`/`DIA`/`QQQ` ili indeksne fjučerse).
  - **`COMMODITY_FUTURES`** (`GC=F`, `CL=F`, `SI=F`, `NG=F`, `HG=F` itd.): Kontinuirani front-month ugovori sa specifikacijom veličine ugovora (`contract_size`), `tick_value_usd`, roll napomenom i proračunom minimalnog rizika za 1 ugovor (`evaluateFuturesContractRisk`) u odnosu na standardni budžet rizika.
- **Data Quality Gate (`evaluateDataQuality`)**:
  - Određuje sesiju tržišta (`REGULAR`, `PRE`, `POST`, `CLOSED`, `24/7`) bez nepoznatih stanja za US berze.
  - Ako nedostaje cena, `< 50` svećica ili `< 200` dana za `SMA_200`, postavlja `status: 'INSUFFICIENT_DATA'` i blokira `BUY`/`SELL` signale.
- **Trajni SQLite Delta Sync (`syncDailyHistoryWithMeta`)**: Prvi put povlači `750` dana, zatim u okviru `3 min` TTL-a ne zove mrežu, a nakon toga vuče samo `30D` delta svećice. Ukoliko detektuje neslaganje razmere cena (npr. stock split), automatski resetuje i povlači punih `750` dana.

---

## 3. Kvantitativna obrada (`server/quant/calculator.ts`)

Pre poziva AI sloja, backend računa kompletnu matricu indikatora u `computeFullIndicators`:

### Trend i 7 strukturnih režima (`deriveMarketRegimeContext`)
- **`SMA_20`, `EMA_20`, `SMA_50`, `SMA_200`** uz **20D nagibe (`SMA_50_slope_pct`, `SMA_200_slope_pct`)** i udaljenost od `SMA_200`.
- **`ADX(14)`, `+DI(14)`, `-DI(14)`** (Wilder smoothing) za merenje jačine trenda.
- **7 režima (`TrendRegime`)**: `STRONG_UPTREND`, `UPTREND`, `TRANSITION`, `RANGE`, `DOWNTREND`, `STRONG_DOWNTREND` i `STABLECOIN`.
- **`High_52W` / `Low_52W` / `Pos_52W_pct`**: Računa se strogo na poslednjoj **1Y (252 trgovačka / 365 kalendarskih dana)** podseriji (`sliceTrailingOneYear`), čak i kada istorija ima `750` dana za Forecast Engine v2.

### Momentum, volatilnost i tok novca
- **`RSI_14` i `RSI_5d_change`**: Wilder RSI sa strogim pragovima (`< 30` oversold, `30–70` neutralno/slabije/jače, `> 70` overbought; u `STRONG_UPTREND` vrednost `> 70` ne aktivira automatski bearish kaznu).
- **`MACD (12, 26, 9)` & `MACD_hist_dir_code`**: Meri vrednost histograma i 3-dnevni smer (`RISING`, `FALLING`, `FLAT`) kako bi razlikovao aktivni pad od popuštanja pritiska pada.
- **`Stochastic %K/%D (14)`** (`< 20` oversold, `> 80` overbought), **`Williams %R (14)`** (`< -80` oversold, `> -20` overbought) i **25D pivot divergencija** (`BULLISH` / `BEARISH` / `NONE`).
- **`ATR(14)` i `ATR %`**: Prosečni dnevni raspon volatilnosti; koristi se i za precizno merenje blizine podrške/otpora (`dist_to_support_atr`, `dist_to_resistance_atr`) i udaljenosti `Target 1 / 2` u `×ATR` jedinicama.
- **`RVOL` (intraday normalizovan)**: Tokom aktivne US regularne sesije (`getUsRegularSessionProgress`), delimični dnevni volumen se skalira proteklim delom sesije (`RVOL_intraday_adjusted = 1`).
- **`OBV Tok (10D, ±12% prag)`**: `AKUMULACIJA`, `DISTRIBUCIJA` ili `NEUTRALNO`.

### Relativna snaga, Vesti i SEC EDGAR
1. **Relativna snaga (`5D / 30D / 60D` + 1Y profil rizika)**: Za kripto vs **BTC**, za ostale instrumente vs **S&P 500 (`^GSPC`)**, uključujući `1Y Beta`, realizovanu volatilnost i `1Y Max Drawdown`.
2. **Klasifikacija vesti (`classifyNewsEventType`)**: Svaki naslov dobija starost (`age_label`), težinu (`<24h` = `2.0x`, `24–72h` = `1.2x`, `>72h` = `0.5x`) i preciznu kategoriju (`EARNINGS`, `GUIDANCE`, `REGULATORY`, `LITIGATION`, `MA_DEAL`, `ANALYST`, `DIVIDEND`, `CORPORATE`, `SEC_FILING`, `MACRO`, `MARKET_MOVE`, `GENERAL`).
3. **SEC EDGAR (`secEdgarProvider.ts`)**:
   - Računa **TTM** (poslednja 4 uzastopna kvartala) za prihod, `EBIT`, `NetIncomeLoss`, `Operating CF`, `CapEx` i `FCF`, uz poslednji samostalni kvartal (`latest_quarter`) i eksplicitnu `FCF Yield` formulu.
   - Bilans stanja uvek odvaja `Ukupan dug`, `Gotovina i ekvivalenti`, `Kratkoročna ulaganja (STI)` i eksplicitnu formulu `Neto dug = Ukupan dug − Gotovina` (plus širi `Neto dug uklj. STI`).
   - **`one_time_gain_anomaly`**: Automatski upozorava ako neto dobit prelazi `EBIT` za `> 5%` u TTM/FY (ili `> 35%` u poslednjem kvartalu).
   - **`company_profile`**: Iz `submissions` odgovora izvlači `sic`, `sic_description`, `exchanges`, `category`, `headquarters`, `fiscal_year_end`, `former_name` i sanitizovane `http(s)` linkove (`website`, `investor_website`) — prikazano u sklopljenoj kartici *Profil kompanije* bez dodatnog API poziva.
   - **`filing_date_check`**: Proverava datume svih SEC prijava (`days_ago`, `is_future_dated`) u kodu zaključno sa današnjim danom.

---

## 4. Strukturni Swing Plan, Market Intelligence i Pozicioniranje

Funkcije `calcSwingTradeSetup`, `calcStrategyPositionSizing`, `buildQuantitativeAnalysis` (`server/quant/calculator.ts`) i `buildMarketIntelligenceSynthesis` (`shared/marketIntelligence.ts`) upravljaju odlukama:

- **Market Intelligence Sinteza (5 pitanja + Konflikti + 3 Scenarija)**:
  - Strukturira 5 pitanja (**Pravac**, **Snaga**, **Potvrda**, **Rizik**, **Kontekst**), detektuje konflikte signala (npr. jak sentiment vesti vs bearish 200D struktura) i generiše 3 uslovna scenarija (`Scenario A/B/C`).
  - **Konzistentnost blizine zona**: Kada je cena bliža podršci nego otporu (npr. `dist_to_support_atr < dist_to_resistance_atr`), sistem uvek eksplicitno navodi tačnu `×ATR` udaljenost do podrške i do otpora i nikada ne označava cenu kao „neposredno ispod otpora“.
- **Strukturni Stop-Loss & Ciljevi (`Target 1 / Target 2`)**:
  - `computeMarketStructure` izvlači najbliže swing pivote iz poslednjih 90 svećica, `SMA_50`, `SMA_200`, `High_52W` i `Low_52W`.
  - **Stop-Loss**: Sidri se iza najbliže strukturne podrške (`LONG`) ili otpora (`SHORT`), uz `0.35×ATR` bafer i bezbedne granice (`0.85×ATR` do `2.6×ATR`).
  - **Target 1 / Target 2**: Vezuju se za najbliži sledeći strukturni otpor/podršku (`>= 0.85×ATR`), uz prikaz distance u `%` i `×ATR` jedinicama; verovatnoća swing ciljeva se ne izmišlja (`Nije procenjena`).
- **Razdvojene Strategije A i B (`Pullback` vs `Breakout`) & 25% Exposure Cap**:
  - **Strategija A (Pullback)** i **Strategija B (Breakout / Breakdown, uz `RVOL >= 1.25x`)** imaju potpuno nezavisne `entry` zone, `stop_loss`, `target_1/2` i kalkulaciju veličine pozicije.
  - **Pozicioniranje (`calcStrategyPositionSizing`)**: `Final Notional Exposure = MIN(Risk-Based veličina, 25% Exposure Cap)`, uz prikaz **planiranog rizika do Stop-Loss nivoa** (`effectiveRiskPct = cappedPositionSizePct × stopDistancePct / 100`) i eksplicitno upozorenje na overnight/weekend gap rizik i marginu za `SHORT`.
- **Pravila odluke (bez kontradikcija)**:
  - `Market Outlook` (`BULLISH | NEUTRAL | BEARISH`), `Trade Action` (`BUY | WAIT | HOLD | REDUCE | SELL`) i `Setup Status` (`CONFIRMED | CONDITIONAL | INVALIDATED | INSUFFICIENT_DATA`) su strogo razdvojeni.
  - `BUY` ili `SELL` se izdaju samo kada su ispunjeni svi uslovi i `R:R >= 1.5` bez `ENTRY_CAUTION` (`Setup Status = CONFIRMED`); u suprotnom sistem spušta akciju na `HOLD`, `WAIT` ili `REDUCE` (`CONDITIONAL`).

---

## 5. Statistički Forecast Engine v2 (`server/quant/forecastEngine.ts`)

Potpuno odvojen od Swing Target nivoa, **Forecast Engine v2** radi rolling out-of-sample evaluaciju na `200+` (`EXPERIMENTAL`) odnosno `500–750` (`FULL`) dnevnih opažanja (za stablecoine i tokenizovane RWA instrumente vraća `NOT_APPLICABLE`):

- **Nezavisan izbor Point i Interval modela**:
  - **Point model** (centralna procena za **3D, 7D i 14D** `trgovačke` ili `kalendarske` dane): poredi `RANDOM_WALK`, `EXPONENTIAL_SMOOTHING (SES α=0.25)` i `REGULARIZED_TREND_REGRESSION (Damped)` na osnovu istorijske `MAPE` greške (sa `0.02%` tie-break prednošću za `RANDOM_WALK`).
  - **Interval model** (kalibrisani **80% raspon `P10–P90`**): poredi **`ADAPTIVE_EWMA_CONFORMAL` (v2)** i **`STATIC_EMPIRICAL_CONFORMAL` (v1)** pomoću kalibraciono ponderisanog **Winkler Interval Score** kriterijuma na $\alpha = 0.20$.
- **EWMA Volatilnost + Kauzalna Konformalna Kalibracija**:
  - **Kauzalni EWMA ($\lambda = 0.94$)**: Meri dnevnu log-return volatilnost bez look-ahead curenja, stabilizovanu kroz kauzalni expanding odnos kratkoročne i dugoročne volatilnosti (`EWMA_SPOT_WEIGHT = 0.75`, `EWMA_RATIO_CAP = 1.65`).
  - **Strogi $h$-dnevni embargo (`realizedEnd = k - h`)**: U svakom koraku k, kvantili i ACI adaptacija vide isključivo već realizovane $h$-dnevne ishode.
  - **Simetrični ograničeni ACI + eksponencijalno prigušenje (`RECENCY_DECAY = 0.995`)**: Dinamički prilagođava nivo $\alpha_{\text{total}} \in [0.05, 0.215]$ (`ACI_GAMMA = 0.02`) uz finite-sample kvantilnu korekciju.
- **Metrike kvaliteta i upozorenja**:
  - Meri empirijsku pokrivenost (`empirical_coverage_pct`), **non-overlapping** pokrivenost po blokovima dužine $h$ (`non_overlapping_coverage_pct`), širinu intervala (`interval_width_pct`), **Winkler Score**, odstupanje od 80% (`coverage_error_pp`) i `ewma_horizon_vol_pct`.
  - Status kvaliteta: `CALIBRATED` (`75%–87%`), `WARNING` (izvan tog raspona; aktivira automatski **Forecast Calibration Warning** kada je pokrivenost $>5\text{ pp}$ ispod nominalnih $80\%$) ili `UNVALIDATED`.

---

## 6. Financial Intelligence Report v2.1 & Multi-Provider AI lanac

### Arhitektura izveštaja (`server/quant/reportBuilder.ts`)
Umesto prepuštanja celog Markdown teksta i odluka LLM-u:
1. **Deterministički sloj (`buildQuantitativeReport`)** uvek generiše kompletan **Financial Intelligence Report v2.1** (`0–5`, uključujući **Market Intelligence Summary**, razdvajanje `DATA / CALCULATED / INTERPRETATION`, **Forecast Engine v2** tabelu, tri odvojena horizonta u zaključku i nezavisne Stop-Loss nivoe za Strategiju A i B) na čistoj ekavici.
2. **Self-Check verifikacija (`validateReportConsistency`)**: Pre isporuke izveštaja izvršava 5 automatskih provera konzistentnosti (`Self-Check: PASS (5/5)`):
   1. Doslednost blizine podrške vs otpora u `×ATR` jedinicama.
   2. Prisutnost `Forecast Calibration Warning` upozorenja kada je pokrivenost `< 75%`.
   3. Matematička konzistentnost SEC formule neto duga (`Ukupan dug − Gotovina`) i eksplicitnih redova u bilansu.
   4. Poštovanje `25% Exposure Cap` limita i tačnosti efektivnog SL rizika (`effectiveRiskPct`).
   5. Navođenje nezavisnih Stop-Loss nivoa za Pullback i Breakout strategiju u Sekciji 5 (Konačni zaključak).
3. **Uski JSON AI sloj (`buildReportNarrativeEnrichmentMessages`)** poziva se opciono (kada postoje AI ključevi i podaci su validni) samo za strukturisano obogaćenje (`daily_driver_summary`, `anomaly_commentary`, `signal_conflict_synthesis`, `key_news_catalysts`), uz `sanitizeNarrativeEnrichment` i `normalizeEkavicaText`.

### Multi-Provider AI lanac (`server/ai/llmRouter.ts`)
`getProviderCandidates()` gradi prioritetni lanac iz `AI_PROVIDER_ORDER` / `ACTIVE_AI_PROVIDER` i dostupnih ključeva (podrazumevani redosled):
1. **Anthropic** (`ANTHROPIC_MODEL`, podrazumevano `claude-haiku-5-5` → `claude-sonnet-5-5` → `claude-haiku-4-5-20251001`, direktno na `/v1/messages`)
2. **OpenRouter** (`OPENROUTER_MODEL`, podrazumevano `nvidia/nemotron-3.5-super-vl:free` → `nvidia/nemotron-3.5-lightning:free` → `openrouter/free`, uz `reasoning: { enabled: false }` za JSON/chat pozive)
3. **Groq** (`GROQ_MODEL`, podrazumevano `openai/gpt-oss-120b` → `llama-3.3-70b-versatile`)
4. **NVIDIA NIM** (`NVIDIA_MODEL`, podrazumevano `nvidia/nemotron-3.5-super-vl-120b-a12b` → `nvidia/nemotron-3.5-lightning-30b-a3b` → `z-ai/glm-5.3-flash`)
5. **Google Gemini** (`GEMINI_MODEL`, podrazumevano `gemini-2.5-flash`)
6. **OpenAI** (`OPENAI_MODEL`, podrazumevano `gpt-4o-mini`)
7. **Z.AI** (`ZAI_MODEL`, podrazumevano `glm-4-flash`)
8. **LM Studio** (lokalni offline server na `LMSTUDIO_BASE_URL`)

Klijenti koriste `maxRetries: 0` i timeout `AI_REQUEST_TIMEOUT_MS` (podrazumevano `45000 ms` lokalno, `22000 ms` na Vercelu). Ako nijedan provajder nije podešen ili ne vrati validan JSON, `buildQuantitativeReport` automatski isporučuje kompletan izveštaj bez AI zavisnosti.

