
const crypto = require("crypto");

const PLATFORM_HOSTS = {
  tiktok: [
    "www.tiktok.com", "m.tiktok.com", "vm.tiktok.com",
    "vt.tiktok.com", "tiktok.com"
  ],
  shopee: [
    "shopee.co.id", "www.shopee.co.id",
    "sv.shopee.co.id", "id.shp.ee"
  ],
  instagram: ["instagram.com", "www.instagram.com"],
  facebook: ["facebook.com", "www.facebook.com", "m.facebook.com", "fb.watch"],
  threads: ["threads.net", "www.threads.net", "threads.com", "www.threads.com"]
};

const SHOPEE_API_PATH = "/api/v2/video/get_video_detail_performance";
const SHOPEE_API_HOST = "https://partner.shopeemobile.com";

const jsonResponse = (statusCode, data) => ({
  statusCode,
  headers: {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store"
  },
  body: JSON.stringify(data)
});

/* =====================================================
   GENERAL HELPERS
===================================================== */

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
      if (hosts.includes(hostname)) return { url, platform };
    }

    return null;
  } catch {
    return null;
  }
}

function safeJsonParse(value) {
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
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
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') inString = false;
      continue;
    }

    if (char === '"') inString = true;
    else if (char === "{") depth++;
    else if (char === "}") {
      depth--;

      if (depth === 0) {
        return safeJsonParse(html.slice(contentStart, i + 1));
      }
    }
  }

  return null;
}

function numberOrNull(value) {
  if (value === null || value === undefined || value === "") return null;

  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : null;
}

function walkObjects(root, callback) {
  const stack = [root];
  const visited = new Set();

  while (stack.length) {
    const current = stack.pop();

    if (!current || typeof current !== "object" || visited.has(current)) {
      continue;
    }

    visited.add(current);

    if (callback(current) === true) return;

    if (Array.isArray(current)) {
      stack.push(...current);
    } else {
      for (const value of Object.values(current)) {
        if (value && typeof value === "object") {
          stack.push(value);
        }
      }
    }
  }
}

/* =====================================================
   TIKTOK
===================================================== */

function findTikTokVideoData(root) {
  const stack = [root];
  const visited = new Set();

  while (stack.length) {
    const current = stack.pop();

    if (!current || typeof current !== "object" || visited.has(current)) {
      continue;
    }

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

    if (stats && playCount !== undefined) {
      return {
        author:
          author?.uniqueId ||
          author?.unique_id ||
          author?.nickname ||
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

function extractTikTokVideo(html) {
  for (const marker of [
    "__UNIVERSAL_DATA_FOR_REHYDRATION__",
    "SIGI_STATE"
  ]) {
    const data = extractJson(html, marker);
    if (!data) continue;

    const result = findTikTokVideoData(data);
    if (result) return result;
  }

  return null;
}

async function checkTikTok(inputUrl) {
  const response = await fetch(inputUrl, {
    method: "GET",
    redirect: "follow",
    headers: {
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36",
      "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      "Accept-Language": "id-ID,id;q=0.9,en-US;q=0.8",
      "Referer": "https://www.tiktok.com/"
    },
    signal: AbortSignal.timeout(20000)
  });

  if (!response.ok) {
    throw new Error(`TikTok menolak permintaan (${response.status}).`);
  }

  const finalUrl = new URL(response.url);

  if (!PLATFORM_HOSTS.tiktok.includes(finalUrl.hostname.toLowerCase())) {
    throw new Error("Redirect bukan halaman TikTok.");
  }

  const video = extractTikTokVideo(await response.text());

  if (!video) {
    throw new Error(
      "Statistik TikTok tidak ditemukan. TikTok mungkin membatasi akses atau mengubah struktur halaman."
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
    source: "public"
  };
}

/* =====================================================
   SHOPEE VIDEO
===================================================== */

function parseShopeeVideoLink(inputUrl) {
  const outer = new URL(inputUrl);
  let videoUrl = outer;

  const redirectValue = outer.searchParams.get("redir");

  if (redirectValue) {
    let decoded;

    try {
      decoded = new URL(redirectValue);
    } catch {
      throw new Error("Parameter redir pada link Shopee tidak valid.");
    }

    if (
      decoded.protocol !== "https:" ||
      ![
        "sv.shopee.co.id",
        "shopee.co.id",
        "www.shopee.co.id"
      ].includes(decoded.hostname.toLowerCase())
    ) {
      throw new Error("Tujuan redirect bukan domain video Shopee yang dikenal.");
    }

    videoUrl = decoded;
  }

  const host = videoUrl.hostname.toLowerCase();

  if (
    ![
      "sv.shopee.co.id",
      "shopee.co.id",
      "www.shopee.co.id"
    ].includes(host)
  ) {
    throw new Error("Domain video Shopee tidak dikenali.");
  }

  const match = videoUrl.pathname.match(
    /\/share-video\/([^/?#]+)/i
  );

  if (!match) {
    throw new Error("ID video tidak ditemukan pada link Shopee.");
  }

  let postId;

  try {
    postId = decodeURIComponent(match[1]);
  } catch {
    postId = match[1];
  }

  const userId =
    videoUrl.searchParams.get("shareUserId") ||
    outer.searchParams.get("shareUserId") ||
    "";

  return {
    postId,
    userId,
    videoUrl: videoUrl.href
  };
}

function collectShopeeMetrics(root) {
  const stack = [root];
  const visited = new Set();

  while (stack.length) {
    const current = stack.pop();

    if (!current || typeof current !== "object" || visited.has(current)) {
      continue;
    }

    visited.add(current);

    if (Array.isArray(current)) {
      stack.push(...current);
      continue;
    }

    const normalized = Object.fromEntries(
      Object.keys(current).map(key => [
        key.toLowerCase().replace(/[_-]/g, ""),
        current[key]
      ])
    );

    const views =
      normalized.views ??
      normalized.viewcount ??
      normalized.playcount ??
      normalized.playcnt ??
      normalized.playnumber ??
      normalized.videoviews;

    if (views !== undefined && Number.isFinite(Number(views))) {
      return {
        views: Number(views),
        likes: Number(
          normalized.likes ??
          normalized.likecount ??
          normalized.diggcount ??
          0
        ) || 0,
        comments: Number(
          normalized.comments ??
          normalized.commentcount ??
          0
        ) || 0,
        shares: Number(
          normalized.shares ??
          normalized.sharecount ??
          0
        ) || 0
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

function extractShopeeEmbeddedData(html) {
  const candidates = [];

  const scriptRegex =
    /<script\b[^>]*>([\s\S]*?)<\/script>/gi;

  let match;

  while ((match = scriptRegex.exec(html)) !== null) {
    const content = match[1].trim();

    if (
      !content ||
      content.length < 2 ||
      content.length > 5000000
    ) {
      continue;
    }

    const parsed = safeJsonParse(content);

    if (parsed) candidates.push(parsed);
  }

  for (const marker of [
    "__NEXT_DATA__",
    "__INITIAL_STATE__",
    "__APOLLO_STATE__",
    "window.__INITIAL_STATE__",
    "window.__DATA__"
  ]) {
    const parsed = extractJson(html, marker);
    if (parsed) candidates.push(parsed);
  }

  for (const candidate of candidates) {
    const metrics = collectShopeeMetrics(candidate);
    if (metrics) return metrics;
  }

  const metaRegex =
    /<meta\b[^>]*(?:property|name)=["'][^"']*(?:view|play)[^"']*["'][^>]*content=["'](\d+)["'][^>]*>/gi;

  const meta = metaRegex.exec(html);

  if (meta) {
    return {
      views: Number(meta[1]),
      likes: 0,
      comments: 0,
      shares: 0
    };
  }

  return null;
}

async function fetchShopeePublicPage(startUrl) {
  let current = new URL(startUrl);

  for (let hop = 0; hop < 4; hop++) {
    if (
      current.protocol !== "https:" ||
      !PLATFORM_HOSTS.shopee.includes(current.hostname.toLowerCase())
    ) {
      throw new Error("Redirect Shopee menuju domain yang tidak diizinkan.");
    }

    const response = await fetch(current.href, {
      method: "GET",
      redirect: "manual",
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36",
        "Accept": "text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8",
        "Accept-Language": "id-ID,id;q=0.9,en-US;q=0.8",
        "Referer": "https://shopee.co.id/"
      },
      signal: AbortSignal.timeout(18000)
    });

    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get("location");

      if (!location) {
        throw new Error("Shopee memberikan redirect tanpa alamat tujuan.");
      }

      current = new URL(location, current);
      continue;
    }

    if (!response.ok) {
      throw new Error(
        `Halaman publik Shopee merespons HTTP ${response.status}.`
      );
    }

    return {
      html: await response.text(),
      finalUrl: current.href
    };
  }

  throw new Error("Terlalu banyak redirect saat membuka halaman Shopee.");
}

async function tryShopeePublic(video) {
  const page = await fetchShopeePublicPage(video.videoUrl);
  const metrics = extractShopeeEmbeddedData(page.html);

  if (!metrics || !Number.isFinite(metrics.views)) {
    throw new Error(
      "Halaman publik Shopee terbuka, tetapi data views tidak ditemukan di HTML publik."
    );
  }

  return {
    ok: true,
    platform: "Shopee Video",
    url: page.finalUrl,
    author: "",
    created: "",
    views: metrics.views,
    likes: metrics.likes,
    comments: metrics.comments,
    shares: metrics.shares,
    status: "ok",
    source: "public"
  };
}

function getShopeeApiCredentials() {
  return {
    partnerId: process.env.SHOPEE_PARTNER_ID,
    partnerKey: process.env.SHOPEE_PARTNER_KEY,
    accessToken: process.env.SHOPEE_ACCESS_TOKEN,
    shopId: process.env.SHOPEE_SHOP_ID
  };
}

async function tryShopeeOfficialApi(video) {
  const credentials = getShopeeApiCredentials();

  const {
    partnerId,
    partnerKey,
    accessToken,
    shopId
  } = credentials;

  if (!partnerId || !partnerKey || !accessToken || !shopId) {
    throw new Error(
      "Kredensial Shopee Open Platform belum dikonfigurasi di Netlify."
    );
  }

  const timestamp = Math.floor(Date.now() / 1000);

  const baseString =
    `${partnerId}${SHOPEE_API_PATH}${timestamp}${accessToken}${shopId}`;

  const sign = crypto
    .createHmac("sha256", partnerKey)
    .update(baseString)
    .digest("hex");

  const endpoint = new URL(SHOPEE_API_PATH, SHOPEE_API_HOST);

  endpoint.searchParams.set("partner_id", partnerId);
  endpoint.searchParams.set("timestamp", String(timestamp));
  endpoint.searchParams.set("access_token", accessToken);
  endpoint.searchParams.set("shop_id", shopId);
  endpoint.searchParams.set("sign", sign);
  endpoint.searchParams.set("post_id", video.postId);

  const response = await fetch(endpoint.href, {
    method: "GET",
    headers: {
      "Accept": "application/json"
    },
    signal: AbortSignal.timeout(20000)
  });

  const data = await response.json().catch(() => null);

  if (!response.ok) {
    throw new Error(
      `Shopee Open Platform merespons HTTP ${response.status}.`
    );
  }

  if (!data || data.error) {
    throw new Error(
      data?.message ||
      data?.error ||
      "Shopee Open Platform tidak mengembalikan data performa video."
    );
  }

  const responseData = data.response || data;

  const performance =
    responseData.video_performance ||
    responseData.videoPerformance ||
    responseData.performance ||
    responseData;

  const views = Number(
    performance.views ??
    performance.view_count ??
    performance.play_count
  );

  if (!Number.isFinite(views)) {
    throw new Error(
      "Respons API Shopee tidak memiliki field views yang dikenali."
    );
  }

  return {
    ok: true,
    platform: "Shopee Video",
    url: video.videoUrl,
    author: "",
    created: "",
    views,
    likes: Number(
      performance.likes ??
      performance.like_count ??
      0
    ) || 0,
    comments: Number(
      performance.comments ??
      performance.comment_count ??
      0
    ) || 0,
    shares: Number(
      performance.shares ??
      performance.share_count ??
      0
    ) || 0,
    status: "ok",
    source: "official_api"
  };
}

async function checkShopee(inputUrl) {
  const video = parseShopeeVideoLink(inputUrl);
  let publicError = "";

  try {
    return await tryShopeePublic(video);
  } catch (error) {
    publicError = error.message || "Data publik Shopee tidak tersedia.";
  }

  try {
    return await tryShopeeOfficialApi(video);
  } catch (apiError) {
    const credentials = getShopeeApiCredentials();

    const hasCredentials = Boolean(
      credentials.partnerId &&
      credentials.partnerKey &&
      credentials.accessToken &&
      credentials.shopId
    );

    return {
      ok: false,
      platform: "Shopee Video",
      url: inputUrl,
      status: "unavailable",
      error: hasCredentials
        ? `Data publik tidak ditemukan dan API resmi gagal: ${apiError.message}`
        : `Data publik tidak ditemukan. API resmi belum aktif karena kredensial Shopee belum dipasang di Netlify. Detail: ${publicError}`
    };
  }
}

/* =====================================================
   INSTAGRAM
===================================================== */

function getInstagramShortcode(inputUrl) {
  const url = new URL(inputUrl);

  const match = url.pathname.match(
    /^\/(?:p|reel|reels|tv)\/([A-Za-z0-9_-]+)/i
  );

  if (!match) {
    throw new Error(
      "Link bukan URL postingan atau Reel Instagram yang valid."
    );
  }

  return match[1];
}

function collectInstagramPayloads(html) {
  const candidates = [];

  const scriptRegex =
    /<script\b[^>]*>([\s\S]*?)<\/script>/gi;

  let match;

  while ((match = scriptRegex.exec(html)) !== null) {
    const content = match[1].trim();

    if (
      !content ||
      content.length < 2 ||
      content.length > 5000000
    ) {
      continue;
    }

    const parsed = safeJsonParse(content);

    if (parsed) candidates.push(parsed);
  }

  for (const marker of [
    "__additionalDataLoaded",
    "__NEXT_DATA__",
    "window._sharedData",
    "PolarisPostRootQuery",
    "xdt_api__v1__media__shortcode__web_info"
  ]) {
    const parsed = extractJson(html, marker);
    if (parsed) candidates.push(parsed);
  }

  return candidates;
}

function findInstagramMetrics(root, shortcode) {
  let matched = null;

  walkObjects(root, current => {
    const mediaCode =
      current.code ||
      current.shortcode ||
      current.media?.code ||
      current.media?.shortcode;

    const views = numberOrNull(
      current.play_count ??
      current.playCount ??
      current.video_view_count ??
      current.videoViewCount ??
      current.video_play_count ??
      current.videoPlayCount
    );

    if (views === null) return false;

    const item = {
      views,
      likes: numberOrNull(
        current.like_count ??
        current.likeCount ??
        current.edge_media_preview_like?.count
      ),
      comments: numberOrNull(
        current.comment_count ??
        current.commentCount ??
        current.edge_media_to_comment?.count
      ),
      author:
        current.user?.username ||
        current.owner?.username ||
        current.owner?.full_name ||
        "",
      created:
        current.taken_at ??
        current.taken_at_timestamp ??
        current.takenAt ??
        ""
    };

    if (mediaCode === shortcode) {
      matched = item;
      return true;
    }

    return false;
  });

  return matched;
}

function parseInstagramDate(value) {
  if (!value) return "";

  const numeric = Number(value);

  if (Number.isFinite(numeric) && numeric > 0) {
    const date = new Date(
      numeric < 1000000000000
        ? numeric * 1000
        : numeric
    );

    return Number.isNaN(date.getTime())
      ? ""
      : date.toISOString();
  }

  const date = new Date(value);

  return Number.isNaN(date.getTime())
    ? ""
    : date.toISOString();
}

async function checkInstagram(inputUrl) {
  const shortcode = getInstagramShortcode(inputUrl);

  const pageUrl =
    `https://www.instagram.com/reel/${shortcode}/`;

  const response = await fetch(pageUrl, {
    method: "GET",
    redirect: "manual",
    headers: {
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36",
      "Accept": "text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8",
      "Accept-Language": "id-ID,id;q=0.9,en-US;q=0.8",
      "Referer": "https://www.instagram.com/"
    },
    signal: AbortSignal.timeout(20000)
  });

  if ([301, 302, 303, 307, 308].includes(response.status)) {
    throw new Error(
      "Instagram mengalihkan halaman. Reel mungkin memerlukan login atau akses tambahan."
    );
  }

  if (!response.ok) {
    throw new Error(
      `Instagram membatasi akses publik (HTTP ${response.status}).`
    );
  }

  const html = await response.text();
  const payloads = collectInstagramPayloads(html);

  let metrics = null;

  for (const payload of payloads) {
    metrics = findInstagramMetrics(payload, shortcode);

    if (metrics) break;
  }

  // Fallback hanya jika field views disebut secara eksplisit.
  if (!metrics) {
    for (const pattern of [
      /"play_count"\s*:\s*(\d+)/i,
      /"playCount"\s*:\s*(\d+)/i,
      /"video_view_count"\s*:\s*(\d+)/i,
      /"videoViewCount"\s*:\s*(\d+)/i
    ]) {
      const match = html.match(pattern);

      if (match) {
        metrics = {
          views: numberOrNull(match[1]),
          likes: null,
          comments: null,
          author: "",
          created: ""
        };

        break;
      }
    }
  }

  if (!metrics || metrics.views === null) {
    throw new Error(
      "Instagram berhasil dibuka, tetapi jumlah views tidak ditemukan pada data publik. Pastikan Reel dapat dilihat tanpa login atau coba lagi nanti."
    );
  }

  return {
    ok: true,
    platform: "Instagram",
    url: pageUrl,
    author: metrics.author || "",
    created: parseInstagramDate(metrics.created),
    views: metrics.views,
    likes: metrics.likes,
    comments: metrics.comments,
    shares: null,
    status: "ok",
    source: "instagram_public"
  };
}

/* =====================================================
   OTHER PLATFORMS
===================================================== */

function unavailableResult(platform, url) {
  const names = {
    facebook: "Facebook",
    threads: "Threads"
  };

  return {
    ok: false,
    platform: names[platform] || platform,
    url,
    status: "unavailable",
    error: `${
      names[platform] || platform
    } berhasil dikenali, tetapi pengambilan views belum tersedia.`
  };
}

/* =====================================================
   MAIN ROUTER
===================================================== */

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

  try {
    if (detected.platform === "tiktok") {
      return await checkTikTok(detected.url.href);
    }

    if (detected.platform === "shopee") {
      return await checkShopee(detected.url.href);
    }

    if (detected.platform === "instagram") {
      return await checkInstagram(detected.url.href);
    }

    return unavailableResult(
      detected.platform,
      detected.url.href
    );

  } catch (error) {
    const platformName =
      detected.platform === "shopee"
        ? "Shopee Video"
        : detected.platform.charAt(0).toUpperCase() +
          detected.platform.slice(1);

    return {
      ok: false,
      platform: platformName,
      url: detected.url.href,
      status: "unavailable",
      error: error.message || "Gagal mengambil data video."
    };
  }
}

/* =====================================================
   NETLIFY HANDLER
===================================================== */

exports.handler = async event => {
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
