import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs } from "node:util";
import { clusterWalls, detectWalls, WallTracker } from "./analysis.js";
import { fetchBooks } from "./books.js";
import {
	cancelOwned,
	disclosure,
	executeOrder,
	hardCaps,
} from "./execution.js";
import { count, market, positive, venueOf, venues } from "./market.js";

const help = `multi-exchange-whale-wall-cli 0.1.0

scan         [--format table|json|ndjson]
watch        [--count N] [--interval-ms 5000] [--window 30]   (stream NDJSON)
  Both accept --base BTC --venues <comma-separated> --top-n 20
              --multiple 5 --min-usd <amount> --bps 10

plan         --venue NAME [--base BTC] --strategy front-run|fade --side bid|ask
             --wall-price P --persistence 0..1 --tick T --lot L --qty Q
             [--session NAME] [--max-order N] [--max-session N]
             [--max-daily N] [--max-open N]
cancel-owned --venue NAME

Order commands default to dry-run. Use --live --confirm and environment
credentials to send. Both accept --journal FILE. No credential flags.
${disclosure}
Venues: ${venues.join(", ")}`;

const text = { type: "string" } as const;
const flag = { type: "boolean" } as const;
const analytics = {
	base: text,
	venues: text,
	"top-n": text,
	multiple: text,
	"min-usd": text,
	bps: text,
};
const execution = { venue: text, journal: text, live: flag, confirm: flag };
const commands = {
	scan: { ...analytics, format: text },
	watch: { ...analytics, count: text, "interval-ms": text, window: text },
	plan: {
		...execution,
		base: text,
		strategy: text,
		side: text,
		"wall-price": text,
		persistence: text,
		tick: text,
		lot: text,
		qty: text,
		session: text,
		"max-order": text,
		"max-session": text,
		"max-daily": text,
		"max-open": text,
	},
	"cancel-owned": execution,
};

function parse(
	args: string[],
	options: Record<string, typeof text | typeof flag>,
) {
	try {
		const { values, tokens } = parseArgs({
			args,
			options,
			tokens: true,
			allowPositionals: false,
			strict: true,
		});
		const names = tokens.map((token) =>
			token.kind === "option" ? token.name : "",
		);
		if (new Set(names).size !== names.length) throw new Error();
		return values;
	} catch {
		throw new Error("Invalid arguments. See --help for supported flags.");
	}
}

function emit(value: unknown) {
	console.log(JSON.stringify(value));
}

export async function run([command, ...args]: string[]) {
	if (
		!command ||
		command === "--help" ||
		command === "-h" ||
		args.includes("--help")
	) {
		console.log(help);
		return 0;
	}
	if (
		command !== "scan" &&
		command !== "watch" &&
		command !== "plan" &&
		command !== "cancel-owned"
	)
		throw new Error("Unknown command. See --help.");
	const values = parse(args, commands[command]);
	function get(key: string, fallback?: string) {
		const value = values[key] ?? fallback;
		if (typeof value !== "string" || !value.trim())
			throw new Error(`Expected --${key}`);
		return value;
	}
	const num = (key: string, fallback: number) =>
		Number(get(key, String(fallback)));
	const base = get("base", "BTC").toUpperCase();
	if (command === "plan" || command === "cancel-owned") {
		const options = {
			live: values.live === true,
			confirm: values.confirm === true,
			journal: values.journal === undefined ? undefined : get("journal"),
		};
		if (options.live) console.error(disclosure);
		const venue = venueOf(get("venue"));
		if (command === "cancel-owned") {
			const result = await cancelOwned(venue, options);
			emit(result);
			return result.orders.some((r) => r.status === "unverified") ? 1 : 0;
		}
		const side = get("side"),
			strategy = get("strategy");
		if (side !== "bid" && side !== "ask")
			throw new Error("Use --side bid or ask");
		if (strategy !== "front-run" && strategy !== "fade")
			throw new Error("Use --strategy front-run or fade");
		const input = {
			base,
			venue,
			side,
			strategy,
			wallPrice: get("wall-price"),
			persistence: Number(get("persistence")),
			tick: get("tick"),
			lot: get("lot"),
			quantity: get("qty"),
		} as const;
		const caps = {
			order: num("max-order", hardCaps.order),
			session: num("max-session", hardCaps.session),
			daily: num("max-daily", hardCaps.daily),
			open: num("max-open", hardCaps.open),
		};
		emit(
			await executeOrder(input, {
				...options,
				caps,
				session: values.session === undefined ? undefined : get("session"),
			}),
		);
		return 0;
	}

	const selected = [
		...new Set(get("venues", venues.join(",")).split(",").map(venueOf)),
	];
	market("binance", base);
	const thresholds = {
		topN: count(num("top-n", 20)),
		multiple: positive(num("multiple", 5)),
		minUsd:
			values["min-usd"] === undefined ? undefined : positive(num("min-usd", 0)),
	};
	if (thresholds.topN > 20)
		throw new Error("Top N cannot exceed book depth 20");
	const bps = positive(num("bps", 10));
	const format = get("format", "table");
	if (!["table", "json", "ndjson"].includes(format))
		throw new Error("Unknown format");
	const polls =
		command === "scan"
			? 1
			: values.count === undefined
				? Infinity
				: count(num("count", 1));
	const interval = count(num("interval-ms", 5000));
	if (interval > 2147483647) throw new Error("Interval too long");
	const tracker = new WallTracker(count(num("window", 30)), thresholds);
	let successful = false;
	for (let poll = 1; poll <= polls; poll++) {
		const { books, errors } = await fetchBooks(base, selected);
		successful ||= books.length > 0;
		const time = new Date().toISOString();
		const markets = books.map(({ venue, symbol }) => ({ venue, symbol }));
		if (command === "watch") {
			const walls = books.flatMap((book) => tracker.observe(book));
			emit({
				time,
				poll,
				markets,
				errors,
				walls,
				clusters: clusterWalls(
					walls.filter((w) => w.present),
					bps,
				),
			});
		} else {
			const walls = books.flatMap((book) => detectWalls(book, thresholds));
			const clusters = clusterWalls(walls, bps);
			if (format === "json") emit({ time, markets, errors, walls, clusters });
			else if (format === "ndjson") {
				emit({ type: "snapshot", time, markets, errors });
				for (const wall of walls) emit({ type: "wall", ...wall });
				for (const cluster of clusters) emit({ type: "cluster", ...cluster });
			} else {
				console.log(
					`${time}  ${base}  ${books.length}/${selected.length} books`,
				);
				if (errors.length) console.error(`L2 failed for ${errors.join(", ")}`);
				console.table(walls);
				console.table(
					clusters.map(({ kind, low, high, notional, venues }) => ({
						kind,
						low,
						high,
						notional,
						venues: venues.join(", "),
					})),
				);
			}
		}
		if (poll < polls) await sleep(interval);
	}
	return successful ? 0 : 1;
}
