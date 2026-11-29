const axios = require("axios");
const cheerio = require("cheerio");

function extractHtmlFromScript(str) {
  if (typeof str !== "string") return "";

  let matched = "";
  const idxDouble = str.indexOf('innerHTML = "');

  if (idxDouble !== -1) {
    const start = idxDouble + 'innerHTML = "'.length;
    const lastQuote = str.lastIndexOf('";');
    const end = lastQuote !== -1 ? lastQuote : str.lastIndexOf('"');

    if (end > start) {
      const rawString = str.slice(start, end);

      try {
        matched = (0, eval)('"' + rawString + '"');
      } catch (_) {
        matched = rawString
          .replace(/\\"/g, '"')
          .replace(/\\\\/g, "\\");
      }
    }
  }

  if (!matched) {
    const idxSingle = str.indexOf("innerHTML = '");

    if (idxSingle !== -1) {
      const start = idxSingle + "innerHTML = '".length;
      const lastQuote = str.lastIndexOf("';");
      const end = lastQuote !== -1 ? lastQuote : str.lastIndexOf("'");

      if (end > start) {
        const rawString = str.slice(start, end);

        try {
          matched = (0, eval)("'" + rawString + "'");
        } catch (_) {
          matched = rawString
            .replace(/\\'/g, "'")
            .replace(/\\\\/g, "\\");
        }
      }
    }
  }

  return matched;
}

function cleanUrlString(input) {
  if (typeof input !== "string" || !input.trim()) {
    return null;
  }

  let raw = input.trim().replace(/^["'\\]+|["'\\]+$/g, "");

  if (raw.startsWith("//")) {
    raw = "https:" + raw;
  }

  return /^https?:\/\//i.test(raw) ? raw : null;
}

function extractDirectMediaUrl(input) {
  const cleaned = cleanUrlString(input);

  if (!cleaned) return null;

  try {
    const parsed = new URL(cleaned);
    const token = parsed.searchParams.get("token");

    if (token) {
      const parts = token.split(".");

      if (parts.length === 3 && parts[1]) {
        let payloadPart = parts[1]
          .replace(/-/g, "+")
          .replace(/_/g, "/");

        payloadPart += "=".repeat(
          (4 - (payloadPart.length % 4)) % 4
        );

        const payload = JSON.parse(
          Buffer.from(payloadPart, "base64").toString("utf8")
        );

        if (
          payload &&
          typeof payload.url === "string" &&
          /^https?:\/\//i.test(payload.url)
        ) {
          return payload.url;
        }
      }
    }
  } catch (_) {
    // Jika token tidak bisa diekstrak, gunakan URL asli.
  }

  return cleaned;
}

async function scrape(url) {
  try {
    const cleanUrl = String(url).trim().split("?")[0];

    const headers = {
      "User-Agent":
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36",
      "Content-Type":
        "application/x-www-form-urlencoded; charset=UTF-8",
      "X-Requested-With": "XMLHttpRequest",
      Origin: "https://snapsave.app",
      Referer: "https://snapsave.app/",
    };

    const res = await axios.post(
      "https://snapsave.app/action.php",
      `url=${encodeURIComponent(cleanUrl)}`,
      {
        headers,
        timeout: 15000,
      }
    );

    let htmlContent = "";
    const rawData = res.data;

    if (
      typeof rawData === "string" &&
      rawData.trim().startsWith("<")
    ) {
      htmlContent = rawData;
    } else if (typeof rawData === "string") {
      try {
        const codeToRun = rawData.replace(
          /\beval\s*\(\s*function/g,
          "(function"
        );

        const unpackedScript = (0, eval)(codeToRun);

        htmlContent =
          extractHtmlFromScript(unpackedScript) ||
          extractHtmlFromScript(rawData);
      } catch (_) {
        htmlContent = extractHtmlFromScript(rawData);
      }
    }

    if (!htmlContent || typeof htmlContent !== "string") {
      throw new Error("Empty response from SnapSave.");
    }

    const $ = cheerio.load(htmlContent);
    const downloads = [];
    const seen = new Set();

    function addDownload(rawUrl, quality, type, thumbnail) {
      const mediaUrl = extractDirectMediaUrl(rawUrl);

      if (
        !mediaUrl ||
        mediaUrl.includes("snapsave.app") ||
        mediaUrl.includes("play.google.com") ||
        seen.has(mediaUrl)
      ) {
        return;
      }

      seen.add(mediaUrl);

      downloads.push({
        quality,
        type,
        url: mediaUrl,
        thumbnail: thumbnail || undefined,
      });
    }

    $(".download-items, .download-box, table tbody tr").each(
      (_, item) => {
        const thumb =
          cleanUrlString(
            $(item)
              .find(
                ".download-items__thumb img, .thumbnail img, img"
              )
              .first()
              .attr("src")
          ) || "";

        $(item)
          .find(
            "a.abutton, .download-items__btn a, a[href*='rapidcdn'], a[href*='snapcdn'], a.btn-download, a[href^='http']"
          )
          .each((_, a) => {
            const rawHref = $(a).attr("href");
            const mediaUrl = extractDirectMediaUrl(rawHref);

            if (!mediaUrl) return;

            const btnText = $(a).text().trim().toLowerCase();

            const isPhoto =
              btnText.includes("photo") ||
              btnText.includes("image") ||
              /\/image(?:[/?]|$)/i.test(mediaUrl);

            addDownload(
              rawHref,
              isPhoto ? "photo" : "720p",
              isPhoto ? "image" : "video",
              thumb
            );
          });

        $(item)
          .find("select option")
          .each((_, opt) => {
            const rawValue = $(opt).attr("value");
            const mediaUrl = extractDirectMediaUrl(rawValue);

            if (!mediaUrl) return;

            const quality = $(opt).text().trim() || "HD";
            const lowerQuality = quality.toLowerCase();

            const isPhoto =
              lowerQuality.includes("photo") ||
              lowerQuality.includes("image");

            addDownload(
              rawValue,
              isPhoto ? "photo" : quality,
              isPhoto ? "image" : "video",
              thumb
            );
          });
      }
    );

    if (downloads.length === 0) {
      $("a[href^='http'], a[href*='rapidcdn'], a[href*='snapcdn']")
        .each((_, a) => {
          const rawHref = $(a).attr("href");
          const mediaUrl = extractDirectMediaUrl(rawHref);

          if (!mediaUrl) return;

          const isPhoto = /\/image(?:[/?]|$)/i.test(mediaUrl);

          addDownload(
            rawHref,
            isPhoto ? "photo" : "HD",
            isPhoto ? "image" : "video",
            ""
          );
        });
    }

    if (downloads.length === 0) {
      throw new Error(
        "No download links found from SnapSave."
      );
    }

    const title =
      $(".download-items__title, .card-title, .caption, h3")
        .first()
        .text()
        .trim() || "Instagram Media";

    const thumbnail =
      downloads[0].thumbnail ||
      cleanUrlString($("img").first().attr("src")) ||
      "";

    return {
      status: true,
      result: {
        title,
        thumbnail,
        type: downloads.some(
          (item) => item.type === "image"
        )
          ? "image"
          : "video",
        downloads,
      },
    };
  } catch (err) {
    return {
      status: false,
      message:
        err instanceof Error
          ? err.message
          : "Failed to scrape Instagram via SnapSave.",
    };
  }
}

module.exports = { scrape };
