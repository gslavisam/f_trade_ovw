# Arhitektura sistema — Market Pulse AI

Ovaj dokument opisuje internu arhitekturu aplikacije, tok podataka između klijenta i servera, način rada u lokalnom okruženju naspram Vercel serverless okruženja, šemu SQLite baze podataka i strategiju keširanja.

---

## 1. Pregled arhitekture

Aplikacija koristi jedinstveni **TypeScript / Node.js** kod za frontend i backend, sa zajedničkim Express ruterom (`server/apiApp.ts`) koji se montira na dva načina u zavisnosti od okruženja:

```text
+-------------------------------------------------------------------+
|                     React 19 SPA (Vite 8 + Tailwind v4)           |
|  App.tsx (Top Bar + Global Search + 3-Column Desktop / Mobile UI) |
|  ├── Left:   SidebarWatchlist (Klase imovine + Tracker sažetak)   |
|  ├── Center: DashboardTab | DetailsView (+ PriceChart) |          |
|  │           TrackerTab | ReportsTab                              |
|  └── Right:  ExplorePanel ("Istražite" kontekstualni AI kopilot)  |
+---------------------------------+---------------------------------+
                                  | fetch('/api/...')
                                  v
+-------------------------------------------------------------------+
|                  Express 5 API sloj (server/apiApp.ts)            |
|  Lokalno (server.ts, port 3000)   |   Vercel (/api/index.ts)      |
+-----------------+----------------------------------+--------------+
                  |                                  |
                  v                                  v
+---------------------------------+   +-----------------------------+
| server/store.ts                 |   | server/externalApis.ts      |
| - node:sqlite (DatabaseSync)    |   | - CryptoDataProvider        |
|   data/market_pulse.db (lokalno)|   | - MultiAssetDataProvider    |
|   /tmp/market_pulse.db (Vercel) |   | - PolymarketProvider        |
| - In-memory TTL keševi:         |   | - PremiumNewsProvider       |
|   PriceHistory (12h)            |   | - AIServiceProvider         |
|   NewsSentiment (6h)            |   | - FinancialAgentService     |
|   AssetIndicators (4h)          |   +--------------+--------------+
+---------------------------------+                  |
                                                     v
                                    CoinGecko · Binance Spot/L2/Futures
                                    Yahoo Finance (Chart/Search/RSS)
                                    Google News · CoinDesk · TheBlock
                                    CoinTelegraph · Polymarket · Alt.me
                                    OpenRouter / Groq / Gemini / OpenAI
```

---

## 2. Dva režima izvršavanja (`server.ts` vs `api/index.ts`)

1. **Lokalni razvoj i klasični Node.js hosting (`server.ts`)**:
   - Pokreće Express na `0.0.0.0:3000`.
   - Montira `apiRouter` na `/api`.
   - U dev režimu (`NODE_ENV !== 'production'`) pokreće Vite u `middlewareMode` (sa isključenim HMR WebSocket-om radi stabilnosti u iframe/proxy okruženjima).
   - U produkcijskom režimu servira statičke fajlove iz `dist/` sa SPA fallback-om ka `dist/index.html`.
2. **Vercel Serverless (`api/index.ts` + `vercel.json`)**:
   - `vercel.json` gradi frontend (`npm run build` -> `dist/`) i preusmerava sve `/api/(.*)` zahteve na serverless funkciju `/api/index`.
   - `api/index.ts` montira isti `apiRouter` i pod `/api` i pod `/` kako bi radio nezavisno od toga da li Vercel prosleđuje prefiks rute.

---

## 3. UI Arhitektura (Frontend komponente)

- **`src/App.tsx`**: Upravlja globalnim stanjem (`activeTab`, `selectedAssetType`, `selectedAsset`, `dashboardContext`, `trackerRefreshKey`, `promptTrigger`), globalnom pretragom sa debounce-om (260 ms) i responzivnim prelazom između trokolonskog desktop prikaza (`xl:flex`) i donje navigacije na mobilnim uređajima (`Tržište`, `Tracker`, `Istraži`, `Izveštaji`).
- **`src/components/DashboardTab.tsx`**: Prikazuje 4 globalne KPI kartice prilagođene klasi imovine i tabelu top instrumenata sa sortiranjem po važnosti/volumenu.
- **`src/components/DetailsView.tsx`**: Glavni swing radni prostor za izabrani instrument. Sadrži baner za dnevni pokret, upozorenje za `Earnings prozor (<72h)`, režim trenda u zaglavlju, grafikon, 3 pod-taba (`Swing Pregled`, `Indikatori & L2`, `Vesti & Polymarket`) i kalkulator veličine pozicije.
- **`src/components/PriceChart.tsx`**: Prilagođeni SVG grafikon bez teških spoljnih biblioteka za crtanje. Automatski detektuje OHLC svećice, podržava liniju, `SMA(20)`, `Bollinger (2σ)`, histogram volumena, hover krstić sa tačnim vrednostima i isprekidane referentne linije za `Target 1` i `Stop-Loss`.
- **`src/components/ExplorePanel.tsx`**: Kontekstualni AI chat panel koji pri promeni instrumenta automatski učitava vesti sa linkovima i starošću objave, a pri slanju pitanja šalje i aktivni `asset_context` i opcionalni Tracker portfolio.
- **`src/components/TrackerTab.tsx`**: Povlači `/api/tracker/live`, prikazuje ukupni Win-Rate, prosečan usmereni prinos, status svake pozicije i mini 7D grafikone kretanja cene.
- **`src/components/ReportsTab.tsx`**: Omogućava pokretanje `FinancialAgentService` analize, čitanje sačuvanih izveštaja kroz `react-markdown` + `remark-gfm` i preuzimanje u `.md` ili `.json` formatu.

---

## 4. Perzistencija podataka (`server/store.ts`)

Za čuvanje podataka koristi se ugrađeni **`node:sqlite`** (`DatabaseSync`) bez potrebe za C++ build alatima ili eksternim serverom baze.

- **Putanja baze**:
  - Ako je postavljen `SQLITE_DB_PATH`, koristi se ta putanja.
  - Na Vercelu (`process.env.VERCEL`), baza se automatski otvara u `/tmp/market_pulse.db` (ephemeralno po serverless instanci).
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
| `ai_provider` | `TEXT` | Korišćeni provajder (`openrouter`, `groq`, `gemini`, `quantitative-engine` itd.) |
| `created_at` | `TEXT` | UTC timestamp |

---

## 5. Strategija keširanja (dva nivoa)

Radi zaštite od rate-limit ograničenja javnih API-ja i brzog odziva korisničkog interfejsa, podaci se keširaju kroz `SmartCache` (`server/cacheManager.ts`) i vremenske mape u `server/store.ts`:

| Ključ / Servis | TTL | Šta čuva |
| :--- | :--- | :--- |
| `global_stats_{type}` | 60s | Globalne tržišne metrike |
| `top_assets_{type}_{limit}` | 60s | Lista top instrumenata po klasi |
| `live_px_{type}_{id}` | 60s | Živa cena za Tracker v2 evaluaciju |
| `l2_zones_v1_{symbol}` | 60s | Kumulativna Binance L2 dubina i zidovi |
| `futures_v1_{symbol}` | 120s | Binance Futures Funding Rate i Open Interest |
| `search_{query}` | 120s | Rezultati globalne pretrage |
| `telemetry_{type}_{id}` | 300s (5m) | Kompletni telemetrijski objekat za instrument |
| `ai_{md5(name+roundedPrice)}` | 420s (7m) | AI swing analiza (cena zaokružena na 2 značajne cifre radi stabilnosti keša) |
| `run_{TICKER}_{type}` | 900s (15m) | Generisani izveštaj Financial Agent-a |
| `bench_ret_btc_30d` / `bench_ret_sp500_30d` | 1h | 30D prinos benchmarka za Relativnu snagu |
| `poly_struct_{asset}` | 3h | Filtrirane Polymarket opklade |
| `news_v3_{type}_{ticker}` | 4h | Agregirani, deduplirani i težinski ocenjeni RSS naslovi |
| `PriceHistoryCacheService` | 12h | Istorijske serije cena (`7`, `30`, `90` dana) |
