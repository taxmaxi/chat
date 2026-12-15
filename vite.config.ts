import { getRequestListener } from "@hono/node-server";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { existsSync } from "node:fs";
import { defineConfig, type Plugin } from "vite";

// The API runs inside the dev server, reloaded when its files change.
// What is set first wins: the shell, then .env.local, then .env.
const api: Plugin = {
  name: "api",
  configureServer(server) {
    for (const file of [".env.local", ".env"]) if (existsSync(file)) process.loadEnvFile(file);
    server.middlewares.use((req, res, next) => {
      if (!req.url?.startsWith("/api/")) return next();
      server
        .ssrLoadModule("/server/app.ts")
        .then(({ app }) => getRequestListener(app.fetch)(req, res))
        .catch(next);
    });
  },
};

export default defineConfig({
  plugins: [react(), tailwindcss(), api],
  server: {
    port: 5180,
    strictPort: true,
    watch: { ignored: ["**/.data/**"] },
    // Vite serves the project's files: never the keys, nor the tokens.
    fs: { deny: [".env", ".env.*", "*.{crt,pem}", "**/.git/**", "**/.data/**"] },
  },
});
