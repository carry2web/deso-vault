// Minimal same-network CORS proxy.
// GET /proxy?url=<encoded target> — fetches server-side (where CORS doesn't
// apply) and streams the response back with permissive CORS headers.
//
// Kept dependency-free (Node's built-in http/https only) so the image stays
// tiny and there is no npm supply-chain surface to worry about.

const http = require("http");
const https = require("https");
const { URL } = require("url");

const PORT = process.env.PORT || 3000;
const ALLOWED_ORIGINS = new Set([
  "http://deso-vault.carry2web.com",
  "https://deso-vault.carry2web.com",
]);

// This limits browser origins; it is not authentication for non-browser clients.
function setCorsHeaders(req, res) {
  const origin = req.headers.origin;
  if (!ALLOWED_ORIGINS.has(origin)) return false;

  res.setHeader("Access-Control-Allow-Origin", origin);
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  res.setHeader("Vary", "Origin");
  return true;
}

// The app only needs HTTPS upstream targets.
function isAllowedTarget(url) {
  try {
    const u = new URL(url);
    return u.protocol === "https:";
  } catch {
    return false;
  }
}

const server = http.createServer((req, res) => {
  const reqUrl = new URL(req.url, `http://${req.headers.host}`);

  if (reqUrl.pathname !== "/proxy") {
    res.writeHead(404).end("Not found");
    return;
  }

  if (!setCorsHeaders(req, res)) {
    res.writeHead(403).end("Forbidden");
    return;
  }

  if (req.method === "OPTIONS") {
    res.writeHead(204).end();
    return;
  }

  if (req.method !== "GET") {
    res.writeHead(405).end("Method not allowed");
    return;
  }

  const target = reqUrl.searchParams.get("url");
  if (!target || !isAllowedTarget(target)) {
    res.writeHead(400).end("Missing or invalid ?url=");
    return;
  }

  const upstream = https.get(target, { headers: { "User-Agent": "deso-vault-proxy/1.0" } }, (upRes) => {
    // Follow a single redirect hop (common for IPFS gateways / CDNs)
    if ([301, 302, 307, 308].includes(upRes.statusCode) && upRes.headers.location) {
      https.get(upRes.headers.location, { headers: { "User-Agent": "deso-vault-proxy/1.0" } }, (redirRes) => {
        res.writeHead(redirRes.statusCode, {
          "Content-Type": redirRes.headers["content-type"] || "application/octet-stream",
        });
        redirRes.pipe(res);
      }).on("error", () => res.writeHead(502).end("Upstream fetch failed"));
      return;
    }

    res.writeHead(upRes.statusCode, {
      "Content-Type": upRes.headers["content-type"] || "application/octet-stream",
    });
    upRes.pipe(res);
  });

  upstream.on("error", () => {
    res.writeHead(502).end("Upstream fetch failed");
  });

  // Guard against hanging connections
  upstream.setTimeout(15000, () => upstream.destroy());
});

server.listen(PORT, () => console.log(`proxy listening on :${PORT}`));
