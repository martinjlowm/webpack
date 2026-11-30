it("runs loader chains in threads by default when experiments.threads is on", () => {
	expect(require("./a.txt")).toBe("a:thread");
});

it("keeps a rule with `threads: false` on the main thread", () => {
	expect(require("./b.txt")).toBe("b:main");
});
