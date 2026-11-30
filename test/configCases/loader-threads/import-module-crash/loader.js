"use strict";

// Whether this runs on a thread the pool spawned. `isMainThread` is not enough:
// under `jest --workerThreads` (the Bun job) the test itself runs on a thread.
const onPoolThread = () => {
	const { workerData } = require("worker_threads");
	const { WORKER_DATA_KIND } = require("../../../../lib/worker/protocol");

	return (
		workerData !== null &&
		typeof workerData === "object" &&
		workerData.kind === WORKER_DATA_KIND
	);
};

/** @type {import("../../../../").LoaderDefinition} */
module.exports = function () {
	const callback = this.async();

	if (!onPoolThread()) {
		// The pool gave up on the crashing threads and runs the job here instead
		callback(null, "module.exports = 'main thread';");
		return;
	}
	this.importModule("./nested", {}, () => {});
	setTimeout(() => process.exit(1), 10);
};
