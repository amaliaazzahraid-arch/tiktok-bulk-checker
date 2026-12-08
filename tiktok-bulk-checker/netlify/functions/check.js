const PLATFORM_HOSTS = {
  tiktok: [
    "tiktok.com",
    "www.tiktok.com",
    "m.tiktok.com",
    "vm.tiktok.com",
    "vt.tiktok.com"
  ],
  shopee: [
    "shopee.co.id",
    "www.shopee.co.id",
    "sv.shopee.co.id",
    "id.shp.ee"
  ],
  instagram: [
    "instagram.com",
    "www.instagram.com"
  ],
  facebook: [
    "facebook.com",
    "www.facebook.com",
    "m.facebook.com",
    "fb.watch"
  ],
  threads: [
    "threads.net",
    "www.threads.net",
    "threads.com",
    "www.threads.com"
  ]
};

const jsonResponse = (statusCode, data) => ({
  statusCode,
  headers: {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store"
  },
  body: JSON.stringify(data)
});

function parseSupportedUrl(value) {
  try {
    const url = new URL(value);

    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      (url.port && url.port !== "443")
    ) {
      return null;
    }

    const hostname = url.hostname.toLowerCase();

    for (const [platform, hosts] of Object.entries(PLATFORM_HOSTS)) {
      if (hosts.includes(hostname)) {
        return { url, platform };
      }
    }

    return null;
  } catch {
    return null;
  }
}

function findVideoData(root) {
  const stack = [root];
  const visited = new Set();

  while (stack.length) {
    const current = stack.pop();

    if (!current || typeof current !== "object") continue;
    if (visited.has(current)) continue;

    visited.add(current);

    if (Array.isArray(current)) {
      stack.push(...current);
      continue;
    }

    const stats =
      current.stats ||
      current.statsV2 ||
      current.video?.stats;

    const author =
      current.author ||
      current.authorInfo ||
      current.video?.author;

    const playCount =
      stats?.playCount ??
      stats?.play_count ??
      stats?.viewCount;

    if (
      stats &&
      playCount !== undefined &&
      author
    ) {
      return {
        author:
          author.uniqueId ||
          author.unique_id ||
          author.nickname ||
          "",
        created:
          current.createTime ||
          current.create_time ||
          "",
        views: Number(playCount),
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

    for (const value of Object.values(current)) {
      if (value && typeof value === "object") {
        stack.push(value);
      }
    }
  }

  return null;
}

function extractJson(html, marker) {
  const start = html.indexOf(marker);
  if (start === -1) return null;

  const contentStart = html.indexOf("{", start);
  if (contentStart === -1) return null;

  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = contentStart; i < html.length; i++) {
    const char = html[i];

    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (char === "\\") {
        escaped = true;
      } else if (char === '"') {
        inString = false;
      }
      continue;
    }

    if (char === '"') {
      inString = true;
    } else if (char === "{") {
      depth++;
    } else if (char === "}") {
      depth--;

      if (depth === 0) {
        try {
          return JSON.parse(html.slice(contentStart, i + 1));
        } catch {
          return null;
        }
      }
    }
  }

  return null;
}

function extractTikTokVideo(html) {
  const markers = [
    "__UNIVERSAL_DATA_FOR_REHYDRATION__",
    "SIGI_STATE"
  ];

  for (const marker of markers) {
    const data = extractJson(html, marker);
    if (!data) continue;

    const result = findVideoData(data);
    if (result) return result;
  }

  return null;
}

async function checkTikTok(inputUrl) {
  const response = await fetch(inputUrl, {
    method: "GET",
    redirect: "follow",
    headers: {
      "User-Agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36",
      "Accept":
        "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      "Accept-Language": "id-ID,id;q=0.9,en-US;q=0.8",
      "Referer": "https://www.tiktok.com/"
    },
    signal: AbortSignal.timeout(20000)
  });

  if (!response.ok) {
    throw new Error(
      `TikTok menolak permintaan (${response.status}).`
    );
  }

  const finalUrl = new URL(response.url);
  const finalHost = finalUrl.hostname.toLowerCase();

  if (
    !PLATFORM_HOSTS.tiktok.includes(finalHost)
  ) {
    throw new Error("Redirect bukan halaman TikTok.");
  }

  const html = await response.text();
  const video = extractTikTokVideo(html);

  if (!video) {
    throw new Error(
      "Statistik TikTok tidak ditemukan. Platform mungkin membatasi akses atau mengubah struktur halaman."
    );
  }

  if (
    ![
      video.views,
      video.likes,
      video.comments,
      video.shares
    ].every(Number.isFinite)
  ) {
    throw new Error("Data statistik TikTok tidak valid.");
  }

  return {
    ok: true,
    platform: "TikTok",
    url: finalUrl.href,
    author: video.author,
    created: video.created
      ? new Date(Number(video.created) * 1000).toISOString()
      : "",
    views: video.views,
    likes: video.likes,
    comments: video.comments,
    shares: video.shares,
    status: "ok",
    message: "Statistik berhasil diambil."
  };
}

async function checkVideo(inputUrl) {
  const detected = parseSupportedUrl(inputUrl);

  if (!detected) {
    return {
      ok: false,
      platform: "unknown",
      url: inputUrl,
      status: "error",
      error: "URL tidak valid atau platform belum didukung."
    };
  }

  const { platform } = detected;

  if (platform === "tiktok") {
    try {
      return await checkTikTok(detected.url.href);
    } catch (error) {
      return {
        ok: false,
        platform: "TikTok",
        url: detected.url.href,
        status: "error",
        error: error.message || "Gagal mengambil data TikTok."
      };
    }
  }

  const platformNames = {
    shopee: "Shopee Video",
    instagram: "Instagram",
    facebook: "Facebook",
    threads: "Threads"
  };

  return {
    ok: false,
    platform: platformNames[platform],
    url: detected.url.href,
    status: "unavailable",
    error:
      `Link ${platformNames[platform]} berhasil dikenali, tetapi jumlah views belum dapat diambil melalui akses publik tanpa login atau otorisasi.`
  };
}

exports.handler = async (event) => {
  if (event.httpMethod !== "POST") {
    return jsonResponse(405, {
      ok: false,
      status: "error",
      error: "Method tidak diizinkan."
    });
  }

  try {
    const body = JSON.parse(event.body || "{}");
    const url = body.url;

    if (
      typeof url !== "string" ||
      !url.trim() ||
      url.length > 2048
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
