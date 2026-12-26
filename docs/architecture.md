# Architecture

The frontend calls Express API routes. Routes synchronize TMS shipment data, execute rule-based conversation transitions, and persist state in SQLite. TMS writes use documented endpoints and stable Idempotency-Key values.

Main modules:

- `backend/routes.js`: HTTP orchestration.
- `backend/conversationAgent.js`: language, intent, date, slot, and address parsing.
- `backend/tmsClient.js`: HTTP, timeout, retry, rate-limit, and pagination behavior.
- `backend/database.js`: SQLite initialization and migrations.
- `backend/reminderScheduler.js`: persisted reminder and escalation jobs.
- `backend/brandPolicy.js`: backend-enforced brand policy.
- `backend/piiRedaction.js`: reusable sensitive-data redaction.
- `backend/voiceProvider.js`: simulated or future voice provider adapter.
