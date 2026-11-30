---
"webpack": minor
---

Add crash-safe shared plugin threads via `experiments.threads` and `compiler.worker()`, with keyed calls, safe error fields, `then` exports shutdown that waits for fallback calls, and `module.rules[].threads` to run a module's loader chain on those threads instead of `thread-loader`.
