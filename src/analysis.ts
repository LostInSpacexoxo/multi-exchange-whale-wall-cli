import {
	type Book,
	count,
	type Level,
	type Market,
	positive,
	type Side,
} from "./market.js";
export interface Wall extends Market, Level {
	side: Side;
	median: number;
	notional: number;
}
export interface Thresholds {
	topN?: number;
	multiple?: number;
	minUsd?: number;
}

export function detectWalls(
	book: Book,
	{ topN = 20, multiple = 5, minUsd }: Thresholds = {},
): Wall[] {
	count(topN);
	positive(multiple);
	if (minUsd !== undefined) positive(minUsd);
	const { base, venue, symbol } = book;
	const walls: Wall[] = [];
	for (const side of ["bid", "ask"] as const) {
		const levels = (side === "bid" ? book.bids : book.asks).slice(0, topN);
		if (!levels.length) continue;
		const values = levels
			.map((l) => positive(positive(l.price) * positive(l.size)))
			.sort((a, b) => a - b);
		const mid = Math.floor(values.length / 2);
		const upper = values[mid];
		if (upper === undefined) continue;
		const median =
			values.length % 2 ? upper : ((values[mid - 1] ?? upper) + upper) / 2;
		for (const { price, size } of levels) {
			const notional = price * size;
			if (
				notional >= median * multiple ||
				(minUsd !== undefined && notional >= minUsd)
			)
				walls.push({
					venue,
					base,
					symbol,
					side,
					price,
					size,
					median,
					notional,
				});
		}
	}
	return walls;
}

export interface Cluster {
	base: string;
	kind: "support" | "resistance";
	low: number;
	high: number;
	notional: number;
	venues: Market["venue"][];
	walls: Wall[];
}
export function clusterWalls(walls: readonly Wall[], bps = 10): Cluster[] {
	positive(bps);
	const groups: Cluster[] = [];
	for (const w of [...walls].sort(
		(a, b) =>
			a.base.localeCompare(b.base) ||
			a.side.localeCompare(b.side) ||
			a.price - b.price,
	)) {
		const kind = w.side === "bid" ? "support" : "resistance";
		let group = groups.at(-1);
		if (
			!group ||
			group.base !== w.base ||
			group.kind !== kind ||
			w.price * 10000 > group.low * (10000 + bps)
		) {
			group = {
				base: w.base,
				kind,
				low: w.price,
				high: w.price,
				notional: 0,
				venues: [],
				walls: [],
			};
			groups.push(group);
		}
		group.high = w.price;
		group.notional += w.notional;
		if (!group.venues.includes(w.venue)) group.venues.push(w.venue);
		group.walls.push(w);
	}
	return groups;
}

export interface Observation extends Wall {
	present: boolean;
	observations: number;
	pulls: number;
	pullRate: number;
	persistence: number;
	spoofScore: number;
}
export class WallTracker {
	private readonly history = new Map<string, Map<string, Wall>[]>();
	constructor(
		readonly window = 30,
		private readonly thresholds: Thresholds = {},
	) {
		count(window);
	}
	observe(book: Book): Observation[] {
		const key = JSON.stringify([book.venue, book.base, book.symbol]);
		const frames = this.history.get(key) ?? [];
		const current = new Map(
			detectWalls(book, this.thresholds).map((w) => [
				`${w.side}:${w.price}`,
				w,
			]),
		);
		frames.push(current);
		if (frames.length > this.window) frames.shift();
		this.history.set(key, frames);
		const latest = new Map(frames.flatMap((frame) => [...frame]));
		return Array.from(latest, ([id, wall]) => {
			let seen = 0,
				pulls = 0,
				previous = false;
			for (const frame of frames) {
				const present = frame.has(id);
				if (present) seen++;
				if (previous && !present) pulls++;
				previous = present;
			}
			const persistence = seen / frames.length;
			const pullRate = pulls / Math.max(1, seen - Number(previous));
			return {
				...wall,
				present: previous,
				observations: frames.length,
				pulls,
				persistence,
				pullRate,
				spoofScore: (1 - persistence + pullRate) / 2,
			};
		});
	}
}
