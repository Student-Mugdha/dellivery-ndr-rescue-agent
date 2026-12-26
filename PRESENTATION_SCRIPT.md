# 5–7 Minute Technical Presentation

## Introduction

“I built Dellivery AI to turn failed deliveries into a structured, multilingual rescue conversation.”

## Architecture

Describe the React frontend, Express API, SQLite state, rule-based agent, and TMS integration.

## Live demo sequence

1. Start the backend and frontend.
2. Enter a real sandbox AWB and API key.
3. Show the AI greeting.
4. Demonstrate a reattempt across two customer turns.
5. Show the TMS next_attempt or other updated state.
6. Demonstrate address, RTO, prepaid, STOP, or escalation.
7. Open Operations and explain the conversation detail view.

## Feature explanation

Explain confirmation-before-write, pincode validation, Sunday exclusion, and closed-state STOP behavior.

## Idempotency

Explain stable keys, SQLite processing/completed state, and duplicate-write protection.

## Conclusion

Summarize that the solution is deterministic and explainable, while noting that production expansion requires broader language coverage and reconciliation monitoring.
