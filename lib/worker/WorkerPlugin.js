/*
	MIT License https://www.opensource.org/licenses/mit-license.php
	Author Natsu @xiaoxiaojx
*/

"use strict";

const WebpackError = require("../WebpackError");
const WorkerFarm = require("./WorkerFarm");
const WorkerPool = require("./WorkerPool");

/** @import Compiler from "../Compiler.js" */
/** @import { RuleSetRule, RuleSetUseItem } from "../../declarations/WebpackOptions.js" */

const PLUGIN_NAME = "WorkerPlugin";

/**
 * Loaders the rules name, at most this many, are loaded into the first
 * thread while the main thread resolves the entries.
 */
const MAX_PRELOADED_LOADERS = 8;

/**
 * Collects the loader requests of rules that may run in a thread.
 * @param {(RuleSetRule | false | "" | 0 | "..." | null | undefined)[]} rules the rules
 * @param {Set<string>} loaders the loader requests found so far
 * @returns {Set<string>} the same set
 */
const collectLoaders = (rules, loaders) => {
	/**
	 * @param {RuleSetUseItem | false | "" | 0 | null | undefined} item a `use` item
	 * @returns {void}
	 */
	const add = (item) => {
		if (typeof item === "string") {
			loaders.add(item.split("?", 1)[0]);
		} else if (item && typeof item === "object" && item.loader) {
			loaders.add(item.loader.split("?", 1)[0]);
		}
	};
	for (const rule of rules) {
		if (!rule || typeof rule !== "object" || rule.threads === false) continue;
		if (typeof rule.loader === "string") add(rule.loader);
		const use = rule.use;
		if (Array.isArray(use)) {
			for (const item of use) add(item);
		} else if (typeof use !== "function") {
			add(use);
		}
		if (rule.rules) collectLoaders(rule.rules, loaders);
		if (rule.oneOf) collectLoaders(rule.oneOf, loaders);
	}
	return loaders;
};

/**
 * Creates the compiler's worker farm when `experiments.threads` is on, and
 * warns on each compilation when the runtime cannot provide threads.
 */
class WorkerPlugin {
	/**
	 * @param {Compiler} compiler the compiler
	 * @returns {void}
	 */
	apply(compiler) {
		if (WorkerPool.isThreadingAvailable()) {
			// The farm taps the build lifecycle; create it now so the first
			// build's `compile` keeps the threads alive. A plugin's `apply` may
			// have called `compiler.worker()` already.
			if (compiler._workerFarm === undefined) {
				compiler._workerFarm = new WorkerFarm(compiler);
			}
			// Loader jobs start a thread on demand, so its start-up and the loaders'
			// load would delay the first module. Begin both while the main thread
			// resolves the entries instead.
			compiler.hooks.compile.tap(PLUGIN_NAME, () => {
				const pool = compiler._getWorkerPool();
				if (
					pool === undefined ||
					pool.options.max === 0 ||
					pool.ending ||
					pool.stats.workers > 0
				) {
					return;
				}
				const rules = compiler.options.module.rules;
				if (rules.length === 0) return;
				// One thread: more only start when the loader jobs pay for them
				pool
					.warmup([require.resolve("../loaders/loader.worker")], 1)
					.catch(() => {
						// The first loader job reports what fails to start
					});
				// The loaders the rules name, found as `resolveLoader` finds them, load
				// into that thread while the entries resolve
				const resolver = compiler.resolverFactory.get("loader");
				const requests = [...collectLoaders(rules, new Set())].slice(
					0,
					MAX_PRELOADED_LOADERS
				);
				for (const request of requests) {
					resolver.resolve(
						{},
						compiler.context,
						request,
						{},
						(err, resolved) => {
							if (err || typeof resolved !== "string" || pool.ending) return;
							pool.warmup([resolved], 1).catch(() => {
								// A loader that fails to load fails its job later, with a proper error
							});
						}
					);
				}
			});
			return;
		}
		compiler.hooks.thisCompilation.tap(PLUGIN_NAME, (compilation) => {
			compilation.warnings.push(
				new WebpackError(
					`experiments.threads is enabled, but worker_threads is unavailable in Node.js ${process.version}; compiler.worker() calls run on the main thread`
				)
			);
		});
	}
}

module.exports = WorkerPlugin;
