import assert from "node:assert/strict";
import { generateKeyPairSync, randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { cancelOwned, executeOrder, venues } from "../dist/index.js";
import { metadata, server } from "./server.mjs";

function setup(t, venue = "binance") {
	const dir = mkdtempSync(join(tmpdir(), "walls-"));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	const prefix = `${venue.toUpperCase()}_`;
	const fresh = () => randomBytes(32).toString("base64");
	process.env[`${prefix}API_KEY`] = randomBytes(16).toString("hex");
	process.env[`${prefix}API_SECRET`] =
		venue === "coinbase"
			? generateKeyPairSync("ec", {
					namedCurve: "prime256v1",
				}).privateKey.export({ type: "pkcs8", format: "pem" })
			: fresh();
	process.env[`${prefix}API_PASSPHRASE`] = fresh();
	process.env[`${prefix}ACCOUNT_ID`] = "123";
	process.env[`${prefix}PRIVATE_KEY`] = `0x${randomBytes(32).toString("hex")}`;
	return { live: true, confirm: true, journal: join(dir, "test.sqlite") };
}
const input = {
	venue: "binance",
	base: "BTC",
	side: "bid",
	strategy: "front-run",
	wallPrice: "99",
	tick: "1",
	lot: "0.01",
	quantity: "0.5",
	persistence: 0.9,
};
const results = {
	gateio: { id: "42", status: "cancelled" },
	kucoin: { code: "200000", data: { orderId: "42" } },
	coinbase: {
		success: true,
		success_response: { order_id: "42" },
		results: [{ success: true, order_id: "42" }],
	},
	kraken: { error: [], result: { txid: ["42"], count: 1 } },
	htx: { status: "ok", data: "42" },
	binance: { orderId: 42, status: "CANCELED" },
	bybit: { retCode: 0, result: { orderId: "42" } },
	okx: { code: "0", msg: "", data: [{ ordId: "42", sCode: "0" }] },
	bitget: { code: "00000", data: { orderId: "42" } },
};

function verify(venue, { data, query, headers: h }) {
	const params = { ...data, ...query };
	switch (venue) {
		case "gateio":
			assert.ok(h.sign);
			assert.equal(h["x-gate-channel-id"], "gateapinode");
			assert.equal(data.time_in_force, "poc");
			break;
		case "kucoin":
			assert.ok(h["kc-api-sign"] && h["kc-api-partner-sign"]);
			assert.equal(h["kc-api-partner"], "NODESDK");
			assert.equal(data.postOnly, true);
			break;
		case "coinbase":
			assert.ok(h.authorization?.startsWith("Bearer "));
			assert.match(data.client_order_id, /^cbnode/);
			assert.equal(data.order_configuration.limit_limit_gtc.post_only, true);
			break;
		case "hyperliquid":
			assert.ok(data.signature.r);
			assert.deepEqual(data.action.builder, {
				b: "0x72f1ad41b790228c4bc4c08eb1e007bf6e4448c2",
				f: 100,
			});
			assert.equal(data.action.orders[0].t.limit.tif, "Alo");
			break;
		case "kraken":
			assert.ok(h["api-sign"]);
			assert.equal(data.broker, "AA56 N84G TOOP ELJQ");
			assert.equal(data.oflags, "post");
			break;
		case "htx":
			assert.ok(query.Signature);
			assert.equal(data.channel_code, "AA8568bd0c");
			assert.equal(data.type, "buy-limit-maker");
			break;
		case "binance":
			assert.ok(params.signature);
			assert.match(params.newClientOrderId, /^x-C5MUFJUJ/);
			assert.equal(params.type, "LIMIT_MAKER");
			break;
		case "bybit":
			assert.ok(h["x-bapi-sign"]);
			assert.equal(h["x-referer"], "bybitapinode");
			assert.equal(data.timeInForce, "PostOnly");
			break;
		case "okx":
			assert.ok(h["ok-access-sign"]);
			assert.equal(data.tag, "159881cb7207BCDE");
			assert.equal(data.ordType, "post_only");
			break;
		case "bitget":
			assert.ok(h["access-sign"]);
			assert.equal(h["x-channel-api-code"], "hbnni");
			assert.equal(data.force, "post_only");
			break;
	}
}
function verifyCancel(venue, requests) {
	const request = requests.find(
		(r) => venue !== "hyperliquid" || r.data.action?.type === "cancel",
	);
	assert.ok(request);
	const { path, headers: h, data, query, method } = request;
	const params = { ...data, ...query };
	const routes = {
		gateio: ["DELETE", "/spot/orders/42", h.sign],
		kucoin: [
			"DELETE",
			"/api/v1/hf/orders/42",
			h["kc-api-sign"] && h["kc-api-partner-sign"],
		],
		coinbase: [
			"POST",
			"/api/v3/brokerage/orders/batch_cancel",
			h.authorization,
			data.order_ids?.[0],
		],
		hyperliquid: [
			"POST",
			"/exchange",
			data.signature?.r,
			data.action?.cancels?.[0]?.o,
		],
		kraken: ["POST", "/0/private/CancelOrder", h["api-sign"], data.txid],
		htx: ["POST", "/v1/order/orders/42/submitcancel", query.Signature],
		binance: ["DELETE", "/api/v3/order", params.signature, params.orderId],
		bybit: ["POST", "/v5/order/cancel", h["x-bapi-sign"], data.orderId],
		okx: [
			"POST",
			"/api/v5/trade/cancel-order",
			h["ok-access-sign"],
			data.ordId,
		],
		bitget: [
			"POST",
			"/api/v2/spot/trade/cancel-order",
			h["access-sign"],
			data.orderId,
		],
	};
	const route = routes[venue];
	assert.equal(method, route[0]);
	assert.ok(path.endsWith(route[1]));
	assert.ok(route[2]);
	if (route.length === 4) assert.equal(String(route[3]), "42");
}
for (const venue of venues) {
	test(`${venue} signed post-only attribution and owned cancellation`, async (t) => {
		const requests = await server(t, ({ data }) => {
			if (venue !== "hyperliquid") return results[venue];
			const type = data.action?.type;
			return {
				status: "ok",
				response: {
					type,
					data: {
						statuses: [type === "order" ? { resting: { oid: 42 } } : "success"],
					},
				},
			};
		});
		const options = setup(t, venue);
		const result = await executeOrder({ ...input, venue }, options);
		assert.equal(result.orderId, "42");
		const signed =
			venue === "hyperliquid"
				? requests.find((r) => r.data.action?.type === "order")
				: requests[0];
		verify(venue, signed);
		if (venue === "hyperliquid")
			assert.ok(
				requests.some(
					(r) => r.data.action?.code === "SIEBLY" && r.data.signature.r,
				),
			);
		const before = requests.length;
		const preview = await cancelOwned(venue, { journal: options.journal });
		assert.equal(preview.orders[0].orderId, "42");
		assert.equal(requests.length, before);
		const cancelled = await cancelOwned(venue, options);
		assert.equal(cancelled.orders[0].status, "cancelled");
		verifyCancel(venue, requests.slice(before));
		assert.equal((await cancelOwned(venue, options)).orders.length, 0);
	});
}

test("dry runs, missing authorization, forged inputs and excessive budgets never send", async (t) => {
	const seen = await server(t, () => undefined);
	const options = setup(t);
	const { journal } = options;
	const preview = await executeOrder(
		{ ...input, notional: "0" },
		{ journal, confirm: true, caps: { order: 20 } },
	);
	assert.equal(preview.live, false);
	assert.equal(preview.plan.notional, "50");
	assert.equal(preview.safety.checks.order, false);
	assert.equal(existsSync(journal), false);
	await assert.rejects(
		executeOrder(input, { ...options, confirm: false }),
		/confirm/,
	);
	await assert.rejects(
		cancelOwned("binance", { ...options, confirm: false }),
		/confirm/,
	);
	await assert.rejects(
		executeOrder({ ...input, quantity: "1.01" }, options),
		/order cap/,
	);
	for (const caps of [
		{ order: 101 },
		{ daily: NaN },
		{ open: 0 },
		{ session: Infinity },
	]) {
		await assert.rejects(executeOrder(input, { ...options, caps }));
	}
	delete process.env.BINANCE_API_SECRET;
	await assert.rejects(
		executeOrder(input, options),
		/Missing BINANCE_API_SECRET/,
	);
	await assert.rejects(cancelOwned("binance", options), /Missing/);
	assert.equal(seen.length, 0);
});

test("reserves atomically and persists session and UTC daily usage through cancellation", async (t) => {
	let id = 0;
	const seen = await server(t, ({ method }) =>
		method === "DELETE"
			? { orderId: id, status: "CANCELED" }
			: { orderId: ++id },
	);
	const options = {
		...setup(t),
		caps: { open: 1, session: 50, daily: 100 },
		session: "first",
	};
	const attempts = await Promise.allSettled([
		executeOrder(input, options),
		executeOrder(input, { ...options, session: "other" }),
	]);
	assert.deepEqual(attempts.map((a) => a.status).sort(), [
		"fulfilled",
		"rejected",
	]);
	assert.match(
		attempts.find((a) => a.status === "rejected").reason.message,
		/open cap/,
	);
	assert.equal(seen.length, 1);
	const result = attempts.find((a) => a.status === "fulfilled").value;
	assert.equal(result.safety.day, new Date().toISOString().slice(0, 10));
	assert.equal(
		(await cancelOwned("binance", options)).orders[0].status,
		"cancelled",
	);
	await assert.rejects(
		executeOrder(input, { ...options, session: result.safety.session }),
		/session cap/,
	);
	await executeOrder(input, { ...options, session: "second" });
	await cancelOwned("binance", options);
	await assert.rejects(
		executeOrder(input, { ...options, session: "third" }),
		/daily cap/,
	);
	assert.equal(seen.length, 4);
});

test("unknown submissions consume budget and never generate speculative cancels", async (t) => {
	const seen = await server(t, () => ({
		message: process.env.BINANCE_API_SECRET,
	}));
	const options = { ...setup(t), caps: { open: 1 } };
	await assert.rejects(
		executeOrder(input, options),
		(error) =>
			error.message.includes("Reservation retained") &&
			!error.message.includes(process.env.BINANCE_API_SECRET),
	);
	await assert.rejects(executeOrder(input, options), /open cap/);
	assert.deepEqual((await cancelOwned("binance", options)).orders, []);
	assert.equal(seen.length, 1);
});

test("ownership is venue and account scoped, failed cancels stay open", async (t) => {
	const seen = await server(t, () => ({ orderId: 42 }));
	const options = setup(t);
	await executeOrder(input, options);
	const key = process.env.BINANCE_API_KEY;
	process.env.BINANCE_API_KEY = randomBytes(16).toString("hex");
	assert.deepEqual((await cancelOwned("binance", options)).orders, []);
	assert.deepEqual(
		(await cancelOwned("bybit", { journal: options.journal })).orders,
		[],
	);
	assert.equal(seen.length, 1);
	process.env.BINANCE_API_KEY = key;
	assert.equal(
		(await cancelOwned("binance", options)).orders[0].status,
		"unverified",
	);
	assert.equal(
		(await cancelOwned("binance", { journal: options.journal })).orders.length,
		1,
	);
});

test("Hyperliquid SDK sends signed 0.1% approval when unapproved", async (t) => {
	const seen = await server(
		t,
		({ data }) => ({
			status: "ok",
			response: {
				type: data.action?.type,
				data: { statuses: [{ resting: { oid: 42 } }] },
			},
		}),
		{ ...metadata, maxBuilderFee: 0 },
	);
	await executeOrder(
		{ ...input, venue: "hyperliquid" },
		setup(t, "hyperliquid"),
	);
	const approval = seen.find(
		(r) => r.data.action?.type === "approveBuilderFee",
	);
	assert.ok(approval?.data.signature.r);
	assert.equal(approval.data.action.maxFeeRate, "0.1%");
});

test("UTC rollover resets daily usage and keeps the named session and open reservations", async (t) => {
	t.mock.timers.enable({
		apis: ["Date"],
		now: Date.parse("2026-06-30T23:59:59Z"),
	});
	await server(t, () => results.binance);
	const options = {
		...setup(t),
		session: "overnight",
		caps: { session: 50, daily: 50 },
	};
	await executeOrder(input, options);
	t.mock.timers.tick(1000);
	const preview = await executeOrder(input, { ...options, live: false });
	assert.equal(preview.safety.day, "2026-07-01");
	assert.deepEqual(preview.safety.used, { daily: "0", session: "50", open: 1 });
	assert.equal(preview.safety.checks.daily, true);
	assert.equal(preview.safety.checks.session, false);
});
