---
"webpack": minor
---

Add crash-safe shared plugin threads via `experiments.threads` and `compiler.worker()`, with keyed calls, safe error fields, `then` exports, shutdown that waits for fallback calls, and loader chains on those threads instead of `thread-loader` (on by default with `experiments.threads`; `module.rules[].threads: false` opts a rule out), with the real `_module`, `_compilation`, `_compiler`, `emitFile` and whatever else plugins put on the loader context through synchronous proxies; loader jobs warm one thread at compile and add threads only when they pay for their start-up. The new `NormalModule.getCompilationHooks(compilation).runLoaders` hook lets a plugin run a module's loader chain elsewhere, as the loader threads do.
