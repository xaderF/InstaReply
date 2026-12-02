import { readFile } from "node:fs/promises";
import path from "node:path";
import { FastifyInstance } from "fastify";

/**
 * Serves the React console. The console is a single static ES module that talks to the
 * JSON API in routes/api.ts. All of these routes sit behind the session check.
 */
// Resolved from this file, not the working directory, so the server can be started from
// any folder. The build copies public/ next to the compiled routes/ (see package.json).
export const REACT_CONSOLE_JS_PATH = path.resolve(__dirname, "../public/reactConsole.js");

type ConsoleRouteOptions = {
  /** Read the file once and keep it in memory (production). Off in development so edits show on reload. */
  cacheAssets?: boolean;
};

export function registerConsoleRoutes(
  app: FastifyInstance,
  options: ConsoleRouteOptions = {}
): void {
  let cachedSource: Promise<string> | undefined;
  const loadConsoleSource = (): Promise<string> => {
    if (!options.cacheAssets) return readFile(REACT_CONSOLE_JS_PATH, "utf8");
    cachedSource ??= readFile(REACT_CONSOLE_JS_PATH, "utf8");
    return cachedSource;
  };

  app.get("/app", async (_request, reply) => {
    reply.type("text/html").send(renderConsoleShell());
  });

  app.get("/app/static/reactConsole.js", async (_request, reply) => {
    const source = await loadConsoleSource();
    reply.type("application/javascript").send(source);
  });

  // Old URLs from before the UIs were consolidated.
  app.get("/app-react", async (_request, reply) => reply.redirect("/app"));
  app.get("/admin", async (_request, reply) => reply.redirect("/app"));
}

function renderConsoleShell(): string {
  return `
    <!doctype html>
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>InstaReply Console</title>
        <style>
          :root {
            --ig-purple: #7b2ff7;
            --ig-pink: #f63795;
            --ig-orange: #ff7a18;
            --ink: #22233a;
            --muted: #5e5f76;
            --card: rgba(255, 255, 255, 0.9);
            --line: rgba(36, 36, 64, 0.14);
            --ok: #0e8a4b;
            --warn: #b87300;
            --err: #c83a4b;
          }
          * { box-sizing: border-box; }
          body {
            margin: 0;
            min-height: 100vh;
            color: var(--ink);
            font-family: "Avenir Next", "Segoe UI", "Noto Sans", sans-serif;
            background:
              radial-gradient(circle at 10% 10%, rgba(246, 55, 149, 0.24), transparent 34%),
              radial-gradient(circle at 88% 14%, rgba(123, 47, 247, 0.24), transparent 30%),
              radial-gradient(circle at 24% 88%, rgba(255, 122, 24, 0.2), transparent 34%),
              linear-gradient(160deg, #fff7fd, #f5f8ff);
          }
          #root { padding: 20px; }
        </style>
      </head>
      <body>
        <div id="root"></div>
        <script type="module" src="/app/static/reactConsole.js"></script>
      </body>
    </html>
  `;
}
