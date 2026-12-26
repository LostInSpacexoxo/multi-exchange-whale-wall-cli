import assert from "node:assert/strict";
import test from "node:test";
import { fetchBooks, venues } from "../dist/index.js";
import { server } from "./server.mjs";

const bids = [
		["99", "1"],
		["100", "2"],
	],
	asks = [["101", "3"]];
const fixtures = {
	"/spot/order_book": { bids, asks },
	"/api/v1/market/orderbook/level2_20": {
		code: "200000",
		data: { bids, asks },
	},
	"/api/v3/brokerage/market/product_book": {
		pricebook: {
			bids: [{ price: "100", size: "2" }],
			asks: [{ price: "101", size: "3" }],
		},
	},
	"/info": { levels: [[{ px: "100", sz: "2" }], [{ px: "101", sz: "3" }]] },
	"/0/public/Depth": {
		error: [],
		result: { XXBTZUSD: { bids: [["100", "2", 1]], asks: [["101", "3", 1]] } },
	},
	"/market/depth": {
		status: "ok",
		tick: { bids: [[100, 2]], asks: [[101, 3]] },
	},
	"/api/v3/depth": { bids, asks },
	"/v5/market/orderbook": { retCode: 0, result: { b: bids, a: asks } },
	"/api/v5/market/books": { code: "0", msg: "", data: [{ bids, asks }] },
	"/api/v3/market/orderbook": { code: "00000", data: { b: bids, a: asks } },
};
test("keyless SDK snapshots on ten public L2 routes", async (t) => {
	const seen = await server(
		t,
		({ path }) =>
			Object.entries(fixtures).find(([suffix]) => path.endsWith(suffix))?.[1],
	);
	const { books, errors } = await fetchBooks();
	assert.deepEqual(errors, [], seen.map((r) => r.path).join(","));
	assert.deepEqual(
		books.map((b) => b.venue),
		venues,
	);
	for (const book of books) {
		assert.deepEqual(book.bids[0], { price: 100, size: 2 });
		assert.deepEqual(book.asks[0], { price: 101, size: 3 });
	}
	for (const { headers, query } of seen)
		assert.doesNotMatch(
			Object.keys({ ...headers, ...query }).join(","),
			/api[-_]?key|authorization|signature|access-key/i,
		);
});
test("isolates HTTP errors, malformed and crossed books", async (t) => {
	await server(t, ({ path }) =>
		path.endsWith("/api/v3/depth")
			? { bids, asks }
			: path.endsWith("order_book")
				? { asks: bids, bids: asks }
				: path.endsWith("/market/depth")
					? { status: "ok", tick: { bids: [["nan", 1]], asks } }
					: undefined,
	);
	const result = await fetchBooks("BTC", [
		"binance",
		"gateio",
		"htx",
		"kucoin",
	]);
	assert.deepEqual(result.errors, ["gateio", "htx", "kucoin"]);
	assert.equal(result.books.length, 1);
});
