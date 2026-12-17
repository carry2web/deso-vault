// Minimal same-network CORS proxy.
// GET /proxy?url=<encoded target> — fetches server-side (where CORS doesn't
// apply) and streams the response back to the configured app origin.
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
const ALLOWED_UPSTREAM_HOSTS = new Set(
  (process.env.PROXY_ALLOWED_HOSTS || "")
    .split(",")
    .map((host) => host.trim().toLowerCase())
    .filter(Boolean),
);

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

function getAllowedTarget(value, base) {
  try {
    const url = new URL(value, base);
    if (
      url.protocol !== "https:"
      || url.username
      || url.password
      || (url.port && url.port !== "443")
      || !ALLOWED_UPSTREAM_HOSTS.has(url.hostname.toLowerCase())
    ) {
      return null;
    }
    return url;
  } catch {
    return null;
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

  const requestedTarget = reqUrl.searchParams.get("url");
  if (!requestedTarget) {
    res.writeHead(400).end("Missing ?url=");
    return;
  }

  const target = getAllowedTarget(requestedTarget);
  if (!target) {
    res.writeHead(403).end("Upstream host is not allowed");
    return;
  }

  const upstream = https.get(target, { headers: { "User-Agent": "deso-vault-proxy/1.0" } }, (upRes) => {
    // Follow a single redirect hop (common for IPFS gateways / CDNs)
    if ([301, 302, 307, 308].includes(upRes.statusCode) && upRes.headers.location) {
      const redirectTarget = getAllowedTarget(upRes.headers.location, target);
      if (!redirectTarget) {
        upRes.resume();
        res.writeHead(502).end("Redirect host is not allowed");
        return;
      }

      const redirectRequest = https.get(redirectTarget, { headers: { "User-Agent": "deso-vault-proxy/1.0" } }, (redirRes) => {
        res.writeHead(redirRes.statusCode, {
          "Content-Type": redirRes.headers["content-type"] || "application/octet-stream",
        });
        redirRes.pipe(res);
      });
      redirectRequest.on("error", () => res.writeHead(502).end("Upstream fetch failed"));
      redirectRequest.setTimeout(15000, () => redirectRequest.destroy());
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

if (ALLOWED_UPSTREAM_HOSTS.size === 0) {
  console.warn("PROXY_ALLOWED_HOSTS is empty; all upstream requests will be rejected");
}

server.listen(PORT, () => console.log(`proxy listening on :${PORT}`));
