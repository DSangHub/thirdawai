# thirdawai.com

**Eat what you want with smaller portions. Take a third away at the kitchen — save tomorrow's lunch, don't throw it away.**

`thirdawai.com` is a full-stack Node.js + Express + SQLite web app featuring:

- **Backend User Accounts & Profiles**: Secure email/password authentication (`scrypt` + salted hashes, `HttpOnly` opaque DB sessions) with age, height, approximate weight, goal weight, activity level, pace, and live **USDA 2020–2025 Dietary Guidelines** targets.
- **Health Q&A Intake & Coach Chat**: Persistent 9-question health intake (goals, GLP-1/yo-yo history, dining-out frequency, dietary style, sodium/sugar/cholesterol focus, allergies, favorite foods) plus an **Ask Health Q&A Coach** chat powered by Gemini AI grounded in the user's real logged meals.
- **Server-Side Gemini API Key (`GEMINI_API_KEY`)**: All meal-photo vision analysis (`/api/analyze-meal`), Health Q&A coaching (`/api/health-qna/ask`), and meal planning (`/api/meal-plan`) run through the backend proxy so your key stays strictly in `.env` — never exposed to browser code. Includes an automatic local USDA fallback engine when `GEMINI_API_KEY` is not yet configured.
- **Eateries Join Portal & Simplified Order + `awai` Option**:
  - **Diners** browse partner eateries (`Osteria Verde`, `Harbor & Grain`, `Bramble & Bun`, and any newly joined restaurant), view USDA calories/macros, and order with one tap **`1/3 Awai`** or **`1/2 Awai`** so the kitchen pre-boxes tomorrow's lunch automatically — no awkward mid-meal box request. Orders auto-sync into today's meal log and Tomorrow's Lunchbox when signed in.
  - **Eateries** register in **Eateries Join**, add/edit menu dishes, toggle the **`awai` option** ON/OFF per dish, set default split (`1/3` or `1/2`), advertise perks (e.g., *Free eco-box + \$1 off*), and manage live kitchen prep tickets (`new` → `prepping` → `ready` → `completed`).

## Demo Accounts (Seeded Automatically)

| Role | Email | Password | What's Pre-Loaded |
|------|-------|----------|-------------------|
| Diner | `alex@thirdawai.com` | `thirdawai123` | Profile, Health Q&A, 7-day meal log, saved lunchbox item, weight trend |
| Eatery Partner | `chef@osteriaverde.com` | `kitchen123` | Owns **Osteria Verde** with menu manager & incoming `order + awai` tickets |

## Quick Start

Requires **Node.js 22+** (uses built-in `node:sqlite`, zero native build tools needed).

```bash
npm install
cp .env.example .env
# Add your Gemini API key inside .env:
# GEMINI_API_KEY=AIza...
npm start
```

Open `http://localhost:3000`.

### Environment Variables

| Variable | Default | Purpose |
|----------|---------|---------|
| `PORT` | `3000` | HTTP port |
| `NODE_ENV` | `development` | Set `production` for `Secure` cookies behind HTTPS |
| `GEMINI_API_KEY` | *(empty)* | Server-side Gemini API key (`gemini-2.5-flash`) |
| `GEMINI_MODEL` | `gemini-2.5-flash` | Optional model override |
| `DB_PATH` | `./data/thirdawai.db` | SQLite database file path |

## Docker Deployment

```bash
docker build -t thirdawai .
docker run -p 3000:3000 -e GEMINI_API_KEY=your_key -v $(pwd)/data:/app/data thirdawai
```

Compatible with Railway, Render, Fly.io, Google Cloud Run, or any Node 22 host.

> **Disclaimer**: thirdawai provides educational nutrition and portion-pacing guidance informed by the USDA 2020–2025 Dietary Guidelines. It is not medical advice.
