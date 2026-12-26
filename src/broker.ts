import { createHash, randomUUID } from "node:crypto";
import { SpotClient as Htx } from "@siebly/htx-api";
import { RestClient as Hyperliquid } from "@siebly/hyperliquid-api";
import { SpotClient as Kraken } from "@siebly/kraken-api";
import { MainClient as Binance } from "binance";
import { RestClientV2 as Bitget } from "bitget-api";
import { RestClientV5 as Bybit } from "bybit-api";
import { CBAdvancedTradeClient as Coinbase } from "coinbase-api";
import { RestClient as Gate } from "gateio-api";
import { SpotClient as Kucoin } from "kucoin-api";
import { RestClient as Okx } from "okx-api";
import { check, transport } from "./books.js";
import type { Venue } from "./market.js";
import type { OrderPlan } from "./plan.js";

export function credentials(venue: Venue) {
	function required(suffix: string) {
		const key = `${venue.toUpperCase()}_${suffix}`;
		const value = process.env[key];
		if (!value?.trim()) throw new Error(`Missing ${key}`);
		return value;
	}
	const apiKey =
		venue === "hyperliquid" ? required("PRIVATE_KEY") : required("API_KEY");
	const apiSecret =
		venue === "hyperliquid" ? undefined : required("API_SECRET");
	const apiPass = ["okx", "bitget", "kucoin"].includes(venue)
		? required("API_PASSPHRASE")
		: undefined;
	const account = venue === "htx" ? required("ACCOUNT_ID") : "";
	const owner = createHash("sha256")
		.update(JSON.stringify([venue, apiKey, account]))
		.digest("hex");
	return { owner, apiKey, apiSecret, apiPass, account };
}

interface Broker {
	place(plan: OrderPlan): Promise<unknown>;
	cancel(symbol: string, id: string): Promise<boolean>;
}
export function broker(
	venue: Venue,
	auth: ReturnType<typeof credentials>,
): Broker {
	const { apiKey, apiSecret, apiPass, account } = auth;
	const options = { ...transport, apiKey, apiSecret };
	switch (venue) {
		case "gateio": {
			const client = new Gate(options);
			return {
				async place({ symbol, side, price, quantity }) {
					return (
						await client.submitSpotOrder({
							currency_pair: symbol,
							side,
							type: "limit",
							price,
							amount: quantity,
							time_in_force: "poc",
						})
					).id;
				},
				async cancel(symbol, id) {
					const r = await client.cancelSpotOrder({
						currency_pair: symbol,
						order_id: id,
					});
					return r.id === id && r.status === "cancelled";
				},
			};
		}
		case "kucoin": {
			const client = new Kucoin({ ...options, apiPassphrase: apiPass });
			return {
				async place({ symbol, side, price, quantity }) {
					const r = await client.submitHFOrder({
						symbol,
						side,
						type: "limit",
						price,
						size: quantity,
						postOnly: true,
						clientOid: randomUUID(),
					});
					check(r.code === "200000");
					return r.data.orderId;
				},
				async cancel(symbol, id) {
					const r = await client.cancelHFOrder({ symbol, orderId: id });
					return r.code === "200000" && r.data.orderId === id;
				},
			};
		}
		case "coinbase": {
			const client = new Coinbase(options);
			return {
				async place({ symbol, side, price, quantity }) {
					const r = await client.submitOrder({
						product_id: symbol,
						side: side === "buy" ? "BUY" : "SELL",
						order_configuration: {
							limit_limit_gtc: {
								base_size: quantity,
								limit_price: price,
								post_only: true,
							},
						},
					});
					check(r.success);
					return r.success_response?.order_id;
				},
				async cancel(_symbol, id) {
					const r = await client.cancelOrders({ order_ids: [id] });
					return r.results.some(
						(result) => result.order_id === id && result.success,
					);
				},
			};
		}
		case "hyperliquid": {
			const client = new Hyperliquid({ ...transport, privateKey: apiKey });
			return {
				async place({ symbol, side, price, quantity }) {
					const r = await client.submitOrder({
						orders: [
							{
								a: symbol,
								b: side === "buy",
								p: price,
								s: quantity,
								r: false,
								t: { limit: { tif: "Alo" } },
							},
						],
					});
					check(r.status === "ok");
					const status = r.response.data.statuses[0];
					check(status && typeof status === "object" && "resting" in status);
					return status.resting.oid;
				},
				async cancel(symbol, id) {
					const o = Number(id);
					check(Number.isSafeInteger(o));
					const r = await client.cancelOrders({ cancels: [{ a: symbol, o }] });
					return r.status === "ok" && r.response.data.statuses[0] === "success";
				},
			};
		}
		case "kraken": {
			const client = new Kraken(options);
			return {
				async place({ symbol, side, price, quantity }) {
					const r = await client.submitOrder({
						pair: symbol,
						type: side,
						ordertype: "limit",
						price,
						volume: quantity,
						oflags: "post",
					});
					check(!r.error.length);
					return r.result.txid[0];
				},
				async cancel(_symbol, id) {
					const r = await client.cancelOrder({ txid: id });
					return !r.error.length && r.result.count === 1 && !r.result.pending;
				},
			};
		}
		case "htx": {
			const client = new Htx(options);
			return {
				async place({ symbol, side, price, quantity }) {
					const r = await client.submitOrder({
						symbol,
						"account-id": account,
						type: side === "buy" ? "buy-limit-maker" : "sell-limit-maker",
						price,
						amount: quantity,
					});
					check(r.status === "ok");
					return r.data;
				},
				async cancel(symbol, id) {
					const r = await client.cancelOrderById({ orderId: id, symbol });
					return r.status === "ok" && r.data === id;
				},
			};
		}
		case "binance": {
			const client = new Binance({
				...transport,
				api_key: apiKey,
				api_secret: apiSecret,
			});
			return {
				async place({ symbol, side, price, quantity }) {
					const r = await client.submitNewOrder({
						symbol,
						side: side === "buy" ? "BUY" : "SELL",
						type: "LIMIT_MAKER",
						price,
						quantity,
					});
					return r.orderId;
				},
				async cancel(symbol, id) {
					const r = await client.cancelOrder({ symbol, orderId: id });
					return String(r.orderId) === id && r.status === "CANCELED";
				},
			};
		}
		case "bybit": {
			const client = new Bybit({
				...transport,
				key: apiKey,
				secret: apiSecret,
			});
			return {
				async place({ symbol, side, price, quantity }) {
					const r = await client.submitOrder({
						category: "spot",
						symbol,
						side: side === "buy" ? "Buy" : "Sell",
						orderType: "Limit",
						price,
						qty: quantity,
						timeInForce: "PostOnly",
					});
					check(r.retCode === 0);
					return r.result.orderId;
				},
				async cancel(symbol, id) {
					const r = await client.cancelOrder({
						category: "spot",
						symbol,
						orderId: id,
					});
					return r.retCode === 0 && r.result.orderId === id;
				},
			};
		}
		case "okx": {
			const client = new Okx({ ...options, apiPass });
			return {
				async place({ symbol, side, price, quantity }) {
					const [r] = await client.submitOrder({
						instId: symbol,
						tdMode: "cash",
						side,
						ordType: "post_only",
						px: price,
						sz: quantity,
					});
					check(r?.sCode === "0");
					return r.ordId;
				},
				async cancel(symbol, id) {
					const [r] = await client.cancelOrder({ instId: symbol, ordId: id });
					return r?.sCode === "0" && r.ordId === id;
				},
			};
		}
		case "bitget": {
			const client = new Bitget({ ...options, apiPass });
			return {
				async place({ symbol, side, price, quantity }) {
					const r = await client.spotSubmitOrder({
						symbol,
						side,
						orderType: "limit",
						price,
						size: quantity,
						force: "post_only",
					});
					check(r.code === "00000");
					return r.data.orderId;
				},
				async cancel(symbol, id) {
					const r = await client.spotCancelOrder({ symbol, orderId: id });
					return r.code === "00000" && r.data.orderId === id;
				},
			};
		}
	}
}
