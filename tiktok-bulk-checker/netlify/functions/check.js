
const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

function jsonResponse(statusCode, data) {
  return {
    statusCode,
    headers: {
      "Content-Type": "application/json",
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Headers": "Content-Type",
      "Access-Control-Allow-Methods": "POST, OPTIONS"
    },
    body: JSON.stringify(data)
  };
}

function extractVideoId(url) {
  const patterns = [
    /\/video\/(\d+)/,
    /\/v\/(\d+)/,
    /\/embed\/v2\/(\d+)/
  ];

  for (const pattern of patterns) {
    const match = url.match(pattern);
    if (match) return match[1];
  }

  return null;
}

async function resolveTikTokUrl(url) {
  const response = await fetch(url, {
    headers: {
      "User-Agent": USER_AGENT
    },
    redirect: "follow"
  });

  if (!response.ok) {
    throw new Error("Gagal membuka link TikTok.");
  }

  return response.url;
}

async function checkTikTok(url) {
  try {
    let finalUrl = url;

    if (
      url.includes("vm.tiktok.com") ||
      url.includes("vt.tiktok.com")
    ) {
      finalUrl = await resolveTikTokUrl(url);
    }

    const videoId = extractVideoId(finalUrl);

    if (!videoId) {
      throw new Error("ID video TikTok tidak ditemukan.");
    }

    const response = await fetch(
      `https://www.tiktok.com/api/item/detail/?itemId=${videoId}`,
      {
        headers: {
          "User-Agent": USER_AGENT,
          "Referer": "https://www.tiktok.com/",
          "Accept": "application/json, text/plain, */*",
          "Cookie": "ttwid="
        }
      }
    );

    if (!response.ok) {
      throw new Error(
        `TikTok API merespons HTTP ${response.status}.`
      );
    }

    const data = await response.json();

    const item =
      data?.itemInfo?.itemStruct ||
      data?.itemInfo?.item ||
      null;

    if (!item) {
      throw new Error(
        "Data video tidak tersedia. TikTok mungkin membatasi akses."
      );
    }

    const stats = item.stats || item.statsV2 || {};

    const views = Number(
      stats.playCount || stats.play_count || 0
    );

    const likes = Number(
      stats.diggCount || stats.digg_count || 0
    );

    const comments = Number(
      stats.commentCount || stats.comment_count || 0
    );

    const shares = Number(
      stats.shareCount || stats.share_count || 0
    );

    return {
      ok: true,
      platform: "TikTok",
      url: finalUrl,
      videoId,
      title: item.desc || "",
      author: item.author?.uniqueId || "",
      views,
      likes,
      comments,
      shares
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
      error: error.message
    };
  }
}

async function checkVideo(url) {
  if (!/^https?:\/\//i.test(url)) {
    return {
      ok: false,
      url,
      error: "Format URL tidak valid."
    };
  }

  if (
    url.includes("tiktok.com")
  ) {
    return checkTikTok(url);
  }

  return {
    ok: false,
    url,
    error: "Platform belum didukung."
  };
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
          (total, item) => total + (Number(item[key]) || 0),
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
