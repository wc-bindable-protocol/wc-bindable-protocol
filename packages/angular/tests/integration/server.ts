/**
 * Static file server for a built Angular application (see `app.ts`).
 */
import http from "node:http";
import fs from "node:fs";
import path from "node:path";

const MIME: Record<string, string> = {
  ".html": "text/html",
  ".js": "application/javascript",
  ".css": "text/css",
  ".json": "application/json",
};

export interface IntegrationServer {
  port: number;
  close: () => Promise<void>;
}

export function startServer(dir: string, port: number): Promise<IntegrationServer> {
  const root = path.resolve(dir);

  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const url = (req.url ?? "/").split("?")[0];
      const file = path.join(root, url === "/" ? "index.html" : url);
      if (file.startsWith(root) && fs.existsSync(file) && fs.statSync(file).isFile()) {
        res.writeHead(200, { "Content-Type": MIME[path.extname(file)] ?? "application/octet-stream" });
        fs.createReadStream(file).pipe(res);
        return;
      }
      res.writeHead(404);
      res.end("Not found");
    });

    server.listen(port, () => {
      const addr = server.address();
      resolve({
        port: typeof addr === "object" && addr ? addr.port : port,
        close: () => new Promise<void>((r) => { server.close(() => r()); }),
      });
    });
  });
}
