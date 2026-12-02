const express = require("express");
const path = require("path");
const fs = require("fs");
const { Readable } = require("stream");

const app = express();

// AO-SEO01B: canonical redirect from apex domain to www.
// Keeps the original path and query string.
function canonicalWwwRedirect(req, res, next) {
  const host = String(req.headers.host || "").split(":")[0].toLowerCase();

  const legacyHosts = new Set([
    "patroai.com",
    "patroai.com.br",
    "www.patroai.com.br",
  ]);

  if (legacyHosts.has(host)) {
    return res.redirect(308, `https://www.patroai.com${req.originalUrl || "/"}`);
  }

  return next();
}

app.use(canonicalWwwRedirect);

// Cross-project institutional homepage bridge (draft only).
// The PatroAI commercial landing R11 is deployed independently at patroai.com.br.
// Keep the ORKIO application, API, blog and legal pages on this service unchanged.
function routeInstitutionalHomepage(req, res, next) {
  const host = String(req.headers.host || "").split(":")[0].toLowerCase();
  if ((req.method === "GET" || req.method === "HEAD") &&
      host === "www.patroai.com" && req.path === "/") {
    return res.redirect(302, "https://patroai.com.br" + req.originalUrl);
  }
  return next();
}
app.use(routeInstitutionalHomepage);

const PORT = process.env.PORT || 8080;
const API_BASE_URL = (process.env.API_BASE_URL || "").replace(/\/+$/, "");
const USE_API_PROXY = /^(1|true|yes|on)$/i.test(
  String(process.env.USE_API_PROXY || "true").trim()
);
const PUBLIC_API_BASE_URL = (
  process.env.VITE_API_BASE_URL ||
  process.env.VITE_API_URL ||
  process.env.API_BASE_URL ||
  ""
).replace(/\/+$/, "");
const BROWSER_API_BASE_URL = USE_API_PROXY ? "/api" : PUBLIC_API_BASE_URL;

if (!API_BASE_URL) {
  console.error("[ORKIO_WEB_PROXY] Missing required env API_BASE_URL");
  process.exit(1);
}

const distDir = path.join(__dirname, "dist");

app.disable("x-powered-by");

const HARD_NO_STORE = "no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0, s-maxage=0";
const HTML_REVALIDATE = "no-cache, max-age=0, must-revalidate";
const MANIFEST_REVALIDATE = "no-cache, max-age=0, must-revalidate";
const IMMUTABLE_ASSET = "public, max-age=31536000, immutable";
const STATIC_REVALIDATE = "public, max-age=86400, must-revalidate";

function setHardNoStore(res) {
  res.setHeader("Cache-Control", HARD_NO_STORE);
  res.setHeader("Pragma", "no-cache");
  res.setHeader("Expires", "0");
  res.setHeader("Surrogate-Control", "no-store");
  res.setHeader("CDN-Cache-Control", "no-store");
  res.setHeader("Vary", "Accept-Encoding");
  res.setHeader("X-EFATA777-Recovery", "v20-polish-pwa-network-only");
}

function setHtmlRevalidate(res) {
  res.setHeader("Cache-Control", HTML_REVALIDATE);
  res.setHeader("Vary", "Accept-Encoding");
  res.setHeader("X-EFATA777-Recovery", "v20-polish-pwa-network-only");
}

function setManifestRevalidate(res) {
  res.setHeader("Cache-Control", MANIFEST_REVALIDATE);
  res.setHeader("Vary", "Accept-Encoding");
  res.setHeader("X-EFATA777-Recovery", "v20-polish-pwa-network-only");
}

function sendFileWithHeaders(res, absolutePath, contentType, setHeaders, fallbackBody = null) {
  if (typeof setHeaders === "function") setHeaders(res);
  if (contentType) res.type(contentType);

  if (fs.existsSync(absolutePath)) {
    return res.sendFile(absolutePath);
  }

  if (fallbackBody !== null && fallbackBody !== undefined) {
    return res.status(200).send(fallbackBody);
  }

  return res.status(404).send("Not found");
}

function runtimeEnvScript() {
  const env = {
    API_BASE_URL: BROWSER_API_BASE_URL,
    VITE_API_BASE_URL: BROWSER_API_BASE_URL,
    VITE_API_URL: BROWSER_API_BASE_URL,
    VITE_APP_ENV: process.env.VITE_APP_ENV || process.env.NODE_ENV || "production",
    VITE_PUBLIC_APP_URL: process.env.VITE_PUBLIC_APP_URL || "https://www.patroai.com",
    VITE_DEFAULT_TENANT: process.env.VITE_DEFAULT_TENANT || "public",
    USE_API_PROXY: process.env.USE_API_PROXY || "false",
  };

  return `window.__ORKIO_ENV__ = Object.assign({}, window.__ORKIO_ENV__ || {}, ${JSON.stringify(env)});\n`;
}

function proxyRequestHeaders(req) {
  const headers = { ...req.headers };
  delete headers.host;
  delete headers.connection;
  delete headers["content-length"];
  delete headers["accept-encoding"];
  return headers;
}

function proxyResponseHeaders(upstream, res) {
  upstream.headers.forEach((value, key) => {
    const normalized = String(key || "").toLowerCase();
    if (
      normalized === "connection" ||
      normalized === "content-encoding" ||
      normalized === "content-length" ||
      normalized === "transfer-encoding"
    ) {
      return;
    }
    res.setHeader(key, value);
  });
}

const CONSERVATIVE_SW = `// EFATA777 V20 — installability network-only Service Worker
// Objetivo:
// - satisfazer critérios Chromium de installability com fetch handler real;
// - manter landing rápida e sem cache agressivo;
// - não fazer precache, não fazer warmAppShell, não cachear API;
// - limpar caches legados e responder sempre pela rede.

const EFATA777_SW_VERSION = "v20-polish-pwa-network-only";

async function clearLegacyCaches() {
  try {
    if (!self.caches) return;
    const keys = await caches.keys();
    await Promise.all(
      keys
        .filter((key) => /orkio|patroai|efata777/i.test(String(key || "")))
        .map((key) => caches.delete(key))
    );
  } catch {}
}

self.addEventListener("install", (event) => {
  self.skipWaiting();
  event.waitUntil(clearLegacyCaches());
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      await clearLegacyCaches();
      try {
        await self.clients.claim();
      } catch {}
    })()
  );
});

function shouldNetworkHandle(request) {
  try {
    if (!request || request.method !== "GET") return false;

    const url = new URL(request.url);
    if (url.origin !== self.location.origin) return false;

    // Nunca interceptar API/eventos/sockets/transcrições/env runtime.
    if (url.pathname.startsWith("/api/")) return false;
    if (url.pathname === "/env.js") return false;
    if (url.pathname.startsWith("/sockjs")) return false;

    // Critério de installability Chromium: SW precisa ter fetch handler real.
    // Usamos network-only para todos os GET same-origin elegíveis.
    return true;
  } catch {
    return false;
  }
}

// Fetch handler real, porém conservador:
// - event.respondWith(fetch(...)) somente para GET same-origin elegíveis;
// - sem cache, sem fallback offline, sem shell pré-carregado;
// - evita pending por cache antigo e satisfaz installability.
self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (!shouldNetworkHandle(request)) return;

  event.respondWith(
    fetch(request).catch(() => {
      // Sem fallback HTML para não mascarar erro real nem travar landing.
      return new Response("", {
        status: 503,
        statusText: "Network unavailable",
        headers: {
          "Content-Type": "text/plain; charset=utf-8",
          "X-EFATA777-SW": EFATA777_SW_VERSION,
        },
      });
    })
  );
});

self.addEventListener("message", (event) => {
  try {
    const type = event?.data?.type;

    if (type === "SKIP_WAITING") {
      self.skipWaiting();
      return;
    }

    if (type === "EFATA777_CLEAR_LEGACY_CACHES") {
      event.waitUntil(clearLegacyCaches());
      return;
    }

    if (type === "EFATA777_PWA_DIAGNOSTIC") {
      event?.source?.postMessage?.({
        type: "EFATA777_PWA_DIAGNOSTIC_RESULT",
        sw_version: EFATA777_SW_VERSION,
        cache_policy: "network-only",
        cache_keys_cleared: true,
      });
    }
  } catch {}
});
`;

app.get("/healthz", (_req, res) => {
  res.status(200).json({ ok: true });
});

app.get("/env.js", (_req, res) => {
  setHardNoStore(res);
  res.type("application/javascript; charset=utf-8");
  res.status(200).send(runtimeEnvScript());
});

// EFATA777 V20: /sw.js anti-cache forte com SW conservador network-only.
// Importante: Service-Worker-Allowed permite scope "/" sem cache agressivo.
app.get("/sw.js", (_req, res) => {
  setHardNoStore(res);
  res.setHeader("Service-Worker-Allowed", "/");
  res.type("application/javascript; charset=utf-8");

  const distSw = path.join(distDir, "sw.js");
  if (fs.existsSync(distSw)) return res.sendFile(distSw);
  return res.status(200).send(CONSERVATIVE_SW);
});

app.get("/public_sw.js", (_req, res) => {
  setHardNoStore(res);
  res.setHeader("Service-Worker-Allowed", "/");
  res.type("application/javascript; charset=utf-8");

  const publicSw = path.join(__dirname, "public_sw.js");
  if (fs.existsSync(publicSw)) return res.sendFile(publicSw);
  return res.status(200).send(CONSERVATIVE_SW);
});

app.get("/manifest.webmanifest", (_req, res) => {
  const distManifest = path.join(distDir, "manifest.webmanifest");
  const publicManifest = path.join(__dirname, "public", "manifest.webmanifest");

  sendFileWithHeaders(
    res,
    fs.existsSync(distManifest) ? distManifest : publicManifest,
    "application/manifest+json; charset=utf-8",
    setManifestRevalidate,
    JSON.stringify({
      id: "/app",
      name: "Grupo Patroai",
      short_name: "Patroai",
      start_url: "/app?source=pwa",
      scope: "/",
      display: "standalone",
      theme_color: "#030713",
      background_color: "#030713",
      icons: [
        { src: "/icons/patroai-pwa-192-v18.png", sizes: "192x192", type: "image/png", purpose: "any" },
        { src: "/icons/patroai-maskable-192-v18.png", sizes: "192x192", type: "image/png", purpose: "maskable" },
        { src: "/icons/patroai-pwa-512-v18.png", sizes: "512x512", type: "image/png", purpose: "any" },
        { src: "/icons/patroai-maskable-512-v18.png", sizes: "512x512", type: "image/png", purpose: "maskable" }
      ]
    })
  );
});

app.get(["/", "/index.html"], (_req, res) => {
  sendFileWithHeaders(res, path.join(distDir, "index.html"), "text/html; charset=utf-8", setHtmlRevalidate);
});

app.use(
  express.static(distDir, {
    index: false,
    etag: true,
    lastModified: true,
    setHeaders(res, filePath) {
      const basename = path.basename(filePath).toLowerCase();
      const rel = filePath.replace(distDir, "").replace(/\\/g, "/").toLowerCase();

      if (basename === "sw.js") {
        setHardNoStore(res);
        res.setHeader("Service-Worker-Allowed", "/");
        return;
      }

      if (basename === "manifest.webmanifest") {
        setManifestRevalidate(res);
        return;
      }

      if (basename === "index.html" || basename === "env.js") {
        setHtmlRevalidate(res);
        return;
      }

      if (rel.startsWith("/assets/")) {
        res.setHeader("Cache-Control", IMMUTABLE_ASSET);
        res.setHeader("Vary", "Accept-Encoding");
        return;
      }

      if (/\.(png|jpg|jpeg|gif|svg|webp|ico|woff2?|ttf|otf)$/i.test(basename)) {
        res.setHeader("Cache-Control", STATIC_REVALIDATE);
        res.setHeader("Vary", "Accept-Encoding");
      }
    },
  })
);

app.use("/api", async (req, res) => {
  const target = `${API_BASE_URL}${req.originalUrl}`;

  try {
    const upstream = await fetch(target, {
      method: req.method,
      headers: proxyRequestHeaders(req),
      body: ["GET", "HEAD"].includes(req.method) ? undefined : req,
      duplex: "half"
    });

    res.status(upstream.status);
    proxyResponseHeaders(upstream, res);

    if (!upstream.body) {
      res.end();
      return;
    }

    const contentType = upstream.headers.get("content-type") || "";
    if (!/text\/event-stream/i.test(contentType)) {
      const body = Buffer.from(await upstream.arrayBuffer());
      res.end(body);
      return;
    }

    Readable.fromWeb(upstream.body).pipe(res);
  } catch (err) {
    console.error(err);

    res.status(502).json({
      detail: "WEB_PROXY_UPSTREAM_ERROR"
    });
  }
});

app.get("*", (_req, res) => {
  sendFileWithHeaders(res, path.join(distDir, "index.html"), "text/html; charset=utf-8", setHtmlRevalidate);
});

app.listen(PORT, () => {
  console.log(`ORKIO WEB running on ${PORT}`);
});
