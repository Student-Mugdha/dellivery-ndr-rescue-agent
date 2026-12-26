# API

## Evaluation APIs

```text
POST /api/eval/conversations
{"awb":"...","tms_api_key":"..."}
{"conversation_id":"...","messages":[{"text":"..."}]}

POST /api/eval/conversations/:id/messages
{"text":"..."}
{"messages":[{"text":"..." }]}
```

## Operations APIs

```text
GET /api/dashboard/overview
GET /api/conversations?search=&status=
GET /api/conversations/:id
GET /api/shipments/:awb/timeline
GET /api/human-takeovers
POST /api/conversations/:id/human-takeover
GET /api/brand-policies
GET /api/brand-policies/:brand
POST /api/voice/calls
```
