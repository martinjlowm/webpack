"use strict";

/** @type {import("../../../../").Configuration} */
module.exports = {
	mode: "development",
	experiments: { threads: { max: 1 } },
	module: {
		rules: [
			// No `threads`: on by default
			{ test: /\.txt$/, use: ["./loader"] },
			// A later matching rule opts out
			{ test: /b\.txt$/, threads: false }
		]
	}
};
