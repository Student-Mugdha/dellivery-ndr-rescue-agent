# Technical Walkthrough

## 1. Problem statement

When a courier reports an NDR, operations teams need a fast, consistent way to capture customer intent and update the TMS.

## 2. What is NDR?

NDR means non-delivery report: the courier attempted delivery but could not complete it.

## 3. Why delivery failures happen

Common reasons include customer unavailability, incorrect addresses, COD not ready, future delivery requests, and customer refusal.

## 4. Dellivery AI solution

The application guides the customer through a deterministic conversation and writes confirmed actions to TMS.

## 5. System architecture

React sends evaluation requests to Express. Express loads TMS shipment data, maintains SQLite conversation state, and invokes documented TMS write endpoints.

## 6. Frontend architecture

The customer chat and operations dashboard use separate React components and backend API calls.

## 7. Backend architecture

`routes.js` owns HTTP endpoints, `conversationAgent.js` owns language/dates/address parsing, `tmsClient.js` owns TMS HTTP behavior, and `database.js` owns SQLite initialization.

## 8. Database design

Tables preserve shipments, conversations, messages, events, opt-outs, human takeover records, and idempotency records.

## 9. Conversation lifecycle

1. Create from AWB.
2. Fetch TMS shipment.
3. Persist local shipment and conversation.
4. Collect customer turns.
5. Persist state after every message.
6. Confirm and write only supported actions.

## 10. Intent detection

Intent detection uses normalized keyword and phrase rules for opt-out, anger, RTO, prepaid, address, reattempt, and confirmation.

## 11. Language detection

Devanagari and Tamil character ranges identify Hindi/Tamil. Hinglish keywords identify Roman Hindi; other text defaults to English.

## 12. TMS integration

TMS requests use the Bearer token supplied to the evaluation endpoint or local fallback configuration.

## 13. Reattempt scheduling

Dates are calculated in IST, allowed today through three days ahead, and Sundays are excluded. Slots are morning, afternoon, or evening.

## 14. Address correction

The agent requests house/line, landmark, and pincode, validates pincode serviceability, and confirms before TMS write-back.

## 15. RTO handling

The customer must confirm never ordering or refusing before RTO write-back.

## 16. Prepaid conversion

The agent requests confirmation, calls the prepaid endpoint, and displays the returned official payment link when available.

## 17. STOP and opt-out

STOP writes opt-out to TMS and closes the conversation locally. The customer's phone hash is recorded if available.

## 18. Human escalation

Angry or abusive intent creates a human takeover record and closes the automated conversation.

## 19. Idempotency

Write operations derive a stable key from operation, AWB, and request hash. SQLite records processing/completed state and stores the successful response.

## 20. Error handling

TMS requests use bounded retries, 429/5xx handling, and request timeouts. Errors do not claim a write succeeded.

## 21. Current limitations

The agent is keyword-based, no LLM API is used, and native language phrase coverage is limited.

## 22. Future improvements

Expand language grammars, add server-side API-key secure storage, add real-time operations updates, and add stronger TMS response reconciliation.
