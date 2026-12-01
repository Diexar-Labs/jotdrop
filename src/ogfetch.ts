import { App, normalizePath, requestUrl } from "obsidian";

/**
 * OG meta fetcher for the plugin. Mirror of the Android OgFetcher so that
 * URLs entered in quick-capture get the same thumbnail as when they arrive
 * via the share flow on the phone.
 *
 * Uses Obsidian's `requestUrl` (no CORS in Electron) and writes downloaded
 * images to the caller-supplied attachments folder (the effective assets
 * folder) as `<hash>.<ext>` — the exact same convention and SHA-1 naming as
 * Android, so Syncthing deduplicates automatically and the plugin's display
 * flow finds the file.
 */

// Desktop Chrome — Cloudflare/WAF stacks score mobile UAs higher as bots
// than desktop, so desktop first is deliberate.
const CHROME_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.6478.127 Safari/537.36";

// Order matters: Telegraaf 403s everyone except Twitterbot.
const FALLBACK_UAS = [
  "Twitterbot/1.0",
  "facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)",
  "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
];

const URL_REGEX = /https?:\/\/\S+/i;

// Mirror of the Android OgFetcher caps: OG tags live in <head>, so half a
// megabyte of HTML is plenty, and a thumbnail larger than 4MB is either an
// original photo or a deliberately huge response (memory/disk DoS).
const MAX_HTML_BYTES = 512 * 1024;
const MAX_IMAGE_BYTES = 4 * 1024 * 1024;

/**
 * SSRF guard: OG fetching must never be usable to probe the user's own
 * machine, LAN or cloud-metadata endpoints. Clipped/shared URLs are untrusted
 * (they can even arrive tokenless via the obsidian:// handler), so any
 * non-public target is refused. Hostname-literal check — a public DNS name
 * that *resolves* to a private IP is not caught here (requestUrl offers no
 * per-hop hook).
 */
function isForbiddenTarget(url: string): boolean {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return true;
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return true;
  // The URL parser already writes 2130706433, 0x7f.1 and 127.0.0.1. as 127.0.0.1; a name keeps its final dot.
  const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.+$/, "");
  // A name without a dot (router, intranet) is a name on this network, never a public site.
  if (!host.includes(".") && !host.includes(":")) return true;
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local")) return true;
  // IPv6: only global unicast (2000::/3) is public. That also refuses loopback, link-local, unique-local and the
  // forms that carry an IPv4 address (::ffff:7f00:1, 64:ff9b::/96).
  if (host.includes(":")) {
    const first = host.startsWith(":") ? 0 : parseInt(host.split(":")[0], 16);
    return !(first >= 0x2000 && first <= 0x3fff);
  }
  const v4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    return (
      a === 127 || a === 10 || a === 0 ||
      (a === 100 && b >= 64 && b <= 127) || // carrier-grade NAT (100.64.0.0/10)
      (a === 192 && b === 168) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 169 && b === 254) ||
      a >= 224 // multicast/reserved
    );
  }
  return false;
}

export interface OgPreview {
  sourceUrl: string;
  title: string | null;
  description: string | null;
  imageBasename: string | null;
}

export function detectUrl(text: string): string | null {
  const match = text.match(URL_REGEX);
  if (!match) return null;
  return match[0].replace(/[.,)\]}"'!?;:]+$/, "");
}

/**
 * All unique `http(s)://` URLs in order of occurrence, after stripping embed
 * syntax so local image paths do not match. Used by the capture flow for OG
 * fallback: try first URL → if no image, try next, etc.
 */
export function detectAllUrls(text: string): string[] {
  const cleaned = text
    .replace(/!\[\[[^\]]+\]\]/g, "")
    .replace(/!\[[^\]]*\]\([^)]+\)/g, "");
  const matches = cleaned.match(/https?:\/\/[^\s)<>"']+/g) || [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of matches) {
    const clean = raw.replace(/[.,)\]}"'!?;:]+$/, "");
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
  }
  return out;
}

export async function fetchOg(
  app: App,
  attachmentsFolder: string,
  url: string,
  downloadImages = true,
): Promise<OgPreview | null> {
  try {
    if (isForbiddenTarget(url)) return null;
    let oembed: OgPreview | null = null;
    let fetchUrl = rewriteForScraping(url);
    const tikTok = tikTokLink(url);
    if (tikTok) {
      // vm./vt. shortlinks do not accept the oEmbed endpoint — it hangs for
      // 10+ seconds before giving up. Resolve to the canonical URL first via
      // the redirect target's `<link rel="canonical">` or `og:url`.
      const canonical = tikTok === "short"
        ? await resolveCanonicalUrl(url)
        : url;
      // oEmbed gives no title or thumbnail for videos any more; the page itself does.
      const video = await fetchTikTokVideo(app, attachmentsFolder, canonical, url, downloadImages);
      if (video) return video;
      oembed = await fetchTikTokOEmbed(app, attachmentsFolder, canonical, downloadImages);
      if (oembed?.imageBasename) return oembed;
      fetchUrl = canonical;
    }

    let html: string | null = null;
    let rawImageCandidates: string[] = [];
    const errors: string[] = [];

    for (const ua of [CHROME_UA, ...FALLBACK_UAS]) {
      const attempt = await downloadHtml(fetchUrl, ua);
      if ("error" in attempt) {
        errors.push(`${ua.split(/[\s/]/)[0]}=${attempt.error}`);
        continue;
      }
      if (!html) html = attempt.html;
      const candidates = findOgImageCandidates(attempt.html, fetchUrl);
      if (candidates.length > 0) {
        html = attempt.html;
        rawImageCandidates = candidates;
        break;
      }
    }

    if (!html) {
      console.warn(`JotDrop: could not fetch HTML for ${url} (${errors.join("; ")})`);
      return oembed;
    }

    // TikTok's generic page title ("TikTok - Make Your Day") is never the title.
    const title =
      [extractMeta(html, "og:title"), extractMeta(html, "twitter:title"), extractTitleTag(html)]
        .find((t) => t && !isGenericTikTokTitle(t)) ||
      oembed?.title || null;
    const description =
      extractMeta(html, "og:description") ||
      extractMeta(html, "twitter:description") ||
      extractMeta(html, "description") ||
      oembed?.description || null;
    let imageBasename: string | null = null;
    if (downloadImages) {
      for (const candidate of rawImageCandidates) {
        const absolute = absolutize(candidate, fetchUrl);
        const basename = await downloadImage(app, attachmentsFolder, absolute);
        if (basename) {
          imageBasename = basename;
          break;
        }
      }
    }

    return { sourceUrl: url, title, description, imageBasename };
  } catch (e) {
    console.error("JotDrop: OG-fetch failed:", e);
    return null;
  }
}

/** TikTok by the link's own host, not by text anywhere in it: `…?vm.tiktok.com` on another address is not TikTok. */
function tikTokLink(url: string): "short" | "page" | null {
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase().replace(/\.+$/, "");
  } catch {
    return null;
  }
  if (host === "vm.tiktok.com" || host === "vt.tiktok.com") return "short";
  return host === "tiktok.com" || host.endsWith(".tiktok.com") ? "page" : null;
}

/**
 * Follows vm./vt.tiktok.com shortlinks to the canonical `/@user/video/<id>` URL.
 * Obsidian's `requestUrl` follows 3xx automatically — we then extract the
 * canonical link or og:url meta from the final HTML.
 */
async function resolveCanonicalUrl(shortUrl: string): Promise<string> {
  if (isForbiddenTarget(shortUrl)) return shortUrl;
  try {
    const res = await requestUrl({
      url: shortUrl,
      method: "GET",
      headers: { "User-Agent": CHROME_UA },
      throw: false,
    });
    if (res.status < 200 || res.status >= 300) return shortUrl;
    const html = res.text;
    const linkPattern1 = /<link[^>]+?rel\s*=\s*["']canonical["'][^>]*?href\s*=\s*["']([^"']+)["']/i;
    const linkPattern2 = /<link[^>]+?href\s*=\s*["']([^"']+)["'][^>]*?rel\s*=\s*["']canonical["']/i;
    const canon = html.match(linkPattern1) || html.match(linkPattern2);
    if (canon) {
      const decoded = decodeHtmlEntities(canon[1]).trim();
      if (decoded) return decoded;
    }
    const ogUrl = extractMeta(html, "og:url");
    if (ogUrl) return ogUrl;
    return shortUrl;
  } catch {
    return shortUrl;
  }
}

async function fetchTikTokOEmbed(
  app: App,
  attachmentsFolder: string,
  url: string,
  downloadImages: boolean,
): Promise<OgPreview | null> {
  try {
    const oembedUrl = "https://www.tiktok.com/oembed?url=" + encodeURIComponent(url);
    const res = await requestUrl({
      url: oembedUrl,
      method: "GET",
      headers: { "User-Agent": CHROME_UA },
      throw: false,
    });
    if (res.status < 200 || res.status >= 300) return null;
    const json = JSON.parse(res.text) as Record<string, unknown>;
    const title = typeof json.title === "string" ? json.title : null;
    const author = typeof json.author_name === "string" ? json.author_name : null;
    const thumbnailUrl = typeof json.thumbnail_url === "string" ? json.thumbnail_url : null;
    const imageBasename = (downloadImages && thumbnailUrl)
      ? await downloadImage(app, attachmentsFolder, thumbnailUrl)
      : null;
    const description = author ? `via @${author}` : null;
    return { sourceUrl: url, title, description, imageBasename };
  } catch {
    return null;
  }
}

type DownloadResult = { html: string } | { error: string };

export interface TikTokVideo {
  caption: string | null;
  authorId: string | null;
  nickname: string | null;
  covers: string[];
}

/** TikTok's page title on every page, whatever the video. */
export function isGenericTikTokTitle(title: string | null | undefined): boolean {
  return (title ?? "").trim().toLowerCase() === "tiktok - make your day";
}

/** The id in a `/@user/video/<id>` or `/photo/<id>` URL; short links have none. */
function tikTokVideoId(url: string): string | null {
  return url.match(/\/(?:video|photo)\/(\d+)/)?.[1] ?? null;
}

/**
 * TikTok gives no title, author or thumbnail through oEmbed for videos any more and its page has
 * no og: tags, only the generic title above. The video's own data sits in the page's rehydration
 * JSON. Null when the page holds no video (music page, deleted video, captcha) or another video
 * than expected: better no preview than another video's. Mirror of Android's `TikTokPage.parse`.
 */
export function parseTikTokVideo(html: string, expectedId: string | null = null): TikTokVideo | null {
  const script = html.match(/<script id="__UNIVERSAL_DATA_FOR_REHYDRATION__"[^>]*>([\s\S]*?)<\/script>/);
  if (!script) return null;
  try {
    // The JSON comes from TikTok, so every step is checked: a missing or odd field reads as undefined.
    const field = (v: unknown, key: string): unknown =>
      typeof v === "object" && v !== null ? (v as Record<string, unknown>)[key] : undefined;
    const path = (v: unknown, ...keys: string[]): unknown => keys.reduce(field, v);
    const item = path(JSON.parse(script[1]) as unknown, "__DEFAULT_SCOPE__", "webapp.video-detail", "itemInfo", "itemStruct");
    const id = field(item, "id");
    if (typeof id !== "string" || (expectedId && id !== expectedId)) return null;
    const text = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v : null);
    const video = field(item, "video"), author = field(item, "author");
    const covers = [field(video, "cover"), field(video, "originCover"), field(video, "dynamicCover")]
      .map(text)
      .filter((c, i, all): c is string => !!c && all.indexOf(c) === i);
    return {
      caption: text(field(item, "desc")),
      authorId: text(field(author, "uniqueId")),
      nickname: text(field(author, "nickname")),
      covers,
    };
  } catch {
    return null;
  }
}

/** Title, author and thumbnail of a TikTok video from the page itself. Null: let oEmbed try (music pages). */
async function fetchTikTokVideo(
  app: App,
  attachmentsFolder: string,
  pageUrl: string,
  sourceUrl: string,
  downloadImages: boolean,
): Promise<OgPreview | null> {
  // The data is JSON.parsed whole, so the page is not cut at the usual cap.
  const page = await downloadHtml(pageUrl, CHROME_UA, MAX_HTML_BYTES * 4);
  if ("error" in page) return null;
  const video = parseTikTokVideo(page.html, tikTokVideoId(pageUrl));
  if (!video) return null;
  // A caption of only hashtags leaves nothing: then the maker's name, as Android does.
  const caption = (video.caption ?? "")
    .replace(/https?:\/\/\S+/g, "")
    .replace(/(^|[^\\\p{L}\p{N}_/])#[\p{L}_/][\p{L}\p{N}_/-]*/gu, "$1")
    .replace(/\s+/g, " ")
    .replace(/^[\s,;·|–—-]+|[\s,;·|–—-]+$/g, "");
  const maker = video.nickname ?? video.authorId;
  const title = caption || (maker ? `TikTok · ${maker}` : null);
  if (!title) return null;
  let imageBasename: string | null = null;
  if (downloadImages) {
    for (const cover of video.covers) {
      imageBasename = await downloadImage(app, attachmentsFolder, cover);
      if (imageBasename) break;
    }
  }
  return { sourceUrl, title, description: video.authorId ? `via @${video.authorId}` : null, imageBasename };
}

/**
 * Chrome-fingerprint headers — Cloudflare/WAF stacks reject bare requests
 * (UA + Accept only) and return 403 before bytes are even served.
 * With the full `sec-ch-ua-*` + `sec-fetch-*` set we pass the default bot rules.
 * Used for both HTML scrapes and image downloads.
 *
 * Accept-Encoding is deliberately NOT set: Electron's requestUrl handles
 * decompression automatically, and setting it manually produces raw gzipped
 * bytes on some builds.
 */
function browserHeaders(
  userAgent: string,
  opts: { accept: string; secFetchDest: "document" | "image" },
): Record<string, string> {
  const isChrome = userAgent.includes("Chrome/") && !userAgent.includes("Googlebot");
  const headers: Record<string, string> = {
    "User-Agent": userAgent,
    Accept: opts.accept,
    "Accept-Language": "nl-NL,nl;q=0.9,en-US;q=0.8,en;q=0.7",
    Referer: "https://www.google.com/",
  };
  if (opts.secFetchDest === "document") {
    headers["Upgrade-Insecure-Requests"] = "1";
  }
  if (isChrome) {
    headers["sec-ch-ua"] = '"Not/A)Brand";v="8", "Chromium";v="126", "Google Chrome";v="126"';
    headers["sec-ch-ua-mobile"] = "?0";
    headers["sec-ch-ua-platform"] = '"Windows"';
    headers["sec-fetch-dest"] = opts.secFetchDest;
    headers["sec-fetch-mode"] = opts.secFetchDest === "document" ? "navigate" : "no-cors";
    headers["sec-fetch-site"] = "cross-site";
    if (opts.secFetchDest === "document") headers["sec-fetch-user"] = "?1";
  }
  return headers;
}

async function downloadHtml(url: string, userAgent: string, maxChars = MAX_HTML_BYTES): Promise<DownloadResult> {
  const headers = browserHeaders(userAgent, {
    accept: "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
    secFetchDest: "document",
  });
  if (isForbiddenTarget(url)) return { error: "forbidden target" };
  try {
    const res = await requestUrl({ url, method: "GET", headers, throw: false });
    if (res.status < 200 || res.status >= 300) {
      return { error: `HTTP ${res.status}` };
    }
    // OG/meta tags live in <head>; truncating keeps a hostile multi-MB page
    // from being regex-scanned whole (same cap as the Android fetcher).
    return { html: res.text.slice(0, maxChars) };
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}

/**
 * Magic-byte sniff for responses without a Content-Type header. Only the
 * formats our extension map supports; anything unrecognized is refused.
 */
function sniffImageContentType(buf: ArrayBuffer): string | null {
  const b = new Uint8Array(buf.slice(0, 16));
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "image/png";
  if (b.length >= 6 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38) return "image/gif";
  if (
    b.length >= 12 &&
    b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 &&
    b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50
  ) return "image/webp";
  if (b.length >= 2 && b[0] === 0x42 && b[1] === 0x4d) return "image/bmp";
  if (b.length >= 12 && b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70) return "image/avif";
  return null;
}

async function downloadImage(
  app: App,
  attachmentsFolder: string,
  imageUrl: string,
): Promise<string | null> {
  try {
    const folder = normalizePath(attachmentsFolder);
    try {
      await app.vault.adapter.mkdir(folder);
    } catch {
      // Already exists — adapter.mkdir throws on some builds, ignoring is safe.
    }

    const base = await hashName(imageUrl);
    const urlExt = guessExtensionFromUrl(imageUrl);

    // Fast dedup: if already saved with the URL-guessed extension, skip the download.
    if (urlExt) {
      const quickPath = normalizePath(`${folder}/${base}.${urlExt}`);
      if (await app.vault.adapter.exists(quickPath)) {
        return `${base}.${urlExt}`;
      }
    }

    if (isForbiddenTarget(imageUrl)) {
      console.warn(`JotDrop: refusing non-public image target ${imageUrl}`);
      return null;
    }
    const headers = browserHeaders(CHROME_UA, {
      accept: "image/avif,image/webp,image/apng,image/*,*/*;q=0.8",
      secFetchDest: "image",
    });
    const res = await requestUrl({ url: imageUrl, method: "GET", headers, throw: false });
    if (res.status < 200 || res.status >= 300) {
      console.warn(`JotDrop: image download failed for ${imageUrl} (HTTP ${res.status})`);
      return null;
    }
    if (res.arrayBuffer.byteLength > MAX_IMAGE_BYTES) {
      console.warn(`JotDrop: image too large (${res.arrayBuffer.byteLength} bytes) for ${imageUrl}`);
      return null;
    }

    // Reject non-image responses — some servers return an HTML error page or a
    // redirect to a login screen for image URLs, resulting in a Markdown file
    // that Obsidian incorrectly treats as a PNG/JPEG. Without a Content-Type
    // header we fall back to magic-byte sniffing instead of trusting the URL.
    const rawCt = res.headers?.["content-type"] ?? "";
    let contentType = rawCt.split(";")[0].trim().toLowerCase();
    if (!contentType) contentType = sniffImageContentType(res.arrayBuffer) ?? "";
    if (!contentType.startsWith("image/")) {
      console.warn(`JotDrop: skipping non-image response (${contentType || "unknown"}) for ${imageUrl}`);
      return null;
    }

    // Prefer the content-type extension over the URL hint (more accurate).
    const ext = extensionFromContentType(contentType) || urlExt || "jpg";
    const filename = `${base}.${ext}`;
    const path = normalizePath(`${folder}/${filename}`);

    if (await app.vault.adapter.exists(path)) {
      return filename;
    }

    await app.vault.adapter.writeBinary(path, res.arrayBuffer);
    return filename;
  } catch (e) {
    console.error("JotDrop: image download failed:", e);
    return null;
  }
}

function extensionFromContentType(contentType: string): string | null {
  const map: Record<string, string> = {
    "image/jpeg": "jpg",
    "image/jpg": "jpg",
    "image/png": "png",
    "image/webp": "webp",
    "image/gif": "gif",
    "image/avif": "avif",
    "image/bmp": "bmp",
  };
  return map[contentType] ?? null;
}

function rewriteForScraping(url: string): string {
  try {
    const u = new URL(url);
    const host = u.host.toLowerCase();
    const shouldMirror =
      host === "twitter.com" ||
      host === "www.twitter.com" ||
      host === "x.com" ||
      host === "www.x.com" ||
      host === "mobile.twitter.com" ||
      host === "mobile.x.com";
    if (shouldMirror) {
      u.host = "fxtwitter.com";
      return u.toString();
    }
    return url;
  } catch {
    return url;
  }
}

/**
 * Collects all image candidates in priority order. Sites sometimes set an
 * `og:image` that 404s (see holagestoria.es) — we must then be able to fall
 * back to twitter:image, JSON-LD or the apple-touch-icon. Duplicates are
 * filtered out so we do not fetch the same 404 twice.
 */
function findOgImageCandidates(html: string, pageUrl: string): string[] {
  const sources = [
    extractMeta(html, "og:image"),
    extractMeta(html, "og:image:url"),
    extractMeta(html, "og:image:secure_url"),
    extractMeta(html, "twitter:image"),
    extractMeta(html, "twitter:image:src"),
    extractLinkImageSrc(html),
    extractJsonLdImage(html),
    extractAppleTouchIcon(html),
    extractFirstBodyImage(html, pageUrl),
  ];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const src of sources) {
    if (!src || seen.has(src)) continue;
    seen.add(src);
    out.push(src);
  }
  return out;
}

/**
 * Schema.org JSON-LD blocks can contain an `image` field — string, object
 * with `url`, or an array of either. We walk the tree recursively
 * until the first string URL.
 */
function extractJsonLdImage(html: string): string | null {
  const scriptRe = /<script[^>]+type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let match: RegExpExecArray | null;
  while ((match = scriptRe.exec(html)) !== null) {
    try {
      const json: unknown = JSON.parse(match[1].trim());
      const found = walkForJsonLdImage(json);
      if (found) return found;
    } catch {
      // Invalid JSON-LD — skip.
    }
  }
  return null;
}

function walkForJsonLdImage(node: unknown): string | null {
  if (Array.isArray(node)) {
    for (const item of node) {
      const found = walkForJsonLdImage(item);
      if (found) return found;
    }
    return null;
  }
  if (node && typeof node === "object") {
    const obj = node as Record<string, unknown>;
    const image = obj.image;
    if (typeof image === "string") return image;
    if (Array.isArray(image)) {
      for (const item of image) {
        if (typeof item === "string") return item;
        if (item && typeof item === "object") {
          const url = (item as Record<string, unknown>).url;
          if (typeof url === "string") return url;
        }
      }
    } else if (image && typeof image === "object") {
      const url = (image as Record<string, unknown>).url;
      if (typeof url === "string") return url;
    }
    for (const key of Object.keys(obj)) {
      if (key === "image") continue;
      const found = walkForJsonLdImage(obj[key]);
      if (found) return found;
    }
  }
  return null;
}

/**
 * Last resort — some sites (see holagestoria.es) have all meta images broken
 * or missing. We then take the first non-trivial `<img>` from the body, which
 * is usually the logo or hero image. Filters against noise: data URIs (inline
 * base64), SVGs (no JPG/PNG so our extension guesser does not work), tracking
 * pixels and spinners.
 *
 * We search in `<body>` first to prevent a favicon from `<head>` being returned.
 */
function extractFirstBodyImage(html: string, pageUrl: string): string | null {
  const bodyMatch = html.match(/<body\b[\s\S]*$/i);
  const body = bodyMatch ? bodyMatch[0] : html;
  const imgRe = /<img\b[^>]*?(?:data-src|data-lazy-src|src)\s*=\s*["']([^"']+)["']/gi;
  let m: RegExpExecArray | null;
  while ((m = imgRe.exec(body)) !== null) {
    const src = decodeHtmlEntities(m[1]).trim();
    if (!src) continue;
    if (src.startsWith("data:")) continue;
    if (/\.svg(\?|#|$)/i.test(src)) continue;
    if (/\b(spinner|loader|placeholder|pixel|tracking|spacer|blank|transparent)\b/i.test(src)) continue;
    if (/\b1x1\b|\b1px\b/i.test(src)) continue;
    if (!isSameSite(src, pageUrl)) continue;
    return src;
  }
  return null;
}

/**
 * Filters out third-party img tags (Google login buttons, Facebook pixels, etc.)
 * from the body scrape. Relative URLs are by definition same-site. For absolute
 * URLs we compare hostnames with the `www.` prefix stripped, and accept
 * subdomains (a CDN at `cdn.holagestoria.es` still belongs to that site).
 */
function isSameSite(imageSrc: string, pageUrl: string): boolean {
  if (!/^https?:\/\//i.test(imageSrc)) return true;
  try {
    const strip = (h: string) => h.toLowerCase().replace(/^www\./, "");
    const imgHost = strip(new URL(imageSrc).host);
    const pageHost = strip(new URL(pageUrl).host);
    if (imgHost === pageHost) return true;
    if (imgHost.endsWith("." + pageHost)) return true;
    if (pageHost.endsWith("." + imgHost)) return true;
    return false;
  } catch {
    return false;
  }
}

/**
 * Last resort for sites without OG/Twitter meta: the apple-touch-icon.
 * WordPress generates it at 180x180 by default, so it still looks acceptable
 * as a card thumbnail. Better than an empty card.
 */
function extractAppleTouchIcon(html: string): string | null {
  const p1 = /<link[^>]+?rel\s*=\s*["']apple-touch-icon(?:-precomposed)?["'][^>]*?href\s*=\s*["']([^"']+)["']/i;
  const p2 = /<link[^>]+?href\s*=\s*["']([^"']+)["'][^>]*?rel\s*=\s*["']apple-touch-icon(?:-precomposed)?["']/i;
  const m = html.match(p1) || html.match(p2);
  if (!m) return null;
  return decodeHtmlEntities(m[1]).trim() || null;
}

function extractMeta(html: string, propertyName: string): string | null {
  const esc = propertyName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const p1 = new RegExp(
    `<meta[^>]+?(?:property|name)\\s*=\\s*["']${esc}["'][^>]*?content\\s*=\\s*["']([^"']*)["']`,
    "i",
  );
  const p2 = new RegExp(
    `<meta[^>]+?content\\s*=\\s*["']([^"']*)["'][^>]*?(?:property|name)\\s*=\\s*["']${esc}["']`,
    "i",
  );
  const m = html.match(p1) || html.match(p2);
  if (!m) return null;
  const decoded = decodeHtmlEntities(m[1]).trim();
  return decoded || null;
}

function extractTitleTag(html: string): string | null {
  const m = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  if (!m) return null;
  return decodeHtmlEntities(m[1]).trim() || null;
}

function extractLinkImageSrc(html: string): string | null {
  const p1 = /<link[^>]+?rel\s*=\s*["']image_src["'][^>]*?href\s*=\s*["']([^"']+)["']/i;
  const p2 = /<link[^>]+?href\s*=\s*["']([^"']+)["'][^>]*?rel\s*=\s*["']image_src["']/i;
  const m = html.match(p1) || html.match(p2);
  if (!m) return null;
  return decodeHtmlEntities(m[1]).trim() || null;
}

const NAMED_ENTITIES: Record<string, string> = { amp: "&", quot: '"', apos: "'", lt: "<", gt: ">", nbsp: " " };

// Every code in one pass, also hex ones such as Instagram's &#x2019; and emoji: left as is, the tag filter cut them to "&;".
function decodeHtmlEntities(s: string): string {
  return s.replace(/&(?:#(\d+)|#[xX]([0-9a-fA-F]+)|([a-zA-Z]+));/g, (entity, decimal?: string, hex?: string, name?: string) => {
    if (name) return NAMED_ENTITIES[name.toLowerCase()] ?? entity;
    const point = decimal ? parseInt(decimal, 10) : parseInt(hex ?? "", 16);
    return point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : entity;
  });
}

function absolutize(maybeRelative: string, base: string): string {
  try {
    return new URL(maybeRelative, base).toString();
  } catch {
    return maybeRelative;
  }
}

async function hashName(input: string): Promise<string> {
  const enc = new TextEncoder().encode(input);
  const buf = await crypto.subtle.digest("SHA-1", enc);
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("")
    .slice(0, 12);
}

function guessExtensionFromUrl(url: string): string | null {
  const m = url.match(/\.(jpe?g|png|webp|gif|avif)(?:\?|#|$)/i);
  if (!m) return null;
  const ext = m[1].toLowerCase();
  return ext === "jpeg" ? "jpg" : ext;
}

/**
 * Builds a markdown note from an OG preview. Mirror of Android's `buildLinkNote`.
 * If `userContent` is exactly equal to the URL (user pasted only a URL),
 * we replace it with a full link note. Otherwise we only prepend the image
 * embed (if found) so the user's text is preserved.
 */
export function buildLinkNote(url: string, preview: OgPreview, userContent: string): string {
  const trimmedUser = userContent.trim();
  const title = (preview.title || "").trim() || url;
  const isJustUrl = trimmedUser === url;

  if (isJustUrl) {
    let s = `# ${title}\n\n`;
    if (preview.imageBasename) s += `![[${preview.imageBasename}]]\n\n`;
    s += safeMarkdownLink(title, url);
    if (preview.description) s += `\n\n${preview.description}`;
    return s;
  }
  if (preview.imageBasename) {
    return `![[${preview.imageBasename}]]\n\n${userContent}`;
  }
  return userContent;
}

/**
 * Markdown link whose text/target come from untrusted input (OG title, clip
 * payload, obsidian://-URI params). Brackets in the text or parens in the URL
 * would otherwise let a hostile page title break out of the link construct.
 */
export function safeMarkdownLink(title: string, url: string): string {
  const safeTitle = title.replace(/[[\]]/g, "").replace(/\s+/g, " ").trim();
  const safeUrl = url.replace(/\(/g, "%28").replace(/\)/g, "%29").replace(/ /g, "%20");
  return `[${safeTitle || safeUrl}](${safeUrl})`;
}
