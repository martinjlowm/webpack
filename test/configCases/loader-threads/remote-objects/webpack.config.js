"use strict";

const { WebpackError } = require("../../../../");

/** @type {import("../../../../").Configuration} */
module.exports = {
	name: "remote-objects",
	mode: "development",
	experiments: { threads: { max: 1 } },
	module: {
		rules: [{ test: /value\.js$/, use: ["./loader"], threads: true }]
	},
	plugins: [
		{
			apply(compiler) {
				compiler.hooks.compilation.tap("CheckBuildMeta", (compilation) => {
					compilation.hooks.succeedModule.tap("CheckBuildMeta", (module) => {
						if (!module.identifier().includes("value.js")) return;
						const meta = /** @type {Record<string, unknown>} */ (
							module.buildMeta
						);
						const info = /** @type {Record<string, unknown>} */ (
							module.buildInfo
						);
						if (meta.fromThread !== 42 || info.threadNote !== "assigned") {
							compilation.errors.push(
								new WebpackError(
									`the thread's writes did not reach the module: ${meta.fromThread} ${info.threadNote}`
								)
							);
						}
					});
				});
			}
		}
	]
};
