import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { Hono } from "hono";
import { app } from "./app.ts";

// The built app and its API on one port. In development Vite does both.

const site = new Hono();
site.route("/", app);
site.use(serveStatic({ root: "dist" }));
serve({ fetch: site.fetch, port: Number(process.env.PORT || 5180) }, ({ port }) => console.log(`http://localhost:${port}`));
