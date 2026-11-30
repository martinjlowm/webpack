---
"webpack": minor
---

Add crash-safe shared plugin threads via `experiments.threads` and `compiler.worker()`, with keyed calls, safe error fields, `then` exports, shutdown that waits for fallback calls, and `module.rules[].threads` to run loader chains on those threads instead of `thread-loader`, with the real `_module`, `_compilation` and `_compiler` through synchronous proxies.
