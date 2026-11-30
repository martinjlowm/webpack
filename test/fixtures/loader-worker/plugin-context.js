"use strict";

/** @type {import("../../../").LoaderDefinition<{ read: string }>} */
module.exports = function (source) {
	const { read } = this.getOptions();
	const context = /** @type {Record<string | symbol, unknown>} */ (
		/** @type {unknown} */ (this)
	);
	if (read === "symbol") {
		const has = Symbol("plugin-api") in context;
		return `${source}:${has}`;
	}
	return `${source}:${JSON.stringify(context[read])}`;
};
