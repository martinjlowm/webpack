"use strict";

const onPoolThread = require("../../../helpers/onPoolThread");
const pluginSymbol = require("./plugin-symbol");

/** @type {import("../../../../").LoaderDefinition} */
module.exports = function (source) {
	/** @type {(() => string) | undefined} */
	const api = /** @type {Record<symbol, () => string>} */ (
		/** @type {unknown} */ (this)
	)[pluginSymbol];
	if (!api) throw new Error("the plugin's symbol is missing");
	return `module.exports = ${JSON.stringify(
		`${source.trim()}:${api()}:${onPoolThread() ? "thread" : "main"}`
	)};`;
};
