# Known Limitations

- Conversation handling is rule-based.
- TMS writes require valid sandbox credentials.
- Voice production is simulated until a provider is configured.
- Lost-response recovery depends on TMS reconciliation support.
- Brand policies use maintainable JSON and require operator-controlled updates.
- Cost-per-rescued-shipment is unavailable until actual usage/cost data exists.
- SQLite may contain raw customer phone, address, and name fields; migration of existing records was outside this implementation phase.
- PII redaction is active for application errors and newly recorded timeline/customer text, but no external AI prompt layer exists yet.
- Unsupported languages default to English with an explicit safe fallback response. Supported languages are English, Hindi Devanagari, Roman Hinglish, and Tamil script.
- Lost-write reconciliation can only verify fields exposed by TMS read APIs. The TMS cannot support blind duplicate recovery for operations with no matching read state.
- SQLite may contain raw PII in existing shipment/conversation records; encryption-at-rest migration was not implemented.
- The dashboard and all API routes are unauthenticated. Restrict access to a trusted network; operator authentication is not implemented.
