const VIDEO_HOSTS = [
  "www.tiktok.com",
  "m.tiktok.com",
  "vm.tiktok.com",
  "vt.tiktok.com",
  "tiktok.com"
];

const jsonResponse = (statusCode, data) => ({
  statusCode,
  headers: {
    "Content-Type": "application/json",
    "Cache-Control": "no-store"
  },
  body: JSON.stringify(data)
});

function validTikTokUrl(value) {
  try {
    const url = new URL(value);
    return (
      url.protocol === "https:" &&
      VIDEO_HOSTS.includes(url.hostname.toLowerCase())
    );
  } catch {
    return false;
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

function extractVideo(html) {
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

async function checkVideo(inputUrl) {
  if (!validTikTokUrl(inputUrl)) {
    throw new Error("Link TikTok tidak valid.");
  }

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

  if (
    finalUrl.hostname !== "www.tiktok.com" &&
    finalUrl.hostname !== "m.tiktok.com"
  ) {
    throw new Error("Redirect bukan halaman video TikTok.");
  }

  const html = await response.text();

  const video = extractVideo(html);

  if (!video) {
    throw new Error(
      "Statistik tidak ditemukan. TikTok mungkin membatasi akses atau mengubah struktur halaman."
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
    throw new Error("Data statistik tidak valid.");
  }

  return {
    ok: true,
    url: finalUrl.href,
    author: video.author,
    created: video.created
      ? new Date(Number(video.created) * 1000).toISOString()
      : "",
    views: video.views,
    likes: video.likes,
    comments: video.comments,
    shares: video.shares,
    status: "ok"
  };
}

exports.handler = async (event) => {
  if (event.httpMethod !== "POST") {
    return jsonResponse(405, {
      ok: false,
      error: "Method tidak diizinkan."
    });
  }

  try {
    const body = JSON.parse(event.body || "{}");
    const url = body.url;

    if (typeof url !== "string" || !url.trim()) {
      return jsonResponse(400, {
        ok: false,
        error: "Masukkan link TikTok."
      });
    }

    const result = await checkVideo(url.trim());

    return jsonResponse(200, result);

  } catch (error) {
    return jsonResponse(200, {
      ok: false,
      error: error.message || "Gagal mengambil data video.",
      status: "error"
    });
  }
};
