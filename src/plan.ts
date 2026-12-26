import { Decimal } from "decimal.js";
import { market, type Side, type Venue } from "./market.js";
export const Amount = Decimal.clone({ precision: 100 });
export interface OrderInput {
	venue: Venue;
	base: string;
	side: Side;
	strategy: "front-run" | "fade";
	wallPrice: string;
	quantity: string;
	tick: string;
	lot: string;
	persistence: number;
}
export function amount(value: string) {
	if (
		typeof value !== "string" ||
		!/^\d{1,16}(?:\.\d{1,18})?$/.test(value) ||
		!new Amount(value).isPositive() ||
		new Amount(value).isZero()
	)
		throw new Error("Expected a positive decimal");
	return new Amount(value);
}

export function planOrder(input: OrderInput) {
	const { venue, base, side, strategy, persistence } = input;
	if (side !== "bid" && side !== "ask") throw new Error("Expected bid or ask");
	if (strategy !== "front-run" && strategy !== "fade")
		throw new Error("Expected front-run or fade");
	if (
		!Number.isFinite(persistence) ||
		persistence < 0 ||
		persistence > 1 ||
		(strategy === "front-run" ? persistence < 0.7 : persistence > 0.3)
	)
		throw new Error(
			"Front-run requires persistence >= 0.7 and fade requires persistence <= 0.3",
		);
	const tick = amount(input.tick),
		lot = amount(input.lot);
	const steps = amount(input.wallPrice).div(tick);
	const up = (side === "bid") === (strategy === "front-run");
	const price = (up ? steps.floor().plus(1) : steps.ceil().minus(1)).times(
		tick,
	);
	const quantity = amount(input.quantity).div(lot).floor().times(lot);
	if (price.lte(0) || quantity.lte(0))
		throw new Error("Rounded price or quantity is zero");
	return {
		...market(venue, base),
		strategy,
		wallSide: side,
		wallPrice: input.wallPrice,
		persistence,
		side: side === "bid" ? ("buy" as const) : ("sell" as const),
		postOnly: true as const,
		tick: tick.toFixed(),
		lot: lot.toFixed(),
		price: price.toFixed(),
		quantity: quantity.toFixed(),
		notional: price.times(quantity).toFixed(),
	};
}
export type OrderPlan = ReturnType<typeof planOrder>;
