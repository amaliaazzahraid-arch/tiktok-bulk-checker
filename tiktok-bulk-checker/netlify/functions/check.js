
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

    // MODE CEK BANYAK LINK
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
          error: "Maksimal 30 link dalam sekali pemeriksaan."
        });
      }

      if (urls.some(url => url.length > 4096)) {
        return jsonResponse(400, {
          ok: false,
          error: "Ada link yang terlalu panjang."
        });
      }

      const results = await Promise.all(
        urls.map(url => checkVideo(url))
      );

      const successful = results.filter(item => item.ok);

      const totalViews = successful.reduce(
        (sum, item) => sum + (item.views || 0), 0
      );

      const totalLikes = successful.reduce(
        (sum, item) => sum + (item.likes || 0), 0
      );

      const totalComments = successful.reduce(
        (sum, item) => sum + (item.comments || 0), 0
      );

      return jsonResponse(200, {
        ok: true,
        mode: "bulk",
        total: results.length,
        success: successful.length,
        failed: results.length - successful.length,
        totalViews,
        totalLikes,
        totalComments,
        results
      });
    }

    // MODE SATU LINK (TETAP KOMPATIBEL)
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
