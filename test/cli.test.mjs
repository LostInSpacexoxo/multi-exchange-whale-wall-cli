import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { run } from "../dist/commands.js";
import { server } from "./server.mjs";

function capture(t) {
	const output = [];
	t.mock.method(console, "log", (line) => output.push(JSON.parse(line)));
	return output;
}
test("watch emits a snapshot per poll, skipping failed observations", async (t) => {
	let n = 0;
	await server(t, () => {
		n++;
		if (n === 2) return;
		return { bids: [["100", n === 1 ? "5" : "1"]], asks: [["101", "1"]] };
	});
	const output = capture(t);
	assert.equal(
		await run([
			"watch",
			"--venues",
			"binance",
			"--min-usd",
			"200",
			"--count",
			"3",
			"--interval-ms",
			"1",
		]),
		0,
	);
	assert.equal(output.length, 3);
	assert.deepEqual(output[1].errors, ["binance"]);
	assert.equal(output[2].walls[0].pullRate, 1);
	assert.equal(output[2].walls[0].observations, 2);
	assert.equal(output[2].clusters.length, 0);
});

test("scan JSON and NDJSON include partial errors and clusters", async (t) => {
	await server(t, ({ path }) =>
		path.endsWith("depth")
			? { bids: [[100, 10]], asks: [[101, 1]] }
			: undefined,
	);
	const output = capture(t);
	const args = [
		"scan",
		"--venues",
		"binance,gateio",
		"--min-usd",
		"500",
		"--format",
	];
	assert.equal(await run([...args, "json"]), 0);
	assert.deepEqual(output[0].errors, ["gateio"]);
	assert.equal(output[0].walls.length, 1);
	assert.equal(await run([...args, "ndjson"]), 0);
	assert.deepEqual(
		output.slice(1).map((r) => r.type),
		["snapshot", "wall", "cluster"],
	);
	assert.equal(
		await run(["scan", "--venues", "gateio", "--format", "json"]),
		1,
	);
});

test("CLI defaults to offline plans, rejects unknown and duplicate flags and warns before live", async (t) => {
	const seen = await server(t, () => undefined);
	const output = capture(t);
	const warnings = [];
	t.mock.method(console, "error", (line) => warnings.push(line));
	const args = [
		"plan",
		"--venue",
		"hyperliquid",
		"--strategy",
		"fade",
		"--side",
		"ask",
		"--persistence",
		"0.1",
		"--wall-price",
		"100",
		"--tick",
		"0.5",
		"--lot",
		"0.01",
		"--qty",
		"0.123",
		"--journal",
		"missing.sqlite",
	];
	assert.equal(await run(args), 0);
	assert.equal(output[0].live, false);
	assert.equal(output[0].plan.price, "100.5");
	assert.equal(output[0].plan.quantity, "0.12");
	await assert.rejects(
		run([...args, "--api-key", "placeholder"]),
		/Invalid arguments/,
	);
	await assert.rejects(run([...args, "--tick", "0.1"]), /Invalid arguments/);
	await assert.rejects(run([...args, "--live"]), /confirm/);
	await assert.rejects(run([...args, "--live", "--confirm"]), /Missing/);
	assert.match(warnings[0], /SIEBLY.*0\.1%/);
	assert.equal(
		await run([
			"cancel-owned",
			"--venue",
			"htx",
			"--journal",
			"missing.sqlite",
		]),
		0,
	);
	assert.deepEqual(output[1].orders, []);
	assert.equal(seen.length, 0);
});

test("live tests refuse to start by default", () => {
	const env = { ...process.env };
	delete env.RUN_LIVE_TESTS;
	const result = spawnSync(process.execPath, ["scripts/live.mjs"], {
		env,
		encoding: "utf8",
	});
	assert.equal(result.status, 1);
	assert.match(result.stderr, /RUN_LIVE_TESTS=1/);
});
