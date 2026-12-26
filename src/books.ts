import { SpotClient as Htx } from "@siebly/htx-api";
import { RestClient as Hyperliquid } from "@siebly/hyperliquid-api";
import { SpotClient as Kraken } from "@siebly/kraken-api";
import { MainClient as Binance } from "binance";
import { RestClientV3 as Bitget } from "bitget-api";
import { RestClientV5 as Bybit } from "bybit-api";
import { CBAdvancedTradeClient as Coinbase } from "coinbase-api";
import { RestClient as Gate } from "gateio-api";
import { SpotClient as Kucoin } from "kucoin-api";
import { RestClient as Okx } from "okx-api";
import { type Book, market, positive, type Venue, venues } from "./market.js";

export const transport = {
	customFetchFn: (url: string, init: RequestInit) =>
		fetch(url, {
			...init,
			redirect: "error",
			signal: init.signal ?? AbortSignal.timeout(10000),
		}),
};
export function check(success: unknown): asserts success {
	if (!success) throw new Error("Invalid exchange response");
}
async function request(venue: Venue, symbol: string) {
	switch (venue) {
		case "gateio":
			return new Gate(transport).getSpotOrderBook({
				currency_pair: symbol,
				limit: 20,
			});
		case "kucoin": {
			const r = await new Kucoin(transport).getOrderBookLevel20({ symbol });
			check(r.code === "200000");
			return r.data;
		}
		case "coinbase":
			return (
				await new Coinbase(transport).getPublicProductBook({
					product_id: symbol,
					limit: 20,
				})
			).pricebook;
		case "hyperliquid": {
			const { levels } = await new Hyperliquid(transport).getOrderBook({
				coin: symbol,
			});
			return { bids: levels[0], asks: levels[1] };
		}
		case "kraken": {
			const r = await new Kraken(transport).getOrderBook({
				pair: symbol,
				count: 20,
			});
			check(!r.error.length);
			return Object.values(r.result)[0];
		}
		case "htx": {
			const r = await new Htx(transport).getMarketDepth({
				symbol,
				type: "step0",
				depth: 20,
			});
			check(r.status === "ok");
			return r.tick;
		}
		case "binance":
			return new Binance(transport).getOrderBook({ symbol, limit: 20 });
		case "bybit": {
			const r = await new Bybit(transport).getOrderbook({
				category: "spot",
				symbol,
				limit: 20,
			});
			check(r.retCode === 0);
			return { bids: r.result.b, asks: r.result.a };
		}
		case "okx":
			return (
				await new Okx(transport).getOrderBook({ instId: symbol, sz: "20" })
			)[0];
		case "bitget": {
			const r = await new Bitget(transport).getOrderBook({
				symbol,
				category: "SPOT",
				limit: "20",
			});
			check(r.code === "00000");
			return { bids: r.data.b, asks: r.data.a };
		}
	}
}

function numeric(value: unknown) {
	check(typeof value === "number" || typeof value === "string");
	return positive(Number(value));
}

function levels(rows: unknown, direction: number) {
	check(Array.isArray(rows) && rows.length);
	return rows
		.map((row) => {
			const [price, size] = Array.isArray(row)
				? row
				: [row.price ?? row.px, row.size ?? row.sz];
			return { price: numeric(price), size: numeric(size) };
		})
		.sort((a, b) => direction * (a.price - b.price))
		.slice(0, 20);
}

export async function fetchBook(venue: Venue, base = "BTC"): Promise<Book> {
	const info = market(venue, base);
	try {
		const raw = await request(venue, info.symbol);
		check(raw);
		const bids = levels(raw.bids, -1),
			asks = levels(raw.asks, 1);
		check(bids[0] && asks[0] && bids[0].price < asks[0].price);
		return { ...info, bids, asks };
	} catch {
		throw new Error(`${venue} L2 request failed or book invalid`);
	}
}
export async function fetchBooks(
	base = "BTC",
	selected: readonly Venue[] = venues,
) {
	const results = await Promise.allSettled(
		selected.map((venue) => fetchBook(venue, base)),
	);
	const books: Book[] = [],
		errors: Venue[] = [];
	results.forEach((result, i) => {
		if (result.status === "fulfilled") books.push(result.value);
		else if (selected[i]) errors.push(selected[i]);
	});
	return { books, errors };
}
