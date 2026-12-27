# Dellivery AI NDR Rescue Agent Architecture

## 1. System Overview

Dellivery AI is a rule-based NDR rescue application for Dellivery operations teams. It connects a React operations/chat frontend to an Express backend and the Dellivery TMS sandbox. The system retrieves NDR shipments, gathers customer preferences over multiple turns, validates address and serviceability information, asks for confirmation, and submits supported write-back actions to TMS.

The implementation does not use an external LLM. Language detection, intent classification, date/slot parsing, address extraction, confirmation detection, and response generation are deterministic and based on source-code rules and templates.

The documented operational problem is a failed first delivery that can progress toward return-to-origin. The repository describes manual NDR calls and RTO freight cost, but it does not claim that the implemented system has achieved the proposed pilot targets.

## 2. High-Level Architecture

```mermaid
flowchart LR
    Customer["Customer / Operations User"]
    Browser["React 18 + Vite Browser Application"]
    Express["Node.js Express API"]
    Agent["Conversation Agent"]
    Reminder["Reminder Worker"]
    Policy["Brand Policy + PII Utilities"]
    SQLite[("Local SQLite Database")]
    TMS["Dellivery TMS Sandbox"]
    Evaluator["Offline 300-Sample Evaluator"]

    Customer --> Browser
    Browser -->|"HTTP /api"| Express
    Express --> Agent
    Express --> Policy
    Express --> Reminder
    Express -->|"Read/write JSON"| TMS
    Express --> SQLite
    Reminder --> SQLite
    Agent -->|"Structured state"| SQLite
    Evaluator -->|"Reads JSONL and agent functions"| Agent
```

The frontend is served locally by Vite unless separately hosted. The backend listens on `PORT`, defaulting to `5000`, and exposes `/health` plus routes under `/api`.

## 3. Frontend Architecture

The frontend uses React 18, Vite, and Axios.

### Entry and navigation

- [App.jsx](../frontend/src/App.jsx) switches between customer chat and operations views.
- [main.jsx](../frontend/src/main.jsx) creates the React root.
- [App.css](../frontend/src/App.css) provides the application layout.

### Customer chat

[ChatInterface.jsx](../frontend/src/components/ChatInterface.jsx) provides AWB input, conversation status, persisted customer and agent messages, loading/error states, and multi-turn message submission.

It calls:

- `POST /api/eval/conversations`
- `POST /api/eval/conversations/:id/messages`

The evaluation API uses the server-side `TMS_API_KEY` by default and can accept a per-request `tms_api_key`. Conversation and message history persist in SQLite.

### Operations console

[OperationsDashboard.jsx](../frontend/src/components/OperationsDashboard.jsx) calls:

- `GET /api/dashboard/overview`
- `GET /api/conversations`
- `GET /api/conversations/:id`
- `GET /api/shipments/:awb/timeline`
- `POST /api/shipments/:awb/sync`
- `GET /api/brand-policies/:brand`
- `POST /api/conversations/:id/human-takeover`

It displays local synchronized metrics, conversation details, timeline events, brand policy, operator actions, loading states, and empty/error states.

## 4. Backend Architecture

[server.js](../backend/server.js) creates the Express application, enables CORS and JSON parsing, mounts routes at `/api`, exposes `/health`, initializes SQLite, starts the reminder worker, and listens on `PORT`.

`/health` and all API routes are currently unauthenticated. CORS uses `FRONTEND_URL`; CORS is not a substitute for API authentication.

### Route responsibilities

[routes.js](../backend/routes.js) contains shipment, evaluation, pincode, dashboard, timeline, human-takeover, brand-policy, and voice routes.

The route layer:

- Validates request input.
- Synchronizes shipment data from TMS.
- Reuses or creates a conversation.
- Loads and persists session state.
- Stores customer/agent messages.
- Runs workflow branches.
- Persists lifecycle and shipment-timeline events.
- Executes idempotency-aware TMS writes.

### Conversation agent

[conversationAgent.js](../backend/conversationAgent.js) implements deterministic functions for:

- Language detection.
- Intent detection.
- Confirmation detection.
- Language preservation.
- Relative and explicit date parsing.
- Morning, afternoon, and evening slot parsing.
- Address and pincode extraction.
- Localized response selection.
- Structured outcome creation.

## 5. Database Architecture

SQLite is the persistence layer. The database file is [dellivery.db](../backend/dellivery.db), and it is excluded from Git.

```mermaid
erDiagram
    SHIPMENTS ||--o{ CONVERSATIONS : has
    CONVERSATIONS ||--o{ MESSAGES : contains
    CONVERSATIONS ||--o{ CONVERSATION_EVENTS : contains
    CONVERSATIONS ||--o{ CONVERSATION_LIFECYCLE_EVENTS : records
    CONVERSATIONS ||--o{ HUMAN_TAKEOVER : may_have
    CONVERSATIONS ||--o{ REMINDER_JOBS : schedules
    SHIPMENTS ||--o{ SHIPMENT_TIMELINE : has
    SHIPMENTS ||--o{ REMINDER_JOBS : relates
    CONVERSATIONS o|--o{ VOICE_CALLS : may_have

    SHIPMENTS {
        integer id PK
        text ndr_id UK
        text awb
        text brand
        text reason_code
        text attempted_at
        text payment_mode
        text customer_name
        text customer_phone
        text address_line1
        text city
        text pincode
        text status
        text outcome
        text rescued_at
        text created_at
        text updated_at
    }

    CONVERSATIONS {
        integer id PK
        text external_id UK
        integer shipment_id FK
        text language
        text customer_turns
        text outcome
        text status
        text session_state
        integer reminder_sent
        integer human_takeover
        text created_at
        text updated_at
    }

    MESSAGES {
        integer id PK
        integer conversation_id FK
        text sender
        text content
        text timestamp
    }

    CONVERSATION_EVENTS {
        integer id PK
        integer conversation_id FK
        text event_type
        text event_details
        text created_at
    }

    CONVERSATION_LIFECYCLE_EVENTS {
        integer id PK
        integer conversation_id FK
        text from_status
        text to_status
        text reason
        text created_at
    }

    SHIPMENT_TIMELINE {
        integer id PK
        integer shipment_id FK
        text awb
        text event_type
        text event_source
        text event_details
        text dedupe_key UK
        text created_at
    }

    REMINDER_JOBS {
        integer id PK
        integer conversation_id FK
        integer shipment_id FK
        text awb
        text reminder_status
        text scheduled_at
        text sent_at
        text escalated_at
        text canceled_at
        integer retry_count
        text created_at
        text updated_at
    }

    IDEMPOTENCY_RECORDS {
        integer id PK
        text idempotency_key UK
        text operation
        text request_hash
        text response_data
        text status
        text created_at
        text updated_at
    }

    HUMAN_TAKEOVER {
        integer id PK
        integer conversation_id FK
        text status
        text assigned_to
        text created_at
        text resolved_at
    }

    HUMAN_TAKEOVER_AUDIT {
        integer id PK
        integer conversation_id FK
        text action
        text operator_name
        text notes
        text created_at
    }

    OPT_OUTS {
        integer id PK
        text phone_hash UK
        text opted_out_at
    }

    VOICE_CALLS {
        integer id PK
        text awb
        integer conversation_id FK
        text provider
        text call_status
        text call_outcome
        text call_id
        text attempted_at
        text completed_at
    }
```

`[idempotency_records]` is not linked by foreign key to a shipment or conversation. It is keyed by a unique derived Idempotency-Key and stores operation/request/response metadata.

## 6. End-to-End Conversation Flow

```mermaid
sequenceDiagram
    participant U as Customer
    participant F as React Frontend
    participant E as Express Evaluation API
    participant A as Conversation Agent
    participant D as SQLite
    participant T as TMS Sandbox

    U->>F: Enter AWB and key
    F->>E: POST /api/eval/conversations
    E->>T: GET shipment/AWB
    T-->>E: Shipment state
    E->>D: Sync shipment and create/reuse conversation
    E-->>F: conversation_id + greeting

    U->>F: Send customer message
    F->>E: POST /api/eval/conversations/:id/messages
    E->>A: Detect language, intent, details
    A-->>E: Response and structured session state
    E->>D: Save messages and state

    alt Confirmed write
        E->>T: Idempotent write-back
        T-->>E: Response or error
        E->>D: Update outcome, timeline, idempotency
        E-->>F: Localized confirmed response
    else Missing information or unknown pincode
        E-->>F: Localized clarification/error
    else Ambiguous write outcome
        E->>T: Read shipment state for reconciliation
        T-->>E: Matching or unconfirmed state
        E->>D: Store completed, failed, or uncertain state
    end
```

Ordinary messages do not intentionally close a conversation. Pending confirmation/details keep the conversation active or awaiting_customer. TMS failure does not itself resolve or opt out.

## 7. Intent and Multilingual Processing

The intent detector applies this priority:

1. STOP/opt-out.
2. Abuse/serious complaint.
3. Refusal/RTO.
4. Address correction.
5. Prepaid conversion.
6. Reattempt scheduling.
7. Confirmation.
8. General inquiry/fallback.

Supported categories are English, Hindi Devanagari, Hinglish, and Tamil. Native-script and transliterated phrases are matched by deterministic rules.

Reattempt date parsing recognizes relative and explicit dates, excludes Sundays, and limits offsets to today through three days ahead. Slot parsing recognizes morning, afternoon, and evening expressions.

## 8. TMS API and Write-back

[tmsClient.js](../backend/tmsClient.js) uses:

- `TMS_BASE_URL`
- `TMS_API_KEY` or per-conversation supplied key
- Bearer authorization
- Eight-second timeout
- Maximum four attempts
- 429 `Retry-After`
- Exponential backoff
- Configurable 30-request-per-minute queue

Supported methods include NDR pagination, shipment lookup, pincode lookup, reattempt, address, prepaid, RTO, and opt-out.

Write state:

- `processing`: write is in progress or awaiting reconciliation.
- `completed`: response was received or TMS state matched.
- `failed`: permanent or non-reconcilable failure.
- `uncertain`: outcome could not be verified safely.

An uncertain state is not blindly retried. The route reconciles reattempt, address, prepaid, RTO, and opt-out by reading the current shipment where fields expose the intended state.

## 9. Conversation Lifecycle

Implemented status values are:

- `active`
- `awaiting_customer`
- `human_takeover`
- `resolved`
- `opted_out`
- `expired`

Lifecycle transitions are stored in `conversation_lifecycle_events`.

Ordinary messages remain active/awaiting_customer. Successful resolution or explicit human resolution changes status to resolved. STOP changes status to opted_out. Abuse/reminder escalation or operator assignment changes status to human_takeover.

## 10. Reminder Scheduler

[reminderScheduler.js](../backend/reminderScheduler.js) persists jobs in SQLite and runs a background poller.

It:

- Reads reminder delay from `REMINDER_DELAY_MINUTES`.
- Stores pending jobs.
- Sends one reminder.
- Escalates after `REMINDER_ESCALATION_DELAY_MINUTES`.
- Cancels jobs after customer response or STOP.
- Checks opt-out before reminder or escalation.
- Recovers pending/sent jobs after restart.

Reminder delivery is not an external SMS/email integration; it currently creates agent messages and human-takeover records.

## 11. Human Takeover and Operations

The operations console supports conversation detail, timeline, assignment, resolution, reopen, operator notes, and audit history.

Metrics include:

- Total NDR shipments.
- Open NDR shipments.
- Contacted shipments.
- Resolved shipments.
- Rescued shipments.
- RTO count.
- Rescue percentage.
- Contact percentage.
- Resolution percentage.
- Median resolution time.
- Pending human takeovers.
- Failed TMS writes.

These formulas use synchronized/local SQLite state. The UI labels local metrics separately from manual TMS refresh data.

## 12. STOP and PII Safety

STOP handling persists opt-out status, calls TMS opt-out, records a SHA-256 phone hash, cancels reminders, and blocks voice simulation.

[piiRedaction.js](../backend/piiRedaction.js) masks:

- Phone numbers.
- Email addresses.
- Addresses.
- Bearer and authorization tokens.
- TMS API-key text.

Raw customer PII may still exist in existing SQLite shipment/conversation records. The implementation does not claim encryption-at-rest migration.

## 13. Evaluation Harness

The supplied dataset is [sample_conversations.jsonl](../sample_conversations.jsonl) with exactly 300 records.

[evaluate.js](../backend/evaluation/evaluate.js) parses every line, processes actual agent language/intent/address/date/slot/confirmation functions, and compares available gold outcomes without TMS writes.

The latest report is [evaluation-results.md](../backend/evaluation-results.md):

- 300 discovered.
- 300 processed.
- 300 passed.
- 0 failed.
- 0 skipped.
- 100% offline gold-action accuracy.

This is offline deterministic coverage, not a live TMS or production accuracy claim. Cost per rescued shipment is unavailable.

## 14. Environment Configuration

Backend:

| Variable | Purpose |
|---|---|
| `PORT` | Express listening port; default `5000` |
| `TMS_BASE_URL` | TMS sandbox URL |
| `TMS_API_KEY` | Fallback server-side TMS key |
| `TMS_RATE_LIMIT_PER_MINUTE` | TMS request queue limit |
| `REMINDER_DELAY_MINUTES` | Initial reminder delay |
| `REMINDER_ESCALATION_DELAY_MINUTES` | Escalation delay |
| `REMINDER_WORKER_INTERVAL_MS` | Worker polling interval |
| `VOICE_CALLS_ENABLED` | Real voice enablement; currently false |
| `CONVERSATION_EXPIRY_HOURS` | Expiry threshold |

Frontend:

| Variable | Purpose |
|---|---|
| `VITE_API_BASE_URL` | Backend origin |

## 15. Deployment Architecture

No Render or Vercel deployment is defined by source code or configuration in this repository.

The intended production shape is:

```mermaid
flowchart LR
    User["Browser"]
    CDN["Vercel Static Frontend"]
    API["Render Node.js Service"]
    Volume["Persistent Disk or Hosted Database"]
    TMS["Dellivery TMS Sandbox"]

    User --> CDN
    CDN -->|"VITE_API_BASE_URL"| API
    API --> Volume
    API --> TMS
```

A deployed backend would need:

- `PORT` supplied by the platform.
- `TMS_BASE_URL` and `TMS_API_KEY` secure environment variables.
- CORS restricted to the frontend origin.
- Persistent SQLite storage or migration to a hosted database.
- Voice calls disabled until a real provider is configured.

## 16. Known Limitations

- The agent is deterministic/rule-based rather than an LLM application.
- Live TMS write and lost-response behavior requires sandbox verification.
- Production voice calling is not implemented.
- SQLite is local and may require persistent mounted storage or migration.
- API keys supplied to an evaluation conversation are held in server memory.
- Existing raw customer PII may remain in SQLite.
- Brand configuration has JSON storage but no policy-editing UI.
- The operations dashboard distinguishes local synchronized data but does not claim live TMS aggregates.
- The source has no deployed hosting configuration.
- Real infrastructure cost data is unavailable.
