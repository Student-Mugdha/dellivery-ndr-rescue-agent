# Interview and Evaluator Questions

## Why this architecture?

It separates HTTP integration, conversation state, deterministic intent processing, and database persistence.

## How does intent detection work?

The agent normalizes customer text and applies keyword/phrase rules. It does not use an LLM.

## How does language detection work?

It recognizes Devanagari, Tamil, Hinglish keywords, and defaults to English.

## How is TMS integrated?

The backend uses documented endpoints with Bearer authorization and documented request bodies.

## How are duplicate writes prevented?

SQLite records a stable Idempotency-Key derived from operation, AWB, and request hash. Completed responses are reused.

## How are failures handled?

The TMS client retries bounded 429/5xx/timeouts and does not report an uncertain write as successful.

## How does operations escalation work?

Angry intent or a second no-response state creates a human takeover record and closes the automated conversation.

## Current limitations

Rule coverage, in-memory API-key session map, and sandbox response-loss assumptions require further production validation.

## How would this scale?

Use a managed database, queue workers, encrypted key storage or server-side credentials, distributed idempotency records, monitoring, and expanded language models.
