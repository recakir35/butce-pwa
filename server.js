const http = require("http");
const fs = require("fs");
const path = require("path");
const { execFile } = require("child_process");

const PORT = 5699;
const ROOT = __dirname;

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon"
};

function pingHost(host) {
  return new Promise((resolve) => {
    const safeHost = String(host || "192.168.1.1").replace(/[^a-zA-Z0-9.-]/g, "");
    if (!safeHost) {
      resolve(false);
      return;
    }
    const isWin = process.platform === "win32";
    const args = isWin ? ["-n", "1", "-w", "1000", safeHost] : ["-c", "1", "-W", "1", safeHost];
    execFile("ping", args, { timeout: 2500 }, (err) => {
      resolve(!err);
    });
  });
}

const server = http.createServer(async (req, res) => {
  const parsed = new URL(req.url, `http://localhost:${PORT}`);

  if (parsed.pathname === "/modem-status") {
    const host = parsed.searchParams.get("host") || "192.168.1.1";
    const online = await pingHost(host);
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
    res.end(JSON.stringify({ host, online }));
    return;
  }

  let urlPath = parsed.pathname;
  if (urlPath === "/") urlPath = "/index.html";

  const safePath = path.normalize(urlPath).replace(/^(\.\.[\/\\])+/, "");
  const filePath = path.join(ROOT, safePath);

  fs.readFile(filePath, (err, content) => {
    if (err) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Dosya bulunamadi");
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, { "Content-Type": MIME_TYPES[ext] || "application/octet-stream" });
    res.end(content);
  });
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`Uygulama calisiyor: http://localhost:${PORT}`);
});
