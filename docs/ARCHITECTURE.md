# Arhitektura sistema — Market Pulse AI

Ovaj dokument opisuje internu arhitekturu aplikacije, modularnu organizaciju backend-a, tok podataka između klijenta i servera, način rada u lokalnom okruženju naspram Vercel serverless okruženja, šemu SQLite baze podataka i strategiju keširanja.

---

## 1. Pregled arhitekture

Aplikacija koristi jedinstveni **TypeScript / Node.js** kod za frontend i backend, sa zajedničkim Express ruterom (`server/apiApp.ts`) koji se montira na dva načina u zavisnosti od okruženja:

```text
+------------------------------------------------------------------------+
|                        React 19 SPA (Vite 8 + Tailwind v4)             |
|  App.tsx (Top Bar + Global Search + 3-Column Desktop / Mobile UI)      |
|  ├── Left:   SidebarWatchlist (Klase, Watchlist + Tracker sažetak)     |
|  ├── Center: DashboardTab | DetailsView (+ PriceChart) |               |
|  │           TrackerTab | ReportsTab | InstrumentPickerModal           |
|  └── Right:  ExplorePanel ("Istražite" kontekstualni AI kopilot)       |
|  └── Sync:   src/utils/localPersistence.ts (serverless fallback sync)  |
+------------------------------------+-----------------------------------+
                                     | fetch('/api/...')
                                     v
+------------------------------------------------------------------------+
|                  Express 5 API sloj (server/apiApp.ts)                 |
|     Lokalno (server.ts, port 3000)   |   Vercel (/api/index.ts)        |
+------------------+----------------------------------+------------------+
                   |                                  |
                   v                                  v
+------------------------------------+  +--------------------------------+
| server/store.ts                    |  | server/externalApis.ts (barrel)|
| - node:sqlite (DatabaseSync)       |  | ├── providers/                 |
|   data/market_pulse.db (lokalno)   |  | │   marketDataProvider.ts      |
|   /tmp/market_pulse.db (Vercel)    |  | │   newsAndSentiment.ts        |
| - Tabele: forecast_snapshots,      |  | ├── quant/                     |
|   analysis_reports,                |  | │   calculator.ts              |
|   watchlist_instruments            |  | │   reportBuilder.ts           |
| - In-memory TTL keševi:            |  | ├── ai/                        |
|   PriceHistory (12h)               |  | │   promptBuilder.ts           |
|   NewsSentiment (6h)               |  | │   llmRouter.ts               |
|   AssetIndicators (4h)             |  | └── services/                  |
+------------------------------------+  |     analysisOrchestrator.ts    |
                                        +----------------+---------------+
                                                         |
                                                         v
                                        CoinGecko · Binance Spot/L2/Futures
                                        Yahoo Finance (Chart/Search/RSS)
                                        Google News · CoinDesk · TheBlock
                                        CoinTelegraph · Polymarket · Alt.me
                                        OpenRouter / Groq / Gemini / OpenAI
```

---

## 2. Modularna organizacija backend-a (`server/`)

Backend je podeljen po jasnim domenskim celinama radi lakšeg održavanja i testiranja, dok `server/externalApis.ts` služi kao kompatibilni barrel re-export za `server/apiApp.ts`:

- **`server/types.ts`**: Zajednički TypeScript tipovi (`MarketAssetItem`, `SwingTradeSetup`, `OrderBookZones`, `BinanceFuturesMetrics`, `RelativeStrengthInfo`, `RssHeadlineItem`) i pomoćne funkcije za formatiranje i XML/RSS parsiranje.
- **`server/providers/marketDataProvider.ts`**: `CryptoDataProvider` i `MultiAssetDataProvider` — dohvatanje cena, 200D OHLCV istorije, globalnih tržišnih statistika, relativne snage (`30D RS`), objedinjene pretrage (`searchAssets`) i discovery režima (`trending`, `most_traded`, `movers`).
- **`server/providers/newsAndSentiment.ts`**: `PolymarketProvider`, `PremiumNewsProvider`, `getOrderBookZones` (Binance L2), `getBinanceFuturesMetrics` (Funding Rate & Open Interest) i `getNewsAndSentiment` (Google News + Yahoo Finance RSS sa detekcijom earnings prozora).
- **`server/quant/calculator.ts`**: Čista kvantitativna logika (`calcIndicators`, `computeFullIndicators`, `deriveMarketRegimeContext`, `calcSwingTradeSetup`, `reconcileForecastWithSetup`, `buildQuantitativeAnalysis`).
- **`server/quant/reportBuilder.ts`**: `buildQuantitativeReport` — deterministički generator kompletnog Markdown izveštaja (`0–5`) kada LLM provajderi nisu dostupni ili vrate nepotpun odgovor.
- **`server/ai/promptBuilder.ts`**: Dinamičke analitičke smernice po klasi imovine (`getAssetClassPromptGuidelines`), konstruktori promptova (`buildMarketAnalysisMessages`, `buildFinancialReportPrompts`) i validator kompletnosti izveštaja (`isCompleteReport`).
- **`server/ai/llmRouter.ts`**: Učitavanje `.env` konfiguracije, izbor i fallback lanac provajdera (`getProviderCandidates`), JSON/Chat pozivi i automatsko nastavljanje izveštaja (`callReportWithContinuations`).
- **`server/services/analysisOrchestrator.ts`**: `AIServiceProvider` i `FinancialAgentService` — spajaju tržišne podatke, kvantitativne oslonce i AI sintezu.
- **`server/tests/quantAndPrompts.test.ts`**: Deterministički unit testovi (`npm test`) za swing matematiku, meku invalidaciju, R:R ivice, detekciju režima i prompt/izveštaj pravila.

---

## 3. Dva režima izvršavanja (`server.ts` vs `api/index.ts`)

1. **Lokalni razvoj i klasični Node.js hosting (`server.ts`)**:
   - Učitava `.env` (`dotenv.config({ override: true })`) pre pokretanja API modula i podiže Express na `0.0.0.0:3000`.
   - Montira `apiRouter` na `/api`.
   - U dev režimu (`NODE_ENV !== 'production'`) pokreće Vite u `middlewareMode` (sa isključenim HMR WebSocket-om radi stabilnosti u iframe/proxy okruženjima).
   - U produkcijskom režimu servira statičke fajlove iz `dist/` sa SPA fallback-om ka `dist/index.html`.
2. **Vercel Serverless (`api/index.ts` + `vercel.json`)**:
   - `vercel.json` gradi frontend (`npm run build` -> `dist/`) i preusmerava sve `/api/(.*)` zahteve na serverless funkciju `/api/index`.
   - `api/index.ts` montira isti `apiRouter` i pod `/api` i pod `/` kako bi radio nezavisno od toga da li Vercel prosleđuje prefiks rute.

---

## 4. UI Arhitektura (Frontend komponente)

- **`src/App.tsx`**: Upravlja globalnim stanjem (`activeTab`, `selectedAssetType`, `selectedAsset`, `dashboardContext`, `trackerRefreshKey`, `watchlistRefreshKey`, `promptTrigger`), globalnom pretragom sa debounce-om (260 ms), sinhronizacijom sa `localStorage` pri startu ako backend nije perzistentan i responzivnim prelazom između trokolonskog desktop prikaza (`xl:flex`) i donje navigacije na mobilnim uređajima (`Tržište`, `Tracker`, `Istraži`, `Izveštaji`).
- **`src/components/DashboardTab.tsx`**: Prikazuje 4 globalne KPI kartice prilagođene klasi imovine, prilagođene + podrazumevane instrumente i dugme za otvaranje `InstrumentPickerModal`.
- **`src/components/InstrumentPickerModal.tsx`**: Modal za pretragu novih instrumenata, pregled tržišnih kategorija (`Trending`, `Najtrgovaniji`, `Najveći pokreti`) i dodavanje/uklanjanje instrumenata sa sopstvene watchlist-e.
- **`src/components/DetailsView.tsx`**: Glavni swing radni prostor za izabrani instrument. Sadrži baner za dnevni pokret, upozorenje za `Earnings prozor (<72h)`, režim trenda u zaglavlju, grafikon, 3 pod-taba (`Swing Pregled`, `Indikatori & L2`, `Vesti & Polymarket`) i kalkulator veličine pozicije.
- **`src/components/PriceChart.tsx`**: Prilagođeni SVG grafikon bez spoljnih biblioteka za crtanje. Automatski detektuje OHLC svećice, podržava liniju, `SMA(20)`, `Bollinger (2σ)`, histogram volumena, hover krstić sa tačnim vrednostima i isprekidane referentne linije za `Target 1` i `Stop-Loss`.
- **`src/components/ExplorePanel.tsx`**: Kontekstualni AI chat panel koji pri promeni instrumenta automatski učitava vesti sa linkovima i starošću objave, a pri slanju pitanja šalje i aktivni `asset_context` i opcionalni Tracker portfolio.
- **`src/components/TrackerTab.tsx`**: Povlači `/api/tracker/live`, prikazuje ukupni Win-Rate, prosečan usmereni prinos, status svake pozicije i mini 7D grafikone kretanja cene.
- **`src/components/ReportsTab.tsx`**: Omogućava pokretanje `FinancialAgentService` analize, čitanje sačuvanih izveštaja kroz `react-markdown` + `remark-gfm` i preuzimanje u `.md` ili `.json` formatu.
- **`src/utils/localPersistence.ts`**: Čuva lokalnu kopiju custom watchlist-e, Tracker snapshot-a i sačuvanih izveštaja u `localStorage` i automatski ih sinhronizuje sa backendom (`/api/watchlist/sync`, `/api/tracker/sync`, `/api/analysis/sync`) kada `storage.persistent === false` (Vercel).

---

## 5. Perzistencija podataka (`server/store.ts`)

Za čuvanje podataka koristi se ugrađeni **`node:sqlite`** (`DatabaseSync`) bez potrebe za C++ build alatima ili eksternim serverom baze.

- **Putanja baze**:
  - Ako je postavljen `SQLITE_DB_PATH`, koristi se ta putanja.
  - Na Vercelu (`process.env.VERCEL`), baza se automatski otvara u `/tmp/market_pulse.db` (ephemeralno po serverless instanci, dopunjeno klijentskom `localStorage` sinhronizacijom).
  - Lokalno se kreira trajna baza u `data/market_pulse.db` sa uključenim `PRAGMA journal_mode = WAL;`.
  - Ako SQLite nije dostupan u okruženju, sistem automatski prelazi na bezbedni in-memory fallback.

### Šema SQLite tabela

#### `forecast_snapshots`
Čuva praćene swing pozicije i zamrznute AI/kvantitativne ciljeve u trenutku dodavanja:

| Kolona | Tip | Opis |
| :--- | :--- | :--- |
| `id` | `INTEGER PRIMARY KEY` | Jedinstveni ID zapisa |
| `asset_id` | `TEXT` | Identifikator instrumenta (npr. `bitcoin`, `NVDA`, `GC=F`) |
| `asset_name` | `TEXT` | Puni naziv instrumenta |
| `ticker` | `TEXT` | Berzanski simbol |
| `asset_type` | `TEXT` | `crypto`, `stock`, `index` ili `commodity` |
| `current_price` | `REAL` | Ulazna cena u trenutku praćenja |
| `expected_price_7d` | `REAL` | Očekivana cena za 7 dana |
| `bull_case` | `REAL` | Bull scenario |
| `bear_case` | `REAL` | Bear scenario |
| `stop_loss` | `REAL` | Swing Stop-Loss nivo |
| `target_price` | `REAL` | Target 1 cena |
| `risk_reward` | `REAL` | Risk/Reward odnos (npr. `1.6`) |
| `stance` | `TEXT` | `LONG`, `SHORT`, `BULLISH`, `BEARISH`, `NEUTRAL` |
| `model_confidence` | `REAL` | Pouzdanost procene (0–100) |
| `tracked_at` | `TEXT` | UTC timestamp (`YYYY-MM-DD HH:MM`) |

#### `analysis_reports`
Čuva kompletne generisane izveštaje:

| Kolona | Tip | Opis |
| :--- | :--- | :--- |
| `id` | `INTEGER PRIMARY KEY` | Jedinstveni ID izveštaja |
| `instrument_name` | `TEXT` | Naziv instrumenta |
| `asset_type` | `TEXT` | Klasa instrumenta |
| `ticker` | `TEXT` | Simbol |
| `current_price` | `REAL` | Cena u trenutku analize |
| `report_text` | `TEXT` | Kompletan Markdown tekst izveštaja |
| `ai_provider` | `TEXT` | Korišćeni provajder (`openrouter (model)`, `groq`, `quantitative-engine` itd.) |
| `created_at` | `TEXT` | UTC timestamp |

#### `watchlist_instruments`
Čuva korisnički dodate instrumente po klasi imovine:

| Kolona | Tip | Opis |
| :--- | :--- | :--- |
| `id` | `INTEGER PRIMARY KEY` | Jedinstveni ID zapisa |
| `asset_id` | `TEXT` | Identifikator instrumenta |
| `asset_name` | `TEXT` | Naziv instrumenta |
| `ticker` | `TEXT` | Berzanski simbol |
| `asset_type` | `TEXT` | `crypto`, `stock`, `index` ili `commodity` |
| `icon` | `TEXT` | URL ili emoji ikona |
| `added_at` | `TEXT` | UTC timestamp (`UNIQUE(asset_id, asset_type)`) |

---

## 6. Strategija keširanja (dva nivoa)

Radi zaštite od rate-limit ograničenja javnih API-ja i brzog odziva korisničkog interfejsa, podaci se keširaju kroz `SmartCache` (`server/cacheManager.ts`) i vremenske mape u `server/store.ts`:

| Ključ / Servis | TTL | Šta čuva |
| :--- | :--- | :--- |
| `global_stats_{type}` | 60s | Globalne tržišne metrike |
| `top_assets_{type}_{limit}_v{rev}` | 60s | Lista top instrumenata + custom watchlist |
| `live_px_{type}_{id}` | 60s | Živa cena za Tracker live evaluaciju |
| `l2_zones_v1_{symbol}` | 60s | Kumulativna Binance L2 dubina i zidovi |
| `futures_v1_{symbol}` | 120s | Binance Futures Funding Rate i Open Interest |
| `discover_{type}_{mode}` | 120s | Discovery lista (`trending`, `most_traded`, `movers`) |
| `search_{filter}_{query}` | 120s | Rezultati globalne ili filtrirane pretrage |
| `telemetry_{type}_{id}` | 300s (5m) | Kompletni telemetrijski objekat za instrument |
| `ai_{md5(name+roundedPrice)}` | 420s (7m) | AI swing analiza (cena zaokružena na 2 značajne cifre radi stabilnosti keša) |
| `run_{TICKER}_{type}` | 900s (15m) | Generisani izveštaj Financial Agent-a |
| `bench_ret_btc_30d` / `bench_ret_sp500_30d` | 1h | 30D prinos benchmarka za Relativnu snagu |
| `poly_struct_v2_{type}_{asset}_{ticker}` | 3h | Filtrirane Polymarket opklade |
| `news_v6_{type}_{ticker}` | 4h | Agregirani, deduplirani i težinski ocenjeni RSS naslovi |
| `PriceHistoryCacheService` | 12h | Istorijske serije cena (`7`, `30`, `90`, `200` dana) |

Na klijentskoj strani (`src/utils/localPersistence.ts`), `DetailsView` dodatno drži **7-minutni keš** (memorija + `sessionStorage`) za već otvorene instrumente (grafikon, telemetrija, vesti i AI swing analiza), tako da povratak na instrument bude trenutan, dok dugme **Osveži sveže** zaobilazi oba keša i upisuje sveže podatke.
