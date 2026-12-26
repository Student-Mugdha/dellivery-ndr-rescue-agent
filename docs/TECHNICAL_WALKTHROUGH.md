# Dellivery AI Technical Walkthrough

## Presentation

Start with the NDR problem: failed deliveries, manual calls, RTO cost, and inconsistent follow-up.

## Architecture

The React frontend sends customer requests to Express. Express synchronizes TMS shipment data, stores conversation state in SQLite, and uses deterministic language/intent rules. TMS writes use timeouts, retries, rate limiting, and Idempotency-Key records.

## End-to-end flow

1. Enter an AWB and TMS key.
2. Backend fetches and synchronizes the shipment.
3. Agent asks for missing delivery information.
4. Customer confirms the action.
5. Backend writes to TMS only after confirmation.
6. Operations sees conversation state, timeline, metrics, and human takeover status.

## Conversation lifecycle

Conversations move among active, awaiting_customer, human_takeover, resolved, opted_out, and expired states. TMS failures do not intentionally close active conversations.

## Database

SQLite stores shipments, conversations, messages, lifecycle events, shipment timelines, reminder jobs, opt-outs, human takeover data, voice attempts, and idempotency records.

## Safety

STOP writes an opt-out state and suppresses reminders and voice attempts. PII redaction is used for logs and newly recorded timeline text. No LLM prompt masking is active because no external LLM provider is implemented.

## Demo sequence

1. Start backend and frontend.
2. Enter a real sandbox AWB and key.
3. Demonstrate a reattempt in Hinglish or Hindi.
4. Confirm and observe the TMS result.
5. Open the Operations Dashboard.
6. Show timeline and human takeover controls.
7. Explain the offline 300-conversation report and remaining limitations.
