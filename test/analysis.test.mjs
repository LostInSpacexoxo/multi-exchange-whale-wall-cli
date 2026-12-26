import assert from "node:assert/strict";
import test from "node:test";
import {
	clusterWalls,
	detectWalls,
	planOrder,
	WallTracker,
} from "../dist/index.js";

const book = {
	venue: "binance",
	base: "BTC",
	symbol: "BTCUSDT",
	bids: [
		{ price: 100, size: 10 },
		{ price: 99, size: 1 },
		{ price: 98, size: 1 },
	],
	asks: [
		{ price: 101, size: 1 },
		{ price: 102, size: 2 },
		{ price: 103, size: 1 },
	],
};
test("uses per-side median and absolute threshold as alternatives", () => {
	const walls = detectWalls(book, { topN: 3, multiple: 5, minUsd: 200 });
	assert.deepEqual(
		walls.map((w) => [w.side, w.price, w.median]),
		[
			["bid", 100, 99],
			["ask", 102, 103],
		],
	);
	assert.equal(detectWalls(book, { topN: 1, multiple: 2 }).length, 0);
	assert.throws(() => detectWalls(book, { topN: 0 }));
});
test("clusters stay inside an anchored band and separate sides and assets", () => {
	const [w] = detectWalls(book);
	const clusters = clusterWalls(
		[
			w,
			{ ...w, venue: "bybit", price: 100.05 },
			{ ...w, price: 100.11 },
			{ ...w, side: "ask" },
			{ ...w, base: "ETH" },
		],
		10,
	);
	assert.equal(clusters.length, 4);
	const group = clusters.find((c) => c.venues.length === 2);
	assert.equal(group.kind, "support");
	assert.equal(group.notional, 2000);
});
test("failed polls are skipped, pulls count once, window expires", () => {
	const tracker = new WallTracker(4);
	const empty = { ...book, bids: book.bids.slice(1) };
	assert.equal(tracker.observe(book)[0].observations, 1);
	tracker.observe(book);
	assert.deepEqual(tracker.observe({ ...empty, venue: "bybit" }), []);
	const [pull] = tracker.observe(empty);
	assert.equal(pull.present, false);
	assert.equal(pull.persistence, 2 / 3);
	assert.equal(pull.pullRate, 0.5);
	assert.ok(Math.abs(pull.spoofScore - 5 / 12) < 1e-10);
	assert.equal(tracker.observe(empty)[0].pulls, 1);
	tracker.observe(empty);
	assert.deepEqual(tracker.observe(empty), []);
});
const input = {
	venue: "okx",
	base: "BTC",
	side: "bid",
	strategy: "front-run",
	wallPrice: "100.10",
	tick: "0.05",
	lot: "0.01",
	quantity: "0.029",
	persistence: 0.9,
};
test("rounds decimals down in size, one tick inside or behind", () => {
	const plan = planOrder(input);
	assert.deepEqual(
		[plan.price, plan.quantity, plan.notional, plan.side, plan.postOnly],
		["100.15", "0.02", "2.003", "buy", true],
	);
	assert.equal(planOrder({ ...input, side: "ask" }).price, "100.05");
	assert.equal(
		planOrder({ ...input, strategy: "fade", persistence: 0.2 }).price,
		"100.05",
	);
	assert.equal(
		planOrder({ ...input, strategy: "fade", side: "ask", persistence: 0.2 })
			.price,
		"100.15",
	);
	for (const bad of [
		{ tick: "0" },
		{ quantity: "0.001" },
		{ persistence: 0.2 },
		{ lot: "NaN" },
		{ wallPrice: "0.01", side: "ask" },
	])
		assert.throws(() => planOrder({ ...input, ...bad }));
});
