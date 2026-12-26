import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const name = "multi-exchange-whale-wall-cli";
const cwd = mkdtempSync(join(tmpdir(), "wall-consumer-"));
const run = (bin, args, dir = cwd) =>
	execFileSync(bin, args, { cwd: dir, encoding: "utf8" });
const prohibited = [
	/[/\\](?:workspace|home|Users|root|tmp|private|var[/\\]folders|mnt|opt)(?:[/\\]|\b)/i,
	/\b[A-Z]:[\\/]|file:\/\//i,
	/-----BEGIN [A-Z ]*PRIVATE KEY-----/,
	/(?:AKIA|ASIA)[A-Z\d]{16}|(?:gh[pousr]_|github_pat_|npm_|sk-)[\w-]{20,}/,
	/(?:api[_-]?(?:secret|key|pass)|private[_-]?key|passphrase|password|token|secret)["']?\s*[:=]\s*["'][^"'\n]{6,}["']/i,
	/(?:https?|ssh):\/\/[^/\s]+:[^/\s]+@|Bearer\s+[\w.-]{16,}/i,
	/\b(?:0x)?[a-f\d]{64}\b/i,
];
try {
	const output = run(
		"npm",
		["pack", "--silent", "--pack-destination", cwd],
		process.cwd(),
	);
	const archive = join(cwd, output.trim().split("\n").at(-1));
	const entries = run("tar", ["-tzf", archive]).trim().split("\n");
	for (const entry of entries) {
		assert.match(
			entry,
			/^package\/(?:README\.md|LICENSE|package\.json|dist\/[\w.-]+\.(?:js|d\.ts))$/,
		);
		const content = run("tar", ["-xOzf", archive, entry]);
		if (prohibited.some((pattern) => pattern.test(content)))
			throw new Error(`Possible secret or private path in ${entry}`);
		if (entry === "package/package.json") {
			const pkg = JSON.parse(content);
			assert.equal(pkg.name, name);
			assert.equal(pkg.scripts.postinstall, undefined);
		}
	}
	console.log(`Scanned all ${entries.length} files in the packed archive`);
	writeFileSync(
		join(cwd, "package.json"),
		JSON.stringify({ type: "module", private: true }),
	);
	run("npm", [
		"install",
		"--no-audit",
		"--no-fund",
		"--ignore-scripts",
		archive,
	]);
	const help = run(join(cwd, "node_modules", ".bin", name), ["--help"]);
	for (const command of ["scan", "watch", "plan", "cancel-owned"])
		assert.ok(help.includes(command));
	const consumer = `import { venues, fetchBook, fetchBooks, detectWalls, clusterWalls, WallTracker, planOrder, executeOrder, cancelOwned } from "${name}";
 if (venues.length !== 10 || [fetchBook, fetchBooks, detectWalls, clusterWalls, WallTracker, executeOrder, cancelOwned].some(fn => typeof fn !== "function")) throw Error("missing exports");
 const plan = planOrder({venue:"binance",base:"BTC",side:"bid",strategy:"front-run",wallPrice:"100",persistence:1,tick:"0.1",lot:"0.01",quantity:"0.1"});
 if (plan.notional !== "10.01") throw Error("incorrect plan");`;
	writeFileSync(join(cwd, "consumer.mjs"), consumer);
	run(process.execPath, ["consumer.mjs"]);
	writeFileSync(
		join(cwd, "consumer.mts"),
		`${consumer}
 import type {Book, OrderPlan, Venue} from "${name}";
 const venue: Venue = plan.venue;
 const typed: OrderPlan = plan;
 const analyze = (book: Book) => clusterWalls(detectWalls(book));
 // @ts-expect-error unknown venue
 fetchBook("unsupported");`,
	);
	run(process.execPath, [
		resolve("node_modules/typescript/bin/tsc"),
		"--strict",
		"--noEmit",
		"--module",
		"NodeNext",
		"--target",
		"ES2023",
		"consumer.mts",
	]);
	console.log(
		"Isolated installation, CLI help, ESM imports and strict TypeScript passed",
	);
} finally {
	rmSync(cwd, { recursive: true, force: true });
}
