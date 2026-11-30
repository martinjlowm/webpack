"use strict";

// Once per loader. Only the cache variant collects the log, on its first run;
// the plain run silences it in webpack.config.js.
module.exports = [
	/symbol-loader\.js runs on the main thread: `this\[Symbol\(plugin-context-test\)\]` \(added to the loader context by a plugin\) is not supported in a loader thread/,
	/function-loader\.js runs on the main thread: `this\.pluginFn` \(added to the loader context by a plugin\) is not supported in a loader thread/,
	/emit-loader\.js runs on the main thread: `this\.emitFile` is not supported in a loader thread/
];
