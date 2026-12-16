import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, beforeEach, test } from "node:test";
import { app } from "../server/app.ts";
import { count, hold, networkOf, spent } from "../server/limits.ts";
import { change, read } from "../server/store.ts";

// What keeps strangers from the bill, the sessions and the tokens.

Object.assign(process.env, {
  STORE_PATH: join(mkdtempSync(join(tmpdir(), "chat-")), "store.json"),
  APP_URL: "https://chat.test",
  TAXMAXI_URL: "https://taxmaxi.test",
  TAXMAXI_CLIENT_ID: "chat",
  TRUST_PROXY: "1",
  DEMO_KEY: "a demo key of enough characters",
  ANTHROPIC_API_KEY: "test",
  QUESTIONS_PER_VISITOR: "100",
});

// TaxMaxi and Claude, played here.
let revoked: string[] = [];
let signedIn = 0;
let claude: (signal?: AbortSignal | null) => Response | Promise<Response>;
const real = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  const { hostname, pathname } = new URL(url instanceof Request ? url.url : String(url));
  if (hostname === "api.anthropic.com") return claude(init?.signal);
  if (pathname === "/oauth/token") return Response.json({ access_token: "a", refresh_token: `refresh ${++signedIn}`, expires_in: 3600 });
  if (pathname === "/oauth/revoke") {
    revoked.push((init!.body as URLSearchParams).get("token")!);
    return new Response();
  }
  throw new Error(`Nobody plays ${hostname}${pathname}`);
};
after(() => void (globalThis.fetch = real));

const event = (data: { type: string }) => `event: ${data.type}\ndata: ${JSON.stringify(data)}\n\n`;
const saysHi = () =>
  new Response(
    [
      { type: "message_start", message: { id: "m", type: "message", role: "assistant", model: "claude", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1000, output_tokens: 1 } } },
      { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
      { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Hi there " } },
      { type: "content_block_stop", index: 0 },
      { type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 10 } },
      { type: "message_stop" },
    ].map(event).join(""),
    { headers: { "Content-Type": "text/event-stream" } },
  );

beforeEach(() => {
  revoked = [];
  claude = saysHi;
  process.env.DOLLARS_PER_DAY = "1000";
  change((s) => void (s.sessions = { demo: { grant: { access: "a", refresh: "demo", expires: Date.now() + 3_600_000 } } }));
});

const hi = { id: "1", role: "user", parts: [{ type: "text", text: "Hi" }] };
const ask = (messages: object[], from = "10.0.0.1", signal?: AbortSignal) =>
  app.request("/api/chat", { method: "POST", signal, headers: { Origin: "https://chat.test", "Content-Type": "application/json", "X-Forwarded-For": from }, body: JSON.stringify({ messages, demo: true }) });

/** Whether nothing is held: the whole day's dollars can be set aside. */
const nothingHeld = () => {
  process.env.DOLLARS_PER_DAY = String(spent() + 1);
  return count("nobody", true, 0.999999) === null;
};

test("whatever a chat carries counts toward its length", async () => {
  const big = "A".repeat(200_000);
  const read = { type: "tool-market", toolCallId: "t", state: "output-available", input: { coin: "SOL" }, output: { data: "x" } };
  const tries: [string, object][] = [
    ["a lookup's question", { ...read, input: { coin: big } }],
    ["a lookup's answer", { ...read, output: { data: big } }],
    ["a lookup's failure", { ...read, state: "output-error", output: undefined, errorText: big }],
    ["a lookup nobody knows", { ...read, type: "dynamic-tool", toolName: "other", output: { other: big } }],
    ["text", { type: "text", text: big }],
  ];
  for (const [what, part] of tries) assert.equal((await ask([hi, { id: "2", role: "assistant", parts: [part] }, hi])).status, 413, what);
  const res = await ask([hi, { id: "2", role: "assistant", parts: [read] }, hi]);
  assert.equal(res.status, 200);
  await res.text();
});

test("a file in an answer never reaches Claude", async () => {
  const { prepare } = await import("../server/agent.ts");
  const { said } = await prepare("demo", [hi, { id: "2", role: "assistant", parts: [{ type: "text", text: "x" }, { type: "file", mediaType: "image/png", url: "https://evil.test/a.png" }] }, hi] as never);
  assert.doesNotMatch(JSON.stringify(said), /evil/);
});

test("questions asked at once can't pass the day's dollars together", async () => {
  process.env.DOLLARS_PER_DAY = String(spent() + 1);
  claude = () => new Promise((done) => setTimeout(() => done(saysHi()), 50));
  const all = await Promise.all(Array.from({ length: 20 }, (_, i) => ask([hi], `10.1.0.${i}`)));
  const through = all.filter((r) => r.status === 200);
  assert.ok(through.length >= 1 && through.length <= 5, `${through.length} of 20 passed`);
  await Promise.all(through.map((r) => r.text()));
  assert.ok(nothingHeld());
});

test("what is set aside comes back however an answer ends", async () => {
  assert.match(await (await ask([hi])).text(), /there/);
  assert.ok(nothingHeld(), "an answer that ended");

  claude = () => Response.json({ type: "error", error: { type: "invalid_request_error", message: "no" } }, { status: 400 });
  await (await ask([hi])).text();
  assert.ok(nothingHeld(), "an answer that failed");

  const stop = new AbortController();
  claude = (signal) => new Promise((_, no) => signal?.addEventListener("abort", () => no(signal.reason)));
  const before = spent();
  const res = await ask([hi], undefined, stop.signal);
  setTimeout(() => stop.abort(), 20);
  await res.text().catch(() => {});
  await new Promise((done) => setTimeout(done, 20));
  assert.ok(spent() > before, "a stopped answer is billed");
  assert.ok(nothingHeld(), "an answer that was stopped");

  const release = hold(5);
  assert.equal(nothingHeld(), false);
  release();
  release();
  assert.ok(nothingHeld(), "given back once only");
});

test("an IPv6 network is one visitor", () => {
  assert.equal(networkOf("2001:db8:1:1::5"), networkOf("2001:db8:1:1:ffff:1:2:3"));
  assert.equal(networkOf("2001:db8::5"), networkOf("2001:db8:0:0:9::"));
  assert.notEqual(networkOf("2001:db8:1:1::5"), networkOf("2001:db8:1:2::5"));
  assert.equal(networkOf("::ffff:192.0.2.1"), "192.0.2.1");
  assert.equal(networkOf("192.0.2.1"), "192.0.2.1");
  assert.equal(networkOf("::1"), "0:0:0:0::/64");
  assert.equal(networkOf(""), "");
});

/** Signs in as a browser does, with the cookies it has; gives those it has after. */
async function signIn(cookies: Record<string, string>, from: string, demo = "", state?: string) {
  const jar = { ...cookies };
  const go = async (path: string) => {
    const res = await app.request(path, { headers: { "X-Forwarded-For": from, Cookie: Object.entries(jar).map(([k, v]) => `${k}=${v}`).join("; ") } });
    for (const set of res.headers.getSetCookie()) {
      const [, name, value] = /^([^=]+)=([^;]*)/.exec(set)!;
      if (/Max-Age=0/.test(set)) delete jar[name];
      else jar[name] = value;
    }
    return res.headers.get("Location")!;
  };
  const to = new URL(await go(`/api/connect${demo}`));
  const at = await go(`/api/connect/callback?code=c&state=${state ?? to.searchParams.get("state")}`);
  return { jar, at };
}

test("connecting again ends the connection before it, and a failed try doesn't", async () => {
  const first = await signIn({}, "10.2.0.1");
  assert.equal(first.at, "/");
  const token = read().sessions[first.jar.wallet_chat].grant!.refresh;

  const failed = await signIn(first.jar, "10.2.0.1", "", "wrong");
  assert.equal(failed.at, "/?connect=failed");
  assert.equal(failed.jar.wallet_chat, first.jar.wallet_chat);
  assert.deepEqual(revoked, []);

  const second = await signIn(first.jar, "10.2.0.1");
  assert.notEqual(second.jar.wallet_chat, first.jar.wallet_chat);
  assert.deepEqual(revoked, [token]);
  assert.deepEqual(Object.keys(read().sessions).sort(), ["demo", second.jar.wallet_chat].sort());
});

test("connecting the demo replaces its connection and leaves the visitor's own", async () => {
  const own = await signIn({}, "10.3.0.1");
  const demo = await signIn(own.jar, "10.3.0.1", `?demo=${encodeURIComponent(process.env.DEMO_KEY!)}`);
  assert.equal(demo.at, "/");
  assert.equal(demo.jar.wallet_chat, own.jar.wallet_chat);
  assert.deepEqual(revoked, ["demo"]);
  assert.ok(read().sessions[own.jar.wallet_chat].grant);
});

test("a session past its end is dropped, and the demo never is", async () => {
  const grant = { access: "a", refresh: "r", expires: 0 };
  change((s) => {
    Object.assign(s.sessions, { old: { grant, until: 1 }, before: { grant }, never: {} });
    s.sessions.demo.until = 1;
  });
  const { jar } = await signIn({}, "10.4.0.1");
  assert.deepEqual(Object.keys(read().sessions).sort(), ["before", "demo", jar.wallet_chat].sort());
  assert.ok(read().sessions.before.until! > Date.now());
});

test("a visitor starts only so many sign-ins, and one under way writes nothing", async () => {
  const start = () => app.request("/api/connect", { headers: { "X-Forwarded-For": "10.5.0.1" } }).then((r) => r.headers.get("Location")!);
  const before = JSON.stringify(read());
  for (let i = 0; i < 20; i++) assert.match(await start(), /^https:\/\/taxmaxi\.test\/oauth\/authorize/);
  assert.equal(await start(), "/?connect=failed");
  assert.equal(JSON.stringify(read()), before);
});
