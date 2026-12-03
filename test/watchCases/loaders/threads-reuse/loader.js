"use strict";

let threadId = 0;
try {
	threadId = require("worker_threads").threadId;
} catch (_err) {
	// Node 10: no worker_threads, the case runs inline
}

// Counted when the thread loads this loader: a rebuild on the same thread
// finds it in the thread's module cache
const globals = /** @type {{ loaderLoads?: number }} */ (globalThis);
globals.loaderLoads = (globals.loaderLoads || 0) + 1;

let jobs = 0;

/** @type {import("../../../../").LoaderDefinition} */
module.exports = function loader(source) {
	jobs++;
	return `module.exports = ${JSON.stringify({
		value: source.trim(),
		threadId,
		loads: globals.loaderLoads,
		jobs
	})};`;
};
