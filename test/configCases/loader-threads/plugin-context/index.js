const fs = require("fs");
const path = require("path");

it("copies plain data a plugin put on the loader context to the thread", () => {
	expect(require("./data.txt")).toBe("data:42:thread");
});

it("builds on the main thread when a loader reads a plugin's symbol", () => {
	expect(require("./symbol.txt")).toBe("symbol:from-plugin:main");
});

it("builds on the main thread when a loader calls a plugin's function", () => {
	expect(require("./function.txt")).toBe("function:from-plugin:main");
});

it("builds on the main thread when a loader emits a file", () => {
	expect(require("./emit.txt")).toBe("emit:main");
	expect(
		fs.readFileSync(path.join(__dirname, "emitted.txt"), "utf8").trim()
	).toBe("emit");
});
