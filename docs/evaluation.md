# Evaluation Harness

The deterministic harness reads `sample_conversations.jsonl` and compares rule-based outcomes with the supplied gold labels. It does not call TMS write endpoints.

Run:

```powershell
cd C:\Users\91786\Desktop\Dellivery-AI\backend
npm run evaluate
```

Reports are written to `evaluation-results.json` and `evaluation-results.md`.
