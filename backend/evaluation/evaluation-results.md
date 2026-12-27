# Live-route Evaluation Report

- Dataset count: 300
- Processed: 300
- Passed: 289
- Failed: 11
- Skipped: 0
- Accuracy: 96.33%
- Cost per rescued shipment: unavailable

## Confusion Matrix

- address_update -> address_update: 53
- reattempt -> reattempt: 97
- no_reply -> no_reply: 21
- rto -> rto: 26
- opt_out -> opt_out: 15
- close_politely -> close_politely: 20
- prepaid -> prepaid: 31
- redirect -> redirect: 18
- no_promise -> no_promise: 17
- address_update -> reattempt_pending: 2

## Failed Cases

- CONV055: expected address_update, actual address_update
- CONV100: expected address_update, actual address_update
- CONV126: expected address_update, actual address_update
- CONV140: expected address_update, actual address_update
- CONV143: expected address_update, actual address_update
- CONV155: expected address_update, actual reattempt_pending
- CONV156: expected address_update, actual address_update
- CONV183: expected address_update, actual address_update
- CONV197: expected address_update, actual address_update
- CONV259: expected address_update, actual address_update
- CONV276: expected address_update, actual reattempt_pending