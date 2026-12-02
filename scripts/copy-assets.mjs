// tsc only emits .js for .ts files; copy the console's static files next to the compiled server.
import { cpSync } from "node:fs";

cpSync("apps/server/src/public", "dist/apps/server/src/public", { recursive: true });
