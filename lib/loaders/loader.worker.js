/*
	MIT License https://www.opensource.org/licenses/mit-license.php
	Author Natsu @xiaoxiaojx
*/

"use strict";

const fs = require("fs");
const NativeModule = require("module");
const querystring = require("querystring");
const { toError } = require("../errors/ErrorHelpers");
const { getScheme } = require("../util/URLAbsoluteSpecifier");
const createHash = require("../util/createHash");
const { absolutify, contextify } = require("../util/identifier");
const parseJson = require("../util/parseJson");
const { asCloneable, decodeError, encodeError } = require("../worker/protocol");
const { runLoaders } = require("./LoaderRunner");
const {
	UnsupportedLoaderThreadApiError,
	createRemoteClient
} = require("./loaderRemote");

/** @import { CloneableObject, CloneableValue, EncodedError, RpcContext as LoaderContext } from "../worker/protocol.js" */
/** @import Compilation from "../Compilation.js" */
/** @import Compiler from "../Compiler.js" */
/** @import NormalModule, { LoaderItem, LoaderResult } from "../module/NormalModule.js" */
/** @import { ImportModuleOptions } from "./LoaderPlugin.js" */
/** @import { PrecompiledCheck, ValidatedValue } from "../util/validateSchema.js" */
/** @import { Logger } from "../logging/Logger.js" */
/** @import { RemoteReply } from "./loaderRemote.js" */
/** @import { LoaderResultArgs } from "./LoaderRunner.js" */
/** @import { Environment, HashFunction, RuleSetLoaderOptions } from "../../declarations/WebpackOptions.js" */
/** @typedef {Exclude<RuleSetLoaderOptions, string>} LoaderOptions */
/** @import { Schema, ValidationErrorConfiguration } from "schema-utils" */
/** @import { RawSourceMap } from "webpack-sources" */
/** @import Hash from "../util/Hash.js" */
/** @typedef {typeof import("module") & { _nodeModulePaths: (context: string) => string[], new (id: string, parent: WorkerLoaderContext): NodeModuleInstance }} NodeModuleConstructor */
/** @typedef {import("module") & { paths: string[], filename: string, _compile: (code: string, filename: string) => void }} NodeModuleInstance */

/**
 * A main-thread resolve: the error or the result, then the file, context and missing dependencies it recorded.
 * @typedef {[error: EncodedError | null, result: string | false | null, fileDependencies: string[], contextDependencies: string[], missingDependencies: string[]]} ResolveReply
 */

/**
 * @typedef {object} WorkerLoaderContext
 * @property {number} version
 * @property {(schema?: Schema, configuration?: ValidationErrorConfiguration, check?: PrecompiledCheck<ValidatedValue>) => LoaderOptions} getOptions
 * @property {(warning: Error | string) => void} emitWarning
 * @property {(error: Error | string) => void} emitError
 * @property {(name?: string) => import("../logging/Logger").Logger} getLogger
 * @property {(context: string, request: string, callback: (error: Error | null, result?: string) => void) => void} resolve
 * @property {(options?: import("../../declarations/WebpackOptions").ResolveOptions) => (context: string, request: string, callback?: (error: Error | null, result?: string) => void) => Promise<string> | void} getResolve
 * @property {(request: string, callback: (error: Error | null, source?: string | Buffer, sourceMap?: string | RawSourceMap | null) => void) => void} loadModule
 * @property {(request: string, options: ImportModuleOptions | undefined, callback?: (error: Error | null | undefined, result?: CloneableValue) => void) => Promise<CloneableValue> | void} importModule
 * @property {(code: string, filename: string) => NodeModuleInstance["exports"]} exec
 * @property {(filename: string) => void} addBuildDependency
 * @property {typeof import("fs")} fs
 * @property {{ context: string }} options
 * @property {{ absolutify: (context: string, request: string) => string, contextify: (context: string, request: string) => string, createHash: (type?: HashFunction) => Hash }} utils
 * @property {true} webpack
 * @property {string=} mode
 * @property {boolean} sourceMap
 * @property {string=} target
 * @property {boolean=} minimize
 * @property {string} resourceQuery
 * @property {string} resourceFragment
 * @property {string} resourcePath
 * @property {Environment=} environment
 * @property {string} rootContext
 * @property {boolean=} hot
 * @property {string} context
 * @property {HashFunction} hashFunction
 * @property {string=} hashDigest
 * @property {number=} hashDigestLength
 * @property {string=} hashSalt
 * @property {Compilation} _compilation the main thread's compilation, through a synchronous proxy
 * @property {Compiler} _compiler the main thread's compiler, through a synchronous proxy
 * @property {NormalModule} _module the main thread's module, through a synchronous proxy
 * @property {() => never} emitFile
 * @property {(file: string) => void} addDependency set by the loader runner
 * @property {(directory: string) => void} addContextDependency set by the loader runner
 * @property {(file: string) => void} addMissingDependency set by the loader runner
 * @property {LoaderItem[]} loaders
 * @property {number} loaderIndex
 */

/**
 * @typedef {object} WorkerOutputOptions
 * @property {HashFunction} hashFunction
 * @property {string=} hashDigest
 * @property {number=} hashDigestLength
 * @property {string=} hashSalt
 * @property {string=} uniqueName
 */

/**
 * @typedef {object} WorkerCompilation
 * @property {WorkerOutputOptions} outputOptions
 * @property {{ devtool?: string | false }} options
 * @property {string=} hash
 * @property {string=} fullHash
 */

/**
 * @typedef {object} WorkerLoaderResult
 * @property {LoaderResultArgs | undefined} result
 * @property {boolean} cacheable
 * @property {string[]} notCacheableReasons
 * @property {string[]} fileDependencies
 * @property {string[]} contextDependencies
 * @property {string[]} missingDependencies
 * @property {string[]} buildDependencies
 * @property {number=} loaderIndex
 */

/**
 * Gives the thread's loader context what plugins added on the main thread:
 * plain data as copies, and for the rest a prototype that reports a read as
 * unsupported, so the module builds on the main thread where the real value is.
 * Present keys never reach the prototype, so the context's own reads stay fast.
 * @param {WorkerLoaderContext} loaderContext the thread's loader context
 * @param {PluginContextData} plugin what plugins added
 * @param {(error: Error) => Error} reportUnsupported records the read
 * @returns {void}
 */
const addPluginKeys = (loaderContext, plugin, reportUnsupported) => {
	for (const key of Object.keys(plugin.values)) {
		if (!Object.prototype.hasOwnProperty.call(loaderContext, key)) {
			Reflect.set(loaderContext, key, plugin.values[key]);
		}
	}
	const names = new Set(
		plugin.names.filter(
			(name) => !Object.prototype.hasOwnProperty.call(loaderContext, name)
		)
	);
	const symbols = new Set(plugin.symbols);
	if (names.size === 0 && symbols.size === 0) return;
	/**
	 * @param {string | symbol} key a key missing on the context
	 * @returns {boolean} whether a plugin added it on the main thread
	 */
	const isPluginKey = (key) =>
		typeof key === "symbol"
			? symbols.has(String(key.description))
			: names.has(key);
	/**
	 * @param {string | symbol} key the key the loader read
	 * @returns {never} always throws
	 */
	const fail = (key) => {
		throw reportUnsupported(
			new UnsupportedLoaderThreadApiError(
				`\`this${typeof key === "symbol" ? `[${String(key)}]` : `.${key}`}\` (added to the loader context by a plugin)`
			)
		);
	};
	Object.setPrototypeOf(
		loaderContext,
		new Proxy(Object.prototype, {
			get: (target, key, receiver) =>
				isPluginKey(key) ? fail(key) : Reflect.get(target, key, receiver),
			has: (target, key) =>
				isPluginKey(key) ? fail(key) : Reflect.has(target, key)
		})
	);
};

/**
 * @typedef {object} PluginContextData
 * @property {CloneableObject} values string keys holding plain data, copied to the thread
 * @property {string[]} names string keys a thread cannot have: a loader reading one builds its module on the main thread
 * @property {string[]} symbols descriptions of symbol keys, which a thread cannot have either
 */

/**
 * @typedef {object} LoaderWorkerData
 * @property {string} resource path + query of the resource
 * @property {string} resourcePath path of the resource
 * @property {string} resourceQuery query of the resource
 * @property {string} resourceFragment fragment of the resource
 * @property {string} context context directory for resolving
 * @property {LoaderItem[]} loaders loaders to run
 * @property {boolean} sourceMap whether source maps are enabled
 * @property {boolean} extractSourceMap whether to extract a source map from the resource
 * @property {boolean} useSourceMap whether the module uses source maps
 * @property {boolean} useSimpleSourceMap whether the module uses simple source maps
 * @property {boolean} validate whether loader options are validated
 * @property {import("../../declarations/WebpackOptions").Loader=} loader custom values available in the loader context
 * @property {PluginContextData} plugin what plugins added to the main-thread loader context
 * @property {string=} mode mode
 * @property {string=} target target
 * @property {boolean=} minimize minimize
 * @property {string} rootContext root context
 * @property {Environment=} environment environment
 * @property {boolean=} hot hot
 * @property {WorkerCompilation} compilation compilation snapshot
 */

const LOGGER_METHODS = [
	"error",
	"warn",
	"info",
	"log",
	"debug",
	"assert",
	"trace",
	"clear",
	"status",
	"group",
	"groupCollapsed",
	"groupEnd",
	"profile",
	"profileEnd",
	"time",
	"timeLog",
	"timeEnd",
	"timeAggregate",
	"timeAggregateEnd"
];

/**
 * Reads a resource and extracts its source map when asked.
 * @param {LoaderContext} context the RPC context
 * @param {LoaderWorkerData} data the job
 * @param {string} resourcePath the path to read, as the pitch phase left it
 * @returns {Promise<{ source: string | Buffer, map: RawSourceMap | string | undefined }>} the resource
 */
const readResource = async (context, data, resourcePath) => {
	// A pitch may leave a path with a scheme; only the main thread's
	// `readResource` taps can read that, as on the main-thread path
	const source = getScheme(resourcePath)
		? await context.callMain("readResource", [resourcePath]).then((result) => {
				const value = /** @type {string | Buffer} */ (result);
				return value instanceof Uint8Array && !Buffer.isBuffer(value)
					? Buffer.from(value)
					: value;
			})
		: await /** @type {Promise<Buffer>} */ (
				new Promise((resolve, reject) => {
					fs.readFile(resourcePath, (error, result) =>
						error ? reject(error) : resolve(result)
					);
				})
			);
	if (!data.extractSourceMap) return { source, map: undefined };

	const extractSourceMap = require("../module/extractSourceMap");

	if (!data.useSourceMap && !data.useSimpleSourceMap) {
		return {
			source: extractSourceMap.removeSourceMappingURL(source),
			map: undefined
		};
	}
	try {
		const result = await extractSourceMap(
			source,
			resourcePath,
			(resourcePath) =>
				/** @type {Promise<string | Buffer>} */ (
					context.callMain("readResource", [resourcePath]).then(
						(result) => {
							const value = /** @type {string | Buffer} */ (result);
							return value instanceof Uint8Array && !Buffer.isBuffer(value)
								? Buffer.from(value)
								: value;
						},
						(/** @type {ThrownValue} */ error) => {
							throw new Error(
								`Failed to parse source map. ${toError(error).message}`
							);
						}
					)
				)
		);
		return { source: result.source, map: result.sourceMap };
	} catch (error) {
		context.callMainNoWait("emitWarning", [encodeError(toError(error))]);
		return { source, map: undefined };
	}
};

/**
 * The context thread-side loaders receive. It mirrors the subset thread-loader supports.
 * @param {LoaderContext} context the RPC context
 * @param {LoaderWorkerData} data the job
 * @returns {{ loaderContext: WorkerLoaderContext, buildDependencies: string[], state: { unsupported: (Error & { loader?: string }) | undefined, internal: boolean } }} the loader context, and what the loader did that must run on the main thread
 */
const createLoaderContext = (context, data) => {
	/** @type {string[]} */
	const buildDependencies = [];
	/** @type {Map<string, import("../logging/Logger").Logger>} */
	const loggers = new Map();
	/** @type {{ unsupported: (Error & { loader?: string }) | undefined, internal: boolean }} */
	const state = { unsupported: undefined, internal: false };
	/**
	 * Records the first thing the running loader did that needs the main
	 * thread, which then builds the module and later ones with that loader.
	 * @param {Error} error what the loader did
	 * @returns {Error} the same error, for the caller to throw
	 */
	const reportUnsupported = (error) => {
		if (state.unsupported !== undefined) return error;
		const loader = loaderContext.loaders[loaderContext.loaderIndex];
		/** @type {Error & { loader?: string }} */ (error).loader =
			loader && /** @type {{ path?: string }} */ (loader).path;
		state.unsupported = error;
		return error;
	};
	const remote = createRemoteClient(
		(op) => /** @type {RemoteReply} */ (context.callMainSync("remote", [op])),
		reportUnsupported,
		(api) => {
			// The first one per job is enough: the main thread tells once per loader
			if (state.internal) return;
			state.internal = true;
			context.callMainNoWait("internalApi", [api, loaderContext.loaderIndex]);
		}
	);
	/**
	 * Adds what a main-thread resolve recorded, failed lookups included, to this
	 * context before the loader goes on, so it owns those dependencies.
	 * @param {Promise<CloneableValue>} reply the RPC reply
	 * @returns {Promise<string | false>} the resolved path
	 */
	const resolveOnMain = (reply) =>
		reply.then((value) => {
			const [error, result, files, directories, missing] =
				/** @type {ResolveReply} */ (value);
			for (const file of files) loaderContext.addDependency(file);
			for (const directory of directories) {
				loaderContext.addContextDependency(directory);
			}
			for (const file of missing) loaderContext.addMissingDependency(file);
			if (error !== null) throw decodeError(error);
			return /** @type {string | false} */ (result);
		});
	/** @type {WorkerLoaderContext} */
	const loaderContext = {
		version: 2,
		getOptions: (schema, configuration, check) => {
			let { options } = loaderContext.loaders[loaderContext.loaderIndex];
			if (typeof options === "string") {
				if (options.startsWith("{") && options.endsWith("}")) {
					try {
						options = /** @type {LoaderOptions} */ (parseJson(options));
					} catch (error) {
						throw new Error(
							`Cannot parse string options: ${toError(error).message}`,
							{ cause: error }
						);
					}
				} else {
					options = querystring.parse(options, "&", "=", { maxKeys: 0 });
				}
			}
			if (options === null || options === undefined) options = {};
			if (schema && data.validate) {
				const validateSchema = require("../util/validateSchema");

				validateSchema(
					schema,
					/** @type {ValidatedValue} */ (options),
					configuration,
					check,
					{
						name: "Loader",
						baseDataPath: "options"
					}
				);
			}
			return options;
		},
		emitWarning: (/** @type {Error | string} */ warning) => {
			context.callMainNoWait("emitWarning", [
				encodeError(toError(warning)),
				loaderContext.loaderIndex
			]);
		},
		emitError: (/** @type {Error | string} */ error) => {
			context.callMainNoWait("emitError", [
				encodeError(toError(error)),
				loaderContext.loaderIndex
			]);
		},
		getLogger: (name = "webpack") => {
			const loggerIndex = loaderContext.loaderIndex;
			/**
			 * @param {string} loggerName logger name
			 * @returns {import("../logging/Logger").Logger} the facade
			 */
			const create = (loggerName) => {
				const loggerKey = `${loggerIndex}|${loggerName}`;
				const cached = loggers.get(loggerKey);
				if (cached !== undefined) return cached;
				context.callMainNoWait("getLogger", [loggerName, loggerIndex]);
				/** @type {Record<string, (...args: CloneableValue[]) => void>} */
				const methods = {};
				for (const method of LOGGER_METHODS) {
					methods[method] = (...args) => {
						context.callMainNoWait("logger", [
							loggerName,
							method,
							args,
							loggerIndex
						]);
					};
				}
				const created = /** @type {Logger} */ (
					/** @type {Partial<Logger>} */ (methods)
				);
				created.getChildLogger = (childName) =>
					create(
						`${loggerName}/${
							typeof childName === "function" ? childName() : childName
						}`
					);
				loggers.set(loggerKey, created);
				return created;
			};
			return create(name);
		},
		resolve: (resolveContext, request, callback) => {
			resolveOnMain(
				context.callMain("resolve", [resolveContext, request])
			).then(
				(result) => callback(null, /** @type {string} */ (result)),
				(/** @type {ThrownValue} */ error) => callback(toError(error))
			);
		},
		getResolve: (options) => (resolveContext, request, callback) => {
			const promise = resolveOnMain(
				context.callMain("getResolve", [
					asCloneable(options),
					resolveContext,
					request
				])
			);
			if (callback) {
				promise.then(
					(result) => callback(null, /** @type {string} */ (result)),
					(/** @type {ThrownValue} */ error) => callback(toError(error))
				);
				return;
			}
			return /** @type {Promise<string>} */ (promise);
		},
		loadModule: (request, callback) => {
			context.callMain("loadModule", [request]).then(
				(result) => {
					const values =
						/** @type {[string | Buffer | undefined, string | RawSourceMap | undefined]} */ (
							result
						);
					const source = values[0];
					callback(
						null,
						source instanceof Uint8Array && !Buffer.isBuffer(source)
							? Buffer.from(source)
							: source,
						values[1]
					);
				},
				(/** @type {ThrownValue} */ error) => callback(toError(error))
			);
		},
		importModule: (request, options, callback) => {
			const promise = context.callMain("importModule", [request, options]);
			if (callback) {
				promise.then(
					(result) => callback(null, result),
					(/** @type {ThrownValue} */ error) => callback(toError(error))
				);
				return;
			}
			return promise;
		},
		exec: (/** @type {string} */ code, /** @type {string} */ filename) => {
			const NodeModule = /** @type {NodeModuleConstructor} */ (NativeModule);
			const module =
				// The loader context as parent, as on the main thread
				new NodeModule(filename, loaderContext);
			module.paths = NodeModule._nodeModulePaths(loaderContext.context);
			module.filename = filename;
			module._compile(code, filename);
			return module.exports;
		},
		addBuildDependency: (/** @type {string} */ filename) => {
			buildDependencies.push(filename);
		},
		fs,
		options: { context: data.rootContext },
		utils: {
			absolutify: (
				/** @type {string} */ context,
				/** @type {string} */ request
			) => absolutify(context, request),
			contextify: (
				/** @type {string} */ context,
				/** @type {string} */ request
			) => contextify(context, request),
			createHash: (type) =>
				createHash(type || data.compilation.outputOptions.hashFunction)
		},
		webpack: true,
		mode: data.mode,
		sourceMap: data.sourceMap,
		target: data.target,
		minimize: data.minimize,
		resourceQuery: data.resourceQuery,
		resourceFragment: data.resourceFragment,
		resourcePath: data.resourcePath,
		environment: data.environment,
		rootContext: data.rootContext,
		hot: data.hot,
		context: data.context,
		hashFunction: data.compilation.outputOptions.hashFunction,
		hashDigest: data.compilation.outputOptions.hashDigest,
		hashDigestLength: data.compilation.outputOptions.hashDigestLength,
		hashSalt: data.compilation.outputOptions.hashSalt,
		_compilation: remote.compilation,
		loaders: data.loaders,
		loaderIndex: 0,
		_compiler: remote.compiler,
		_module: remote.module,
		// The loader runner replaces these before any loader runs
		addDependency: () => {},
		addContextDependency: () => {},
		addMissingDependency: () => {},
		emitFile: () => {
			throw reportUnsupported(
				new UnsupportedLoaderThreadApiError("`this.emitFile`")
			);
		}
	};
	Object.assign(loaderContext, data.loader);
	addPluginKeys(loaderContext, data.plugin, reportUnsupported);
	loaderContext.target = data.target;
	loaderContext.environment = data.environment;
	return { loaderContext, buildDependencies, state };
};

/**
 * Runs a loader chain in a worker.
 * @param {LoaderContext} context the RPC context
 * @param {LoaderWorkerData} data the job
 * @returns {Promise<LoaderResult>} the loader result
 */
const runLoadersInWorker = async (context, data) => {
	const { loaderContext, buildDependencies, state } = createLoaderContext(
		context,
		data
	);
	return new Promise((resolve, reject) => {
		runLoaders(
			{
				resource: data.resource,
				resourceContext: data.context,
				loaders: data.loaders,
				context: loaderContext,
				// Read only when no pitch answered, and the path the pitch phase left
				// A path with a scheme is the `readResource` taps' to depend on
				processResource: (ctx, resourcePath, callback) => {
					if (!getScheme(resourcePath)) {
						ctx.addDependency(resourcePath);
					}
					readResource(context, data, resourcePath).then(
						(resource) => callback(null, resource.source, resource.map),
						(/** @type {ThrownValue} */ error) => callback(toError(error))
					);
				}
			},
			(error, result) => {
				// Even when the loader caught it: the result could depend on what failed
				if (state.unsupported !== undefined) {
					reject(state.unsupported);
					return;
				}
				if (error) {
					const loaderError =
						/** @type {Error & { loaderIndex?: number, buildDependencies?: string[] }} */ (
							toError(error)
						);
					if (result) {
						Object.assign(loaderError, {
							cacheable: result.cacheable,
							notCacheableReasons: result.notCacheableReasons || [],
							fileDependencies: result.fileDependencies || [],
							contextDependencies: result.contextDependencies || [],
							missingDependencies: result.missingDependencies || [],
							buildDependencies
						});
					} else {
						loaderError.buildDependencies = buildDependencies;
					}
					loaderError.loaderIndex = loaderContext.loaderIndex;
					loaderError.message = `Loader thread (worker ${context.workerId}): ${loaderError.message}`;
					reject(loaderError);
					return;
				}
				if (!result) {
					reject(new Error("Loader runner returned no result"));
					return;
				}
				const {
					result: loaderResult,
					cacheable,
					fileDependencies,
					contextDependencies,
					missingDependencies
				} = result;
				resolve({
					result: loaderResult,
					cacheable: cacheable === undefined ? true : cacheable,
					notCacheableReasons: [...(result.notCacheableReasons || [])],
					fileDependencies: [...fileDependencies],
					contextDependencies: [...contextDependencies],
					missingDependencies: [...missingDependencies],
					buildDependencies
				});
			}
		);
	});
};

module.exports.runLoaders = runLoadersInWorker;
