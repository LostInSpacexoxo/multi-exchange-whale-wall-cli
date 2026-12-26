import { once } from "node:events";
import { createServer } from "node:http";
import { venues } from "../dist/index.js";

export const metadata = {
	allPerpMetas: [{ universe: [{ name: "BTC", szDecimals: 5 }] }],
	perpDexs: [null],
	spotMeta: { tokens: [], universe: [] },
	userRole: { role: "user" },
	maxBuilderFee: 100,
};

export async function server(t, respond, info = metadata) {
	const requests = [];
	const http = createServer(async (req, res) => {
		let body = "";
		for await (const chunk of req) body += chunk;
		const url = new URL(req.url, "http://localhost");
		const data = body.startsWith("{")
			? JSON.parse(body)
			: Object.fromEntries(new URLSearchParams(body));
		const entry = {
			path: url.pathname,
			query: Object.fromEntries(url.searchParams),
			data,
			headers: req.headers,
			method: req.method,
		};
		requests.push(entry);
		const result = info[data.type] ?? respond(entry);
		res.writeHead(result === undefined ? 400 : 200, {
			"content-type": "application/json",
		});
		res.end(JSON.stringify(result ?? {}));
	});
	http.listen(0, "127.0.0.1");
	await once(http, "listening");
	t.after(() => http.close());
	const local = globalThis.fetch;
	t.mock.method(globalThis, "fetch", (url, init) => {
		const { pathname, search } = new URL(url);
		return local(
			`http://127.0.0.1:${http.address().port}${pathname}${search}`,
			init,
		);
	});
	for (const venue of venues) {
		for (const suffix of [
			"API_KEY",
			"API_SECRET",
			"API_PASSPHRASE",
			"PRIVATE_KEY",
			"ACCOUNT_ID",
		])
			delete process.env[`${venue.toUpperCase()}_${suffix}`];
	}
	return requests;
}
