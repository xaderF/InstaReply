import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

/** The Fastify server. In development Vite forwards these paths to it, so cookies just work. */
const SERVER = "http://localhost:3000";
const SERVER_PATHS = ["/api", "/login", "/logout", "/oauth", "/docs", "/health"];

export default defineConfig({
  // The console is served under /app by the Fastify server in production.
  base: "/app/",
  plugins: [react()],
  server: {
    port: 5173,
    proxy: Object.fromEntries(SERVER_PATHS.map((path) => [path, { target: SERVER }]))
  },
  build: {
    outDir: "dist",
    emptyOutDir: true
  },
  test: {
    environment: "jsdom",
    setupFiles: ["./src/test/setup.ts"],
    css: false
  }
});
