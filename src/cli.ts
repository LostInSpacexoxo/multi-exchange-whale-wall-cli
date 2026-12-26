#!/usr/bin/env node
import { run } from "./commands.js";

process.stdout.on("error", (error) => {
	if (error.code === "EPIPE") process.exit(0);
	throw error;
});
try {
	process.exitCode = await run(process.argv.slice(2));
} catch (error) {
	console.error(error instanceof Error ? error.message : "Command failed");
	process.exitCode = 1;
}
