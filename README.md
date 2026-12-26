# Dellivery AI NDR Rescue Agent

Dellivery AI is a rule-based NDR rescue application for the India AI Open FDE assignment. It combines a React operations/chat frontend, an Express backend, SQLite persistence, and the Dellivery TMS sandbox.

## Problem statement

Non-delivery reports create repeated manual calls and inconsistent customer follow-up. The system collects a customer response, validates delivery preferences, and performs documented TMS write-backs.

## Features

- English, Hindi, Hinglish, and Tamil intent/language handling
- Reattempt scheduling
- Address correction and pincode serviceability checks
- COD to prepaid conversion
- RTO confirmation
- STOP/opt-out handling
- Human takeover and operations escalation
- SQLite conversation and idempotency persistence
- Customer chat and operations dashboard

## Technology stack

- React 18 and Vite
- Node.js and Express
- SQLite
- Dellivery TMS sandbox REST API

## Architecture

See [Architecture documentation](docs/architecture.md) for system diagrams, database relationships, conversation flow, TMS integration, deployment considerations, and known limitations.

```text
React frontend
  -> Express evaluation and dashboard APIs
  -> Rule-based conversation agent
  -> SQLite state/history/idempotency
  -> Dellivery TMS API
```

## Project structure

```text
backend/
  routes.js
  tmsClient.js
  database.js
  conversationAgent.js
  test/
frontend/
  src/components/
  src/App.jsx
```

## Backend setup

```powershell
cd C:\Users\91786\Desktop\Dellivery-AI\backend
Copy-Item .env.example .env
npm install
npm start
```

Set `TMS_BASE_URL` and `TMS_API_KEY` in `.env`. Never commit `.env`.

## Frontend setup

```powershell
cd C:\Users\91786\Desktop\Dellivery-AI\frontend
Copy-Item .env.example .env
npm install
npm run dev
```

## API endpoints

### Evaluation

```text
POST /api/eval/conversations
Body: {"awb":"...","tms_api_key":"..."}
Response: {"conversation_id":"...","messages":[{"text":"..."}]}

POST /api/eval/conversations/:id/messages
Body: {"text":"..."}
Response: {"messages":[{"text":"..."}]}
```

### Supporting endpoints

```text
GET /health
GET /api/ndr?page=1
GET /api/shipments/:awb
GET /api/pincodes/:pincode
GET /api/dashboard/overview
GET /api/conversations
GET /api/conversations/:id
```

## Application usage

1. Start backend and frontend.
2. Open the frontend.
3. Enter a sandbox AWB and API key in the chat panel.
4. Use the customer message interface to create a reattempt, address update, prepaid conversion, RTO, opt-out, or escalation.
5. Open Operations to inspect local conversation status and details.

## Known limitations

- Conversation handling is rule-based, not an LLM.
- Hindi and Tamil phrase coverage depends on keyword rules.
- A supplied API key is held only in server memory for the active process.
- External TMS response-loss deduplication depends on TMS Idempotency-Key support.
- The operations dashboard reflects local SQLite state plus TMS actions.

## New environment variables

- `TMS_RATE_LIMIT_PER_MINUTE`: TMS request limit, default `30`.
- `REMINDER_DELAY_MINUTES`: reminder delay, default `120`.
- `REMINDER_ESCALATION_DELAY_MINUTES`: escalation delay after reminder, default `120`.
- `REMINDER_WORKER_INTERVAL_MS`: reminder worker polling interval.
- `VOICE_CALLS_ENABLED`: set `true` only after a real provider is implemented.
- `VITE_API_BASE_URL`: frontend backend URL.
- `CONVERSATION_EXPIRY_HOURS`: inactive-conversation expiry threshold, default `24`.

## Evaluation

```powershell
cd C:\Users\91786\Desktop\Dellivery-AI\backend
npm run evaluate
```

## GitHub preparation

The repository should be reviewed before committing. Do not publish or push until explicit approval is given.

```powershell
cd C:\Users\91786\Desktop\Dellivery-AI
git init
git status
git add README.md TECHNICAL_WALKTHROUGH.md PRESENTATION_SCRIPT.md INTERVIEW_QUESTIONS.md backend frontend .gitignore
git status
git diff --cached --stat
```
