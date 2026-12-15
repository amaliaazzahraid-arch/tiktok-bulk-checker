
const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

function jsonResponse(statusCode, data) {
  return {
    statusCode,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Headers": "Content-Type",
      "Access-Control-Allow-Methods": "POST, OPTIONS"
    },
    body: JSON.stringify(data)
  };
}

function extractVideoId(url) {
  const match = url.match(/\/(?:video|photo)\/(\d+)/);
  return match ? match[1] : null;
}

function getStats(item) {
  const stats = item.statsV2 || item.stats || {};

  return {
    views: Number(
      stats.playCount ??
      stats.play_count ??
      stats.viewCount ??
      0
    ),
    likes: Number(
      stats.diggCount ??
      stats.digg_count ??
      stats.likeCount ??
      0
    ),
    comments: Number(
      stats.commentCount ??
      stats.comment_count ??
      0
    ),
    shares: Number(
      stats.shareCount ??
      stats.share_count ??
      0
    )
  };
}

function extractItem(html, videoId) {
  // METODE 1: UNIVERSAL DATA
  const universalMatch = html.match(
    /<script[^>]*id=["']__UNIVERSAL_DATA_FOR_REHYDRATION__["'][^>]*>([\s\S]*?)<\/script>/i
  );

  if (universalMatch) {
    try {
      const data = JSON.parse(universalMatch[1]);

      const item =
        data?.__DEFAULT_SCOPE__?.["webapp.video-detail"]
          ?.itemInfo?.itemStruct;

      if (item && String(item.id) === videoId) {
        return item;
      }
    } catch (error) {
      // Lanjut ke metode berikutnya
    }
  }

  // METODE 2: SIGI STATE
  const sigiMatch = html.match(
    /<script[^>]*id=["']SIGI_STATE["'][^>]*>([\s\S]*?)<\/script>/i
  );

  if (sigiMatch) {
    try {
      const data = JSON.parse(sigiMatch[1]);
      const item =
        data?.ItemModule?.[videoId];

      if (item && String(item.id) === videoId) {
        return item;
      }
    } catch (error) {
      // Lanjut ke metode berikutnya
    }
  }

  return null;
}

async function resolveUrl(url) {
  const response = await fetch(url, {
    redirect: "follow",
    headers: {
      "User-Agent": USER_AGENT
    },
    signal: AbortSignal.timeout(15000)
  });

  if (!response.ok) {
    throw new Error(
      `Gagal membuka link: HTTP ${response.status}`
    );
  }

  return response.url;
}

async function checkTikTok(url) {
  try {
    const finalUrl = await resolveUrl(url);
    const videoId = extractVideoId(finalUrl);

    if (!videoId) {
      throw new Error(
        "ID video tidak ditemukan. Pastikan link merupakan link video TikTok."
      );
    }

    const response = await fetch(finalUrl, {
      method: "GET",
      redirect: "follow",
      headers: {
        "User-Agent": USER_AGENT,
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7",
        "Referer": "https://www.tiktok.com/"
      },
      signal: AbortSignal.timeout(20000)
    });

    if (!response.ok) {
      throw new Error(
        `TikTok menolak request: HTTP ${response.status}`
      );
    }

    const html = await response.text();

    if (
      html.includes("captcha") ||
      html.includes("verify")
    ) {
      // Tetap periksa data dahulu sebelum menyimpulkan diblokir.
    }

    const item = extractItem(html, videoId);

    if (!item) {
      throw new Error(
        "Data statistik tidak ditemukan. TikTok mungkin membatasi akses server atau mengubah struktur halaman."
      );
    }

    const stats = getStats(item);

    return {
      ok: true,
      platform: "TikTok",
      url: finalUrl,
      videoId,
      title: item.desc || "",
      author: item.author?.uniqueId || "",
      views: stats.views,
      likes: stats.likes,
      comments: stats.comments,
      shares: stats.shares
    };

  } catch (error) {
    return {
      ok: false,
      platform: "TikTok",
      url,
      views: 0,
      likes: 0,
      comments: 0,
      shares: 0,
      error: error.message || "Gagal mengambil data TikTok."
    };
  }
}

async function checkVideo(url) {
  try {
    const parsed = new URL(url);

    if (!["http:", "https:"].includes(parsed.protocol)) {
      throw new Error("Protokol URL tidak valid.");
    }

    const hostname = parsed.hostname.toLowerCase();

    const isTikTok =
      hostname === "tiktok.com" ||
      hostname.endsWith(".tiktok.com");

    if (isTikTok) {
      return await checkTikTok(url);
    }

    return {
      ok: false,
      url,
      error: "Platform belum didukung oleh scraper ini."
    };

  } catch (error) {
    return {
      ok: false,
      url,
      error: error.message
    };
  }
}

exports.handler = async event => {
  if (event.httpMethod === "OPTIONS") {
    return jsonResponse(200, { ok: true });
  }

  if (event.httpMethod !== "POST") {
    return jsonResponse(405, {
      ok: false,
      status: "error",
      error: "Method tidak diizinkan."
    });
  }

  try {
    const body = JSON.parse(event.body || "{}");

    // MODE BULK
    if (Array.isArray(body.urls)) {
      const urls = body.urls
        .filter(url => typeof url === "string")
        .map(url => url.trim())
        .filter(Boolean);

      if (!urls.length) {
        return jsonResponse(400, {
          ok: false,
          error: "Masukkan minimal satu link."
        });
      }

      if (urls.length > 30) {
        return jsonResponse(400, {
          ok: false,
          error: "Maksimal 30 link."
        });
      }

      if (urls.some(url => url.length > 4096)) {
        return jsonResponse(400, {
          ok: false,
          error: "Ada link yang terlalu panjang."
        });
      }

      const results = [];

      // 3 LINK SEKALIGUS
      for (let i = 0; i < urls.length; i += 3) {
        const batch = urls.slice(i, i + 3);

        const batchResults = await Promise.all(
          batch.map(url => checkVideo(url))
        );

        results.push(...batchResults);
      }

      const successful = results.filter(item => item.ok);

      const sum = key =>
        successful.reduce(
          (total, item) =>
            total + (Number(item[key]) || 0),
          0
        );

      return jsonResponse(200, {
        ok: true,
        mode: "bulk",
        total: results.length,
        success: successful.length,
        failed: results.length - successful.length,
        totalViews: sum("views"),
        totalLikes: sum("likes"),
        totalComments: sum("comments"),
        totalShares: sum("shares"),
        results
      });
    }

    // MODE SINGLE
    const url = body.url;

    if (
      typeof url !== "string" ||
      !url.trim() ||
      url.length > 4096
    ) {
      return jsonResponse(400, {
        ok: false,
        status: "error",
        error: "Masukkan URL yang valid."
      });
    }

    const result = await checkVideo(url.trim());

    return jsonResponse(200, result);

  } catch (error) {
    return jsonResponse(400, {
      ok: false,
      status: "error",
      error: error.message || "Terjadi kesalahan."
    });
  }
};
