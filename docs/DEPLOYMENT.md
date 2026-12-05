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
| `npm run build` | Kompajlira frontend produkcioni bundle u `dist/` |
| `npm start` | Pokreće produkcioni server (`node server.ts`; koristi se na Node >= 22 sa TS stripping podrškom ili `NODE_ENV=production`) |

> **Napomena za `npm start` u produkciji:** Pre pokretanja `npm start`, obavezno izvršite `npm run build` i postavite `NODE_ENV=production` kako bi Express servirao optimizovani `dist/` umesto Vite dev middleware-a.

---

## 3. Promenljive okruženja (`.env`)

Aplikacija radi potpuno funkcionalno i **bez ijednog API ključa** zahvaljujući ugrađenom kvantitativnom enginu. Za generativnu narativnu AI sintezu dodajte jedan ili više ključeva u `.env`:

```env
# Opciono forsiranje primarnog provajdera:
# openrouter | groq | gemini | openai | zai | lmstudio
ACTIVE_AI_PROVIDER=openrouter

# Besplatni i komercijalni cloud provajderi
OPENROUTER_API_KEY=
GROQ_API_KEY=
GROQ_MODEL=groq/compound
GEMINI_API_KEY=
OPENAI_API_KEY=
ZAI_API_KEY=

# Lokalni offline LLM (LM Studio)
LMSTUDIO_BASE_URL=http://127.0.0.1:1234/v1
LMSTUDIO_MODEL=local-model
LMSTUDIO_API_KEY=lm-studio

# Opciona prilagođena putanja za SQLite bazu (podrazumevano data/market_pulse.db)
# SQLITE_DB_PATH=/putanja/do/baze/market_pulse.db
```

### Kako radi izbor AI provajdera
1. Ako je podešen `ACTIVE_AI_PROVIDER` i ima validan ključ, on se pokušava prvi.
2. Zatim sistem automatski prolazi kroz preostale konfigurisane provajdere sledećim redosledom: `openrouter → groq → gemini → openai → zai → lmstudio`.
3. Za `openrouter`, automatski isprobava modele: `openrouter/free` → `meta-llama/llama-3-8b-instruct:free` → `google/gemma-2-9b-it:free`.
4. Ako nijedan model nije dostupan ili vrati grešku/limit, zahtev se ne prekida već prelazi na determinističku kvantitativnu analizu iz živih brojeva.

---

## 4. Deploy na Vercel

Projekat je već konfigurisan za **Vercel** putem fajlova `vercel.json` i `api/index.ts`.

1. Povežite GitHub repozitorijum sa Vercel projektom.
2. U Vercel **Project Settings → General** proverite da je **Node.js Version** podešen na **22.x**.
3. U **Project Settings → Environment Variables** dodajte željene AI ključeve (`OPENROUTER_API_KEY`, `GROQ_API_KEY`, `GEMINI_API_KEY` itd., po potrebi `ACTIVE_AI_PROVIDER`).
4. Kliknite **Deploy** (Vercel automatski koristi `npm run build` i `dist/`, dok `/api/(.*)` rutira na `api/index.ts`).

### Napomena za SQLite na Vercelu
Na Vercel Serverless funkcijama fajl sistem je read-only osim `/tmp` direktorijuma. Kada je detektovan `process.env.VERCEL`, aplikacija automatski smešta bazu u `/tmp/market_pulse.db`.
- **Prednost**: Radi odmah bez dodatnog konfigurisanja eksternog DB servera.
- **Ograničenje**: Podaci u `/tmp` nisu trajni između hladnih startova (cold starts) serverless funkcija; za trajno čuvanje Trackera i Izveštaja na Vercelu preporučuje se lokalni/VPS Node.js server ili naknadno povezivanje eksterne baze (npr. Turso/LibSQL ili PostgreSQL).
