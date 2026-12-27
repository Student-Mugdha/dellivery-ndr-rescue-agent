# Architecture

## Runtime

- The React/Vite application in `frontend/` provides the chat workspace and operator dashboard. API requests use `VITE_API_BASE_URL`.
- The Express application starts in `backend/server.js`. It initializes SQLite, serves `/health`, mounts the API under `/api`, and starts the reminder and NDR outreach workers.
- SQLite stores shipments, conversations, messages, opt-outs, reminders, timeline events, and idempotency records. The default database file is `backend/dellivery.db`; `DELLIVERY_DB_PATH` can override it.

## NDR and conversation flow

1. The outreach worker polls all pages of open NDRs every five minutes through `tmsClient.listAllNdr()`.
2. It skips NDRs with an existing conversation or an opted-out customer, synchronizes the shipment, and creates a conversation through `conversationService`.
3. The customer chat handlers use `conversationAgent` to classify replies, collect details, and request confirmation before supported TMS writes.
4. TMS calls use `TMS_API_KEY`, a process-wide limit capped at 30 requests per minute, retries, and idempotency keys for writes. The reminder worker schedules at most the existing reminder flow and avoids opted-out customers.

The repository does not include an SMS, WhatsApp, or other outbound messaging provider. The outreach worker creates the local conversation; it does not deliver an opening message to a customer.

## API access

- `/health` is public.
- Dashboard and operator APIs currently have no authentication; restrict network access until authentication is added.
- CORS allows the configured `FRONTEND_URL`.
- `POST /api/eval/conversations` and `POST /api/eval/conversations/:id/messages` retain their paths and response behavior when `ENABLE_EVAL_HOOKS=true`; otherwise they return 404.

## Evaluation

`backend/evaluation/evaluate.js` runs the conversation routes against an isolated SQLite database and mocks TMS calls. It writes JSON and Markdown reports under `backend/evaluation/`; the results are not a live-TMS integration test.
