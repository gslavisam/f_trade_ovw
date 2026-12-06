# Instalacija, konfiguracija i Deployment vodič

---

## 1. Preduslovi

- **Node.js v22.0.0+** (obavezan zbog nativnog modula `node:sqlite`)
- **npm** (ili kompatibilni paket menadžer)

Provera verzije Node.js-a:
```bash
node -v
```

---

## 2. Lokalno pokretanje

```bash
# Kloniranje i instalacija
npm install

# Kreiranje lokalnog .env fajla
cp .env.example .env

# Pokretanje dev servera (Express API + Vite SPA na http://localhost:3000)
npm run dev
```

### Dostupne npm skripte (`package.json`)

| Komanda | Svrha |
| :--- | :--- |
| `npm run dev` | Pokreće `tsx server.ts` na portu `3000` (API + Vite middleware) |
| `npm run lint` | Pokreće TypeScript proveru (`tsc --noEmit`) |
| `npm test` | Pokreće unit testove (`tsx --test server/tests/*.test.ts`) |
| `npm run build` | Kompajlira frontend produkcioni bundle u `dist/` |
| `npm start` | Pokreće produkcioni server (`node server.ts`; koristi se na Node >= 22 uz `NODE_ENV=production`) |

> **Napomena za `npm start` u produkciji:** Pre pokretanja `npm start`, obavezno izvršite `npm run build` i postavite `NODE_ENV=production` kako bi Express servirao optimizovani `dist/` umesto Vite dev middleware-a.

---

## 3. Promenljive okruženja (`.env`)

Aplikacija radi potpuno funkcionalno i **bez ijednog API ključa** zahvaljujući ugrađenom kvantitativnom enginu. Za generativnu narativnu AI sintezu dodajte jedan ili više ključeva u `.env` (`server.ts` i `server/ai/llmRouter.ts` automatski učitavaju `.env` sa `override: true`):

```env
# Opciono forsiranje primarnog provajdera:
# openrouter | groq | gemini | openai | zai | lmstudio
ACTIVE_AI_PROVIDER=

# Besplatni i komercijalni cloud provajderi
OPENROUTER_API_KEY=
# Opciono: zarezom odvojena lista modela (podrazumevano ernie -> nemotron -> openrouter/free)
OPENROUTER_MODEL=
GROQ_API_KEY=
GROQ_MODEL=
GEMINI_API_KEY=
OPENAI_API_KEY=
ZAI_API_KEY=

# Lokalni offline LLM (LM Studio)
LMSTUDIO_BASE_URL=
LMSTUDIO_MODEL=
LMSTUDIO_API_KEY=

# Opciono: timeout za LLM pozive u milisekundama (min 3000; podrazumevano 35000 lokalno / 22000 na Vercelu)
# AI_REQUEST_TIMEOUT_MS=35000

# Opciona prilagođena putanja za SQLite bazu (podrazumevano data/market_pulse.db)
# SQLITE_DB_PATH=/putanja/do/baze/market_pulse.db
```

### Kako radi izbor AI provajdera
1. Ako je podešen `ACTIVE_AI_PROVIDER` i ima validan ključ, on se pokušava prvi.
2. Zatim sistem automatski prolazi kroz preostale konfigurisane provajdere sledećim redosledom: `openrouter → groq → gemini → openai → zai → lmstudio`.
3. Za `openrouter`, ako nije zadat `OPENROUTER_MODEL`, automatski isprobava modele: `baidu/ernie-5.5-flash-preview:free` → `nvidia/nemotron-3.5-super-vl:free` → `openrouter/free` (uz `reasoning: { effort: 'low' }` i `maxRetries: 0`). Za `groq`, podrazumevani model je `groq/compound` (npr. može se postaviti `openai/gpt-oss-120b`).
4. Svaki izveštaj prolazi proveru kompletnosti (`isCompleteReport` — sekcije `0–5` i `Konačni zaključak`). Ako nijedan model nije dostupan, vrati grešku/timeout ili prekine izveštaj na pola, zahtev se ne prekida već prelazi na sledećeg kandidata ili na deterministički kvantitativni generator (`buildQuantitativeReport`).

---

## 4. Deploy na Vercel

Projekat je već konfigurisan za **Vercel** putem fajlova `vercel.json` i `api/index.ts`.

1. Povežite GitHub repozitorijum sa Vercel projektom.
2. U Vercel **Project Settings → General** proverite da je **Node.js Version** podešen na **22.x**.
3. U **Project Settings → Environment Variables** dodajte željene AI ključeve (`OPENROUTER_API_KEY`, `GROQ_API_KEY`, `GEMINI_API_KEY` itd., po potrebi `ACTIVE_AI_PROVIDER`, `OPENROUTER_MODEL`, `GROQ_MODEL`).
4. Kliknite **Deploy** (Vercel automatski koristi `npm run build` i `dist/`, dok `/api/(.*)` rutira na `api/index.ts`).

### Napomena za SQLite i `localStorage` sync na Vercelu
Na Vercel Serverless funkcijama fajl sistem je read-only osim `/tmp` direktorijuma. Kada je detektovan `process.env.VERCEL`, aplikacija automatski smešta bazu u `/tmp/market_pulse.db` (`storage.persistent = false`).
- **Prednost**: Radi odmah bez dodatnog konfigurisanja eksternog DB servera, a frontend preko `src/utils/localPersistence.ts` automatski čuva kopiju watchlist-e, Tracker pozicija i izveštaja u pregledaču i sinhronizuje ih sa serverless instancom putem `/api/*/sync` ruta.
- **Ograničenje**: Stanje u `/tmp` pripada jednoj instanci i pregledaču; za deljenu trajnu bazu između više uređaja preporučuje se VPS Node.js server (`npm run build && NODE_ENV=production npm start`) ili naknadno povezivanje eksterne baze.
