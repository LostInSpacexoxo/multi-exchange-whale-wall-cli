if (process.env.RUN_LIVE_TESTS !== "1") {
	console.error("Set RUN_LIVE_TESTS=1 to enable public L2 requests.");
	process.exit(1);
}
const { fetchBook, venues } = await import("../dist/index.js");
await Promise.all(
	venues.map(async (venue) => {
		try {
			const book = await fetchBook(venue);
			console.log(
				`${venue} PASS ${book.symbol} ${book.bids.length} bids ${book.asks.length} asks`,
			);
		} catch {
			console.error(`${venue} FAIL no valid book`);
			process.exitCode = 1;
		}
	}),
);
