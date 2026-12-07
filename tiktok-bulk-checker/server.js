require("dotenv").config();

const express = require("express");
const path = require("path");
const rateLimit = require("express-rate-limit");

const app = express();

const PORT = process.env.PORT || 3000;
const APIFY_TOKEN = process.env.APIFY_TOKEN;
const MAX_VIDEOS = Number(process.env.MAX_VIDEOS || 30);

const APIFY_URL =
  "https://api.apify.com/v2/acts/k-data-lab~tiktok-scraper/run-sync-get-dataset-items";

app.use(express.json({ limit: "100kb" }));
app.use(express.static(path.join(__dirname, "public")));

app.use("/api/", rateLimit({
  windowMs: 60 * 1000,
  limit: 15,
  standardHeaders: "draft-7",
  legacyHeaders: false
}));

function isTikTokUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" &&
      (
        url.hostname === "tiktok.com" ||
        url.hostname.endsWith(".tiktok.com")
      );
  } catch {
    return false;
  }
}

function normalize(item, originalUrl) {
  const views = Number(item.views);
  const likes = Number(item.likes);
  const comments = Number(item.comments);
  const shares = Number(item.shares);

  if (![views, likes, comments, shares].every(Number.isFinite)) {
    return {
      url: originalUrl,
      status: "error",
      error: "Statistik tidak lengkap"
    };
  }

  return {
    url: item.url || originalUrl,
    author: item.authorUsername || item.username || "",
    created: item.createdAt || "",
    views,
    likes,
    comments,
    shares,
    status: "ok"
  };
}

app.post("/api/check", async (req, res) => {
  try {
    if (!APIFY_TOKEN) {
      return res.status(503).json({
        ok: false,
        error: "APIFY_TOKEN belum diatur di file .env"
      });
    }

    const input = Array.isArray(req.body.urls)
      ? req.body.urls
      : [req.body.url];

    const urls = [...new Set(
      input
        .filter(url => typeof url === "string")
        .map(url => url.trim())
    )];

    if (!urls.length) {
      return res.status(400).json({
        ok: false,
        error: "Masukkan link TikTok."
      });
    }

    if (urls.length > MAX_VIDEOS) {
      return res.status(400).json({
        ok: false,
        error: `Maksimal ${MAX_VIDEOS} video per pemeriksaan.`
      });
    }

    if (!urls.every(isTikTokUrl)) {
      return res.status(400).json({
        ok: false,
        error: "Ada link TikTok yang tidak valid."
      });
    }

    const response = await fetch(
      APIFY_URL + "?token=" + encodeURIComponent(APIFY_TOKEN) +
      "&timeout=120",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          videoUrls: urls
        }),
        signal: AbortSignal.timeout(150000)
      }
    );

    const raw = await response.text();

    let data;
    try {
      data = JSON.parse(raw);
    } catch {
      data = null;
    }

    if (!response.ok) {
      console.error("Apify:", response.status, raw);

      return res.status(502).json({
        ok: false,
        error: data?.error?.message ||
          data?.message ||
          "Apify gagal memproses video."
      });
    }

    if (!Array.isArray(data)) {
      return res.status(502).json({
        ok: false,
        error: "Format data Apify tidak sesuai."
      });
    }

    const results = urls.map(url => {
      const index = data.findIndex(item =>
        item.url === url
      );

      if (index === -1) {
        return {
          url,
          status: "error",
          error: "Video tidak ditemukan."
        };
      }

      return normalize(data[index], url);
    });

    res.json({
      ok: true,
      total: results.length,
      results
    });

  } catch (error) {
    console.error(error);

    res.status(500).json({
      ok: false,
      error: error.name === "TimeoutError" ||
        error.name === "AbortError"
        ? "Waktu pemeriksaan habis."
        : "Server mengalami kesalahan."
    });
  }
});

app.get("/api/health", (req, res) => {
  res.json({
    ok: true,
    service: "TikTok Bulk Checker",
    apiConfigured: Boolean(APIFY_TOKEN)
  });
});

app.get("/", (req, res) => {
  res.sendFile(
    path.join(__dirname, "public", "index.html")
  );
});

app.listen(PORT, () => {
  console.log("================================");
  console.log("TikTok Bulk Checker aktif");
  console.log("http://localhost:" + PORT);
  console.log("================================");
});
