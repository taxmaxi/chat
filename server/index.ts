import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { Hono } from "hono";
import { app } from "./app.ts";
import { config } from "./config.ts";

// The built app and its API on one port. In development Vite does both.

// The page runs our own code and loads from here and from TaxMaxi, which has
// the coins' pictures: nothing an answer says can send a figure elsewhere.
// Styles set on an element are ours (the bar of a sale).
const policy = [
  "default-src 'self'",
  `img-src 'self' ${config.taxmaxi}`,
  "style-src 'self' 'unsafe-inline'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

const site = new Hono();
site.use(async (c, next) => {
  await next();
  c.header("Content-Security-Policy", policy);
});
site.route("/", app);
site.use(serveStatic({ root: "dist" }));
serve({ fetch: site.fetch, port: Number(process.env.PORT || 5180) }, ({ port }) => console.log(`http://localhost:${port}`));
