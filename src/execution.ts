import { existsSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { broker, credentials } from "./broker.js";
import { count, positive, type Venue, venueOf } from "./market.js";
import { Amount, type OrderInput, planOrder } from "./plan.js";

export const disclosure =
	"Hyperliquid SDK uses referral code SIEBLY and may request 0.1% builder-fee approval. Trading may incur that fee.";
export const hardCaps = Object.freeze({
	order: 100,
	session: 250,
	daily: 500,
	open: 5,
});
export interface ExecutionOptions {
	live?: boolean;
	confirm?: boolean;
	journal?: string;
	session?: string;
	caps?: Partial<Record<keyof typeof hardCaps, number>>;
}
function limits(options: ExecutionOptions) {
	const caps = { ...hardCaps, ...options.caps };
	for (const key of Object.keys(hardCaps) as (keyof typeof hardCaps)[]) {
		if (positive(caps[key]) > hardCaps[key])
			throw new Error("Cannot raise hard caps");
	}
	count(caps.open);
	return caps;
}

function authorize(venue: Venue, options: ExecutionOptions) {
	venueOf(venue);
	if (options.live !== true) return;
	if (options.confirm !== true)
		throw new Error("Live operations require --confirm");
	return credentials(venue);
}

async function connection(options: ExecutionOptions, write: boolean) {
	const file =
		options.journal ?? join(homedir(), ".whale-wall", "orders.sqlite");
	if (!file || file === ":memory:" || file.startsWith("file:"))
		throw new Error("Expected a durable journal path");
	if (!write && !existsSync(file)) return;
	if (write) mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
	const { DatabaseSync } = await import("node:sqlite");
	const db = new DatabaseSync(file, { readOnly: !write });
	try {
		db.exec("PRAGMA busy_timeout=5000");
		if (write)
			db.exec(`PRAGMA synchronous=FULL;
 CREATE TABLE IF NOT EXISTS orders(
 id INTEGER PRIMARY KEY, venue TEXT NOT NULL, symbol TEXT NOT NULL, owner TEXT NOT NULL,
 day TEXT NOT NULL, session TEXT NOT NULL, notional TEXT NOT NULL,
 state TEXT NOT NULL CHECK(state IN ('pending','open','cancelling','cancelled')),
 order_id TEXT, UNIQUE(venue,symbol,owner,order_id)
 );
 CREATE INDEX IF NOT EXISTS order_day ON orders(day);
 CREATE INDEX IF NOT EXISTS order_session ON orders(session);
 CREATE INDEX IF NOT EXISTS order_state ON orders(state);`);
		return db;
	} catch (error) {
		db.close();
		throw error;
	}
}

function budget(
	db: DatabaseSync | undefined,
	day: string,
	session: string,
	notional: string,
	options: ExecutionOptions,
) {
	const caps = limits(options);
	let daily = new Amount(0),
		spent = new Amount(0),
		open = 0;
	for (const row of db
		?.prepare(
			"SELECT day,session,notional,state FROM orders WHERE day=? OR session=? OR state!='cancelled'",
		)
		.iterate(day, session) ?? []) {
		if (row.day === day) daily = daily.plus(String(row.notional));
		if (row.session === session) spent = spent.plus(String(row.notional));
		if (row.state !== "cancelled") open++;
	}
	const checks = {
		order: new Amount(notional).lte(caps.order),
		session: spent.plus(notional).lte(caps.session),
		daily: daily.plus(notional).lte(caps.daily),
		open: open < caps.open,
	};
	return {
		day,
		session,
		caps,
		used: { daily: daily.toFixed(), session: spent.toFixed(), open },
		checks,
	};
}

function orderId(value: unknown) {
	if (typeof value === "number" && Number.isSafeInteger(value) && value > 0)
		return String(value);
	if (typeof value === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(value))
		return value;
	throw new Error("Missing order ID");
}

export async function executeOrder(
	input: OrderInput,
	options: ExecutionOptions = {},
) {
	const plan = planOrder(input);
	const auth = authorize(plan.venue, options);
	const session = options.session ?? new Date().toISOString().slice(0, 10);
	if (!/^[a-zA-Z0-9_-]{1,64}$/.test(session))
		throw new Error("Invalid session name");
	const db = await connection(options, !!auth);
	try {
		// Hold the writer lock only through reservation, never over the network.
		if (auth) db?.exec("BEGIN IMMEDIATE");
		const day = new Date().toISOString().slice(0, 10);
		const safety = budget(db, day, session, plan.notional, options);
		if (!auth) return { live: false as const, plan, safety };
		if (!db) throw new Error("Journal unavailable");
		for (const [key, ok] of Object.entries(safety.checks)) {
			if (!ok) throw new Error(`${key} cap exceeded`);
		}
		const reservation = db
			.prepare(
				"INSERT INTO orders(venue,symbol,owner,day,session,notional,state) VALUES(?,?,?,?,?,?,'pending')",
			)
			.run(plan.venue, plan.symbol, auth.owner, day, session, plan.notional);
		db.exec("COMMIT");
		try {
			const id = orderId(await broker(plan.venue, auth).place(plan));
			db.prepare("UPDATE orders SET state='open',order_id=? WHERE id=?").run(
				id,
				reservation.lastInsertRowid,
			);
			return { live: true as const, plan, safety, orderId: id };
		} catch {
			throw new Error(
				"Submission unverified. Reservation retained. Reconcile with venue before retrying.",
			);
		}
	} finally {
		db?.close();
	}
}

export async function cancelOwned(
	venue: Venue,
	options: ExecutionOptions = {},
) {
	const auth = authorize(venue, options);
	const db = await connection(options, !!auth);
	const orders: {
		symbol: string;
		orderId: string;
		status: "dry-run" | "cancelled" | "unverified";
	}[] = [];
	try {
		if (db) {
			const rows = db
				.prepare(
					"SELECT id,symbol,order_id FROM orders WHERE venue=? AND state='open' AND (? IS NULL OR owner=?)",
				)
				.all(venue, auth?.owner ?? null, auth?.owner ?? null);
			for (const row of rows) {
				if (typeof row.id !== "number")
					throw new Error("Invalid journal entry");
				const symbol = String(row.symbol),
					id = orderId(row.order_id);
				if (!auth) {
					orders.push({ symbol, orderId: id, status: "dry-run" });
					continue;
				}
				if (
					!db
						.prepare(
							"UPDATE orders SET state='cancelling' WHERE id=? AND state='open'",
						)
						.run(row.id).changes
				)
					continue;
				let success = false;
				try {
					success = await broker(venue, auth).cancel(symbol, id);
				} catch {
					/* Keep the order open on any unverified cancellation. */
				}
				db.prepare("UPDATE orders SET state=? WHERE id=?").run(
					success ? "cancelled" : "open",
					row.id,
				);
				orders.push({
					symbol,
					orderId: id,
					status: success ? "cancelled" : "unverified",
				});
			}
		}
		return { live: !!auth, venue, orders };
	} finally {
		db?.close();
	}
}
