# Dellivery AI Discovery

## Users and stakeholders

- Dellivery operations agents in Gurugram handle NDR calls.
- Brand operations and finance teams monitor RTO and rescue outcomes.
- Customers receive reattempt, address, prepaid, RTO, and opt-out flows.
- Engineers operate the TMS integration and evaluation system.

## Existing process

The 40-person NDR desk currently calls customers from spreadsheets after courier failures. About 35% of customers are reached. The process is manual and the shipment may already be close to return.

## Problems

- Slow and inconsistent follow-up.
- Limited visibility into conversation outcomes.
- RTO freight cost of approximately INR 150–200.
- Risk of inconsistent promises or refunds.
- No reliable STOP and opt-out enforcement.

## Proposed workflow

Dellivery AI identifies the failure reason, asks for missing information, validates it, confirms important changes, and writes the decision to TMS. Operations receives abusive or complex cases.

## Objectives and proposed targets

The supplied brief proposes RTO below 24%, reattempt success above 70%, and median resolution under two hours. These are proposed targets, not measured baseline results. Contact, rescue, resolution, and cost metrics must be calculated from actual operation data.

## Scope

English, Hindi, Hinglish, Tamil, reattempt, address, pincode, prepaid, RTO, STOP, human escalation, timeline, and operations metrics.

## Non-scope

Outbound voice production, external LLMs, real refunds/discount authorization, and automated legal decisions.

## Assumptions

- TMS sandbox credentials are available.
- Confirmed writes return documented success responses.
- Operations supplies brand policy updates.

## Risks and mitigation

- TMS flakiness: bounded retries and stable Idempotency-Key values.
- Uncertain writes: persistent processing/failed state and reconciliation review.
- PII exposure: masking/redaction utilities and restricted logs.
- Wrong actions: confirmation, brand policies, and operator escalation.
