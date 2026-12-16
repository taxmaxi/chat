import { getConnInfo } from "@hono/node-server/conninfo";
import { createUIMessageStreamResponse, toUIMessageStream } from "ai";
import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { createHash, timingSafeEqual } from "node:crypto";
import type { Message } from "../shared/messages.ts";
import { answer, prepare } from "./agent.ts";
import { booksOf } from "./books.ts";
import { config } from "./config.ts";
import { picture } from "./coingecko.ts";
import { count, maySignIn, networkOf } from "./limits.ts";
import * as taxmaxi from "./taxmaxi.ts";

// Everything that needs a key or a token runs here; the browser gets none.

const COOKIE = "wallet_chat";
/** A sign-in under way, apart from the session: the one before it stands until the new one is through. */
const SIGN_IN = "wallet_chat_sign_in";
const cookie = { httpOnly: true, sameSite: "Lax", path: "/" } as const;
const secure = () => config.self.startsWith("https:");
/** The visitor's own session. The demo's is never theirs, whatever the cookie says. */
const sessionOf = (c: Context) => {
  const session = getCookie(c, COOKIE) ?? "";
  return session === taxmaxi.DEMO ? "" : session;
};

const visitorOf = (c: Context) => networkOf((config.proxied && c.req.header("X-Forwarded-For")?.split(",").at(-1)?.trim()) || getConnInfo(c).remote.address || "");

const digest = (s: string) => createHash("sha256").update(s).digest();
const isDemoKey = (key: string) => config.demoKey.length >= 16 && timingSafeEqual(digest(key), digest(config.demoKey));

/** A question longer than this is no question; a chat longer than this starts over. */
const LONGEST_ASK = 2_000;
const LONGEST_CHAT = 160_000;

export const app = new Hono().basePath("/api");

// Another site may not act with this browser's cookie.
app.use(async (c, next) => {
  const origin = c.req.header("Origin");
  if (c.req.method !== "GET" && origin !== config.self) return c.json({ error: "Wrong origin." }, 403);
  await next();
});

app.onError((err, c) => {
  if (err instanceof taxmaxi.NotConnected) return c.json({ error: "not_connected" }, 401);
  console.error(`${c.req.method} ${c.req.path}:`, err);
  return c.json({ error: err.message }, 502);
});

app.get("/connect", async (c) => {
  const key = c.req.query("demo");
  if (key !== undefined && !isDemoKey(key)) return c.json({ error: "Wrong demo key." }, 403);
  if (!maySignIn(visitorOf(c))) return c.redirect("/?connect=failed");
  const { signIn, url } = await taxmaxi.connect(key !== undefined);
  setCookie(c, SIGN_IN, signIn, { ...cookie, secure: secure(), maxAge: 15 * 60 });
  return c.redirect(url);
});

app.get("/connect/callback", async (c) => {
  const session = await taxmaxi.connected(getCookie(c, SIGN_IN) ?? "", new URL(c.req.url).searchParams);
  deleteCookie(c, SIGN_IN, { path: "/" });
  if (!session) return c.redirect("/?connect=failed");
  if (session !== taxmaxi.DEMO) {
    // The connection this one replaces would stay open with nobody to use it.
    void taxmaxi.disconnect(sessionOf(c));
    setCookie(c, COOKIE, session, { ...cookie, secure: secure(), maxAge: taxmaxi.KEPT / 1000 });
  }
  return c.redirect("/");
});

app.post("/disconnect", async (c) => {
  await taxmaxi.disconnect(sessionOf(c));
  deleteCookie(c, COOKIE, { path: "/" });
  return c.body(null, 204);
});

app.get("/books", async (c) => {
  c.header("Cache-Control", "no-store");
  const own = taxmaxi.isConnected(sessionOf(c));
  if (!own && !taxmaxi.isConnected(taxmaxi.DEMO)) return c.json(null);
  return c.json({ ...(await booksOf(own ? sessionOf(c) : taxmaxi.DEMO)), demo: !own });
});

app.get("/picture/*", async (c) => {
  const got = await picture(c.req.path.replace("/api/picture/", ""));
  const type = got?.headers.get("Content-Type") ?? "";
  if (!got?.ok || !/^image\/(png|jpeg|webp|gif)/.test(type)) return c.body(null, 404);
  return c.body(await got.arrayBuffer(), 200, { "Content-Type": type, "Cache-Control": "public, max-age=604800", "X-Content-Type-Options": "nosniff" });
});

app.post("/chat", bodyLimit({ maxSize: 4 << 20 }), async (c) => {
  // The screen says whose books it shows, so an answer never mixes the two.
  const { messages, demo } = await c.req.json<{ messages: Message[]; demo: boolean }>();
  const session = demo ? taxmaxi.DEMO : sessionOf(c);
  if (!taxmaxi.isConnected(session)) throw new taxmaxi.NotConnected();
  const asks = messages.filter((m) => m.role === "user");
  if (!asks.length || messages.some((m) => m.role !== "user" && m.role !== "assistant")) return c.json({ error: "No question." }, 400);
  if (asks.some((m) => m.parts.some((p) => p.type !== "text" || p.text.length > LONGEST_ASK))) return c.json({ error: "too_long" }, 413);
  const chat = await prepare(session, messages);
  if (chat.size > LONGEST_CHAT) return c.json({ error: "too_long" }, 413);
  // Nothing may wait between the count and the answer, which sets its dollars aside.
  const limit = count(visitorOf(c), demo, chat.dollars);
  if (limit) return c.json({ error: limit }, 429);
  const result = answer(chat, c.req.raw.signal);
  return createUIMessageStreamResponse({
    stream: toUIMessageStream({
      stream: result.stream,
      tools: chat.tools,
      onError: (err) => {
        console.error("chat:", err);
        // A tool's own words reach the model and the list of lookups; a
        // failure of Claude's reaches the user, who needs no detail.
        return err instanceof taxmaxi.NotConnected ? "not_connected" : "failed";
      },
    }),
  });
});
