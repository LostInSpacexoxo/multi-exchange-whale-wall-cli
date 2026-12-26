export const venues = [
	"gateio",
	"kucoin",
	"coinbase",
	"hyperliquid",
	"kraken",
	"htx",
	"binance",
	"bybit",
	"okx",
	"bitget",
] as const;
export type Venue = (typeof venues)[number];
export function venueOf(value: string): Venue {
	const venue = venues.find((v) => v === value);
	if (!venue) throw new Error("Unknown venue");
	return venue;
}

export function market(venue: Venue, base: string) {
	venueOf(venue);
	if (!/^[A-Z][A-Z0-9]{0,14}$/.test(base))
		throw new Error("Expected an uppercase base asset");
	const symbols = {
		gateio: `${base}_USDT`,
		kucoin: `${base}-USDT`,
		coinbase: `${base}-USD`,
		hyperliquid: base,
		kraken: `${base === "BTC" ? "XBT" : base}USD`,
		htx: `${base.toLowerCase()}usdt`,
		binance: `${base}USDT`,
		bybit: `${base}USDT`,
		okx: `${base}-USDT`,
		bitget: `${base}USDT`,
	};
	return { venue, base, symbol: symbols[venue] };
}
export type Market = ReturnType<typeof market>;
export interface Level {
	price: number;
	size: number;
}
export interface Book extends Market {
	bids: Level[];
	asks: Level[];
}
export type Side = "bid" | "ask";
export function positive(n: number) {
	if (!Number.isFinite(n) || n <= 0)
		throw new Error("Expected a finite positive number");
	return n;
}
export function count(n: number) {
	if (!Number.isSafeInteger(positive(n)))
		throw new Error("Expected a positive integer");
	return n;
}
