import 'dotenv/config';
import express, { Request, Response } from 'express';
import http from 'http';
import https from 'https';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const IS_PROD =
  process.env.NODE_ENV === 'production' || process.argv.includes('--prod');

function resolvePort(): number {
  const portFlagIdx = process.argv.findIndex(
    (a) => a === '--port' || a.startsWith('--port=')
  );
  if (portFlagIdx >= 0) {
    const arg = process.argv[portFlagIdx];
    const raw = arg.includes('=') ? arg.split('=')[1] : process.argv[portFlagIdx + 1];
    const parsed = Number(raw);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  const envPort = Number(process.env.PORT);
  if (Number.isFinite(envPort) && envPort > 0) return envPort;
  return IS_PROD ? 8080 : 3000;
}

const PORT = resolvePort();

interface IcyCacheEntry {
  expiresAt: number;
  payload: RadioNowPlayingResponse;
}

interface RadioNowPlayingResponse {
  streamUrl: string;
  resolvedStreamUrl: string;
  stationName: string;
  streamTitle: string;
  artist: string;
  trackTitle: string;
  artworkUrl: string;
  stationFavicon: string;
  genre: string;
  bitrate: number | null;
  contentType: string;
  icySupported: boolean;
  updatedAt: string;
}

const icyCache = new Map<string, IcyCacheEntry>();
const artworkCache = new Map<string, { url: string; expiresAt: number }>();

function isValidHttpUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

async function resolvePlaylistUrl(rawUrl: string, depth = 0): Promise<string> {
  if (depth > 2 || !isValidHttpUrl(rawUrl)) return rawUrl;
  const lower = rawUrl.toLowerCase().split('?')[0];
  const looksLikePlaylist =
    lower.endsWith('.pls') || lower.endsWith('.m3u') || lower.endsWith('.m3u8');

  if (!looksLikePlaylist) return rawUrl;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4500);
    const res = await fetch(rawUrl, {
      signal: controller.signal,
      headers: { 'User-Agent': 'OmniGrid/3.0' },
    });
    clearTimeout(timer);
    if (!res.ok) return rawUrl;

    const text = await res.text();
    // Parse .pls (File1=https://...)
    const plsMatch = text.match(/^File\d+=(https?:\/\/\S+)/im);
    if (plsMatch?.[1]) {
      return plsMatch[1].trim();
    }

    // Parse .m3u / .m3u8 (first non-comment http(s) line)
    const lines = text
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith('#'));
    const m3uLine = lines.find((l) => isValidHttpUrl(l));
    if (m3uLine) {
      return resolvePlaylistUrl(m3uLine, depth + 1);
    }
  } catch {
    // Fallback to rawUrl
  }
  return rawUrl;
}

function splitArtistTrack(streamTitle: string): { artist: string; trackTitle: string } {
  const cleaned = streamTitle.replace(/\s+/g, ' ').trim();
  if (!cleaned) return { artist: '', trackTitle: '' };

  const separators = [' - ', ' – ', ' — ', ' | ', ' / '];
  for (const sep of separators) {
    const idx = cleaned.indexOf(sep);
    if (idx > 0 && idx < cleaned.length - sep.length) {
      return {
        artist: cleaned.slice(0, idx).trim(),
        trackTitle: cleaned.slice(idx + sep.length).trim(),
      };
    }
  }
  return { artist: '', trackTitle: cleaned };
}

async function lookupTrackArtwork(artist: string, trackTitle: string, fallback: string): Promise<string> {
  const query = [artist, trackTitle]
    .filter(Boolean)
    .join(' ')
    .replace(/\[.*?\]|\(.*?\)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!query || query.length < 3) return fallback;

  const cacheKey = query.toLowerCase();
  const cached = artworkCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.url || fallback;
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    const res = await fetch(
      `https://itunes.apple.com/search?term=${encodeURIComponent(query)}&entity=song&limit=3`,
      { signal: controller.signal }
    );
    clearTimeout(timer);

    if (res.ok) {
      const data = (await res.json()) as {
        results?: Array<{ artworkUrl100?: string; artistName?: string; trackName?: string }>;
      };
      const hit = data.results?.find((r) => Boolean(r.artworkUrl100));
      if (hit?.artworkUrl100) {
        const highRes = hit.artworkUrl100.replace(/\/\d+x\d+bb\./, '/600x600bb.');
        artworkCache.set(cacheKey, { url: highRes, expiresAt: Date.now() + 1000 * 60 * 60 });
        return highRes;
      }
    }
  } catch {
    // Ignore lookup failures and fall back to station icon
  }

  artworkCache.set(cacheKey, { url: '', expiresAt: Date.now() + 1000 * 60 * 5 });
  return fallback;
}

function probeIcyStream(
  targetUrl: string,
  redirectCount = 0
): Promise<{
  icyName: string;
  icyGenre: string;
  icyBitrate: number | null;
  contentType: string;
  streamTitle: string;
  icySupported: boolean;
}> {
  return new Promise((resolve) => {
    const fallbackResult: {
      icyName: string;
      icyGenre: string;
      icyBitrate: number | null;
      contentType: string;
      streamTitle: string;
      icySupported: boolean;
    } = {
      icyName: '',
      icyGenre: '',
      icyBitrate: null,
      contentType: 'audio/mpeg',
      streamTitle: '',
      icySupported: false,
    };

    if (redirectCount > 4 || !isValidHttpUrl(targetUrl)) {
      resolve(fallbackResult);
      return;
    }

    let settled = false;
    const finish = (res: typeof fallbackResult) => {
      if (!settled) {
        settled = true;
        resolve(res);
      }
    };

    const parsed = new URL(targetUrl);
    const client = parsed.protocol === 'https:' ? https : http;

    const req = client.request(
      parsed,
      {
        method: 'GET',
        headers: {
          'Icy-MetaData': '1',
          'User-Agent': 'OmniGrid/3.0',
          Accept: '*/*',
        },
      },
      (res) => {
        if (
          res.statusCode &&
          [301, 302, 303, 307, 308].includes(res.statusCode) &&
          res.headers.location
        ) {
          req.destroy();
          const nextUrl = new URL(res.headers.location, targetUrl).toString();
          probeIcyStream(nextUrl, redirectCount + 1).then(finish);
          return;
        }

        const headers = res.headers;
        const metaIntRaw = headers['icy-metaint'];
        const metaInt = metaIntRaw ? parseInt(String(metaIntRaw), 10) : 0;
        const icyName = String(headers['icy-name'] || '').trim();
        const icyGenre = String(headers['icy-genre'] || '').trim();
        const icyBrRaw = headers['icy-br'];
        const icyBitrate = icyBrRaw ? parseInt(String(icyBrRaw), 10) || null : null;
        const contentType = String(headers['content-type'] || 'audio/mpeg').split(';')[0].trim();

        if (!metaInt || Number.isNaN(metaInt) || metaInt <= 0 || metaInt > 262144) {
          req.destroy();
          finish({
            icyName,
            icyGenre,
            icyBitrate,
            contentType,
            streamTitle: '',
            icySupported: false,
          });
          return;
        }

        let chunks: Buffer[] = [];
        let totalBytes = 0;

        res.on('data', (chunk: Buffer) => {
          chunks.push(chunk);
          totalBytes += chunk.length;

          if (totalBytes >= metaInt + 1) {
            const combined = Buffer.concat(chunks);
            const metaLengthByte = combined[metaInt];
            const metaByteLength = metaLengthByte * 16;

            if (totalBytes >= metaInt + 1 + metaByteLength) {
              const metaBuffer = combined.subarray(metaInt + 1, metaInt + 1 + metaByteLength);
              const metaString = metaBuffer.toString('utf8').replace(/\0+$/g, '');
              const match = metaString.match(/StreamTitle='([^']*)'/i);
              const streamTitle = match?.[1]?.trim() || '';

              req.destroy();
              finish({
                icyName,
                icyGenre,
                icyBitrate,
                contentType,
                streamTitle,
                icySupported: true,
              });
            }
          }

          if (totalBytes > metaInt + 8192) {
            req.destroy();
            finish({
              icyName,
              icyGenre,
              icyBitrate,
              contentType,
              streamTitle: '',
              icySupported: true,
            });
          }
        });

        res.on('error', () => {
          req.destroy();
          finish({
            icyName,
            icyGenre,
            icyBitrate,
            contentType,
            streamTitle: '',
            icySupported: metaInt > 0,
          });
        });
      }
    );

    req.setTimeout(5000, () => {
      req.destroy();
      finish(fallbackResult);
    });

    req.on('error', () => {
      finish(fallbackResult);
    });

    req.end();
  });
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '2mb' }));

  // Live ICY radio metadata + artwork resolver (mirrors MediaGrabber v2.3 RadioNowPlaying spec)
  app.get('/api/radio/now-playing', async (req: Request, res: Response) => {
    const streamUrl = String(req.query.url || '').trim();
    const fallbackName = String(req.query.name || '').trim();
    const fallbackFavicon = String(req.query.favicon || '').trim();
    const forceRefresh = String(req.query.refresh || '') === '1';

    if (!streamUrl || !isValidHttpUrl(streamUrl)) {
      res.status(400).json({ error: 'Valid radio stream url query parameter is required.' });
      return;
    }

    const cacheKey = `${streamUrl}|${fallbackName}`;
    const existing = icyCache.get(cacheKey);
    if (!forceRefresh && existing && existing.expiresAt > Date.now()) {
      res.json(existing.payload);
      return;
    }

    const resolvedStreamUrl = await resolvePlaylistUrl(streamUrl);
    const icy = await probeIcyStream(resolvedStreamUrl);
    const { artist, trackTitle } = splitArtistTrack(icy.streamTitle);
    const artworkUrl = await lookupTrackArtwork(artist, trackTitle, fallbackFavicon);

    const payload: RadioNowPlayingResponse = {
      streamUrl,
      resolvedStreamUrl,
      stationName: icy.icyName || fallbackName || 'Live Radio Stream',
      streamTitle: icy.streamTitle,
      artist,
      trackTitle: trackTitle || icy.streamTitle,
      artworkUrl: artworkUrl || fallbackFavicon,
      stationFavicon: fallbackFavicon,
      genre: icy.icyGenre,
      bitrate: icy.icyBitrate,
      contentType: icy.contentType,
      icySupported: icy.icySupported,
      updatedAt: new Date().toISOString(),
    };

    icyCache.set(cacheKey, {
      expiresAt: Date.now() + 10_000,
      payload,
    });

    res.json(payload);
  });

  // Same-origin radio audio relay to bypass mixed-content HTTP blocks and playlist wrappers
  app.get('/api/radio/stream', async (req: Request, res: Response) => {
    const rawUrl = String(req.query.url || '').trim();
    if (!rawUrl || !isValidHttpUrl(rawUrl)) {
      res.status(400).json({ error: 'Valid stream url required' });
      return;
    }

    const resolvedUrl = await resolvePlaylistUrl(rawUrl);
    const pipeStream = (target: string, depth = 0) => {
      if (depth > 4 || !isValidHttpUrl(target)) {
        if (!res.headersSent) res.status(502).end();
        return;
      }

      const parsed = new URL(target);
      const client = parsed.protocol === 'https:' ? https : http;
      const upstreamReq = client.request(
        parsed,
        {
          method: 'GET',
          headers: {
            'User-Agent': 'OmniGrid/3.0',
            Accept: '*/*',
          },
        },
        (upstreamRes) => {
          if (
            upstreamRes.statusCode &&
            [301, 302, 303, 307, 308].includes(upstreamRes.statusCode) &&
            upstreamRes.headers.location
          ) {
            upstreamReq.destroy();
            pipeStream(new URL(upstreamRes.headers.location, target).toString(), depth + 1);
            return;
          }

          if (upstreamRes.statusCode && upstreamRes.statusCode >= 400) {
            if (!res.headersSent) res.status(upstreamRes.statusCode).end();
            return;
          }

          res.setHeader('Content-Type', upstreamRes.headers['content-type'] || 'audio/mpeg');
          res.setHeader('Cache-Control', 'no-store');
          upstreamRes.pipe(res);
        }
      );

      upstreamReq.on('error', () => {
        if (!res.headersSent) res.status(502).end();
      });

      req.on('close', () => {
        upstreamReq.destroy();
      });

      upstreamReq.end();
    };

    pipeStream(resolvedUrl);
  });

  // Optional MediaGrabber Bridge Relay for cross-origin / self-hosted servers reachable by backend
  app.all('/api/bridge/relay', async (req: Request, res: Response) => {
    const targetUrl = String(req.query.target || '').trim();
    if (!targetUrl || !isValidHttpUrl(targetUrl)) {
      res.status(400).json({ error: 'Valid target URL query parameter is required.' });
      return;
    }

    try {
      const headers: Record<string, string> = {};
      if (req.headers.authorization) {
        headers.Authorization = String(req.headers.authorization);
      }
      if (req.headers['content-type']) {
        headers['Content-Type'] = String(req.headers['content-type']);
      }

      const upstreamRes = await fetch(targetUrl, {
        method: req.method,
        headers,
        body:
          req.method !== 'GET' && req.method !== 'HEAD' && req.body
            ? JSON.stringify(req.body)
            : undefined,
      });

      const contentType = upstreamRes.headers.get('content-type') || 'application/json';
      res.status(upstreamRes.status);
      res.setHeader('Content-Type', contentType);
      const buffer = Buffer.from(await upstreamRes.arrayBuffer());
      res.send(buffer);
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Unable to reach MediaGrabber server via relay.',
      });
    }
  });

  // YouTube Channel & Live Stream Resolver (extracts real YouTube channel profile, banner, avatar, subscribers, RSS videos, & active live stream)
  const ytChannelCache = new Map<string, { expiresAt: number; payload: unknown }>();

  function extractJsonBlock(html: string, marker: string): Record<string, unknown> | null {
    const idx = html.indexOf(marker);
    if (idx === -1) return null;
    const start = html.indexOf('{', idx + marker.length);
    if (start === -1) return null;
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let i = start; i < html.length; i += 1) {
      const ch = html[i];
      if (escaped) {
        escaped = false;
        continue;
      }
      if (ch === '\\') {
        escaped = true;
        continue;
      }
      if (ch === '"') {
        inString = !inString;
        continue;
      }
      if (inString) continue;
      if (ch === '{') depth += 1;
      else if (ch === '}') {
        depth -= 1;
        if (depth === 0) {
          try {
            return JSON.parse(html.slice(start, i + 1)) as Record<string, unknown>;
          } catch {
            return null;
          }
        }
      }
    }
    return null;
  }

  function decodeXmlEntities(str: string): string {
    return str
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'");
  }

  function normalizeYouTubeChannelUrl(rawQuery: string): string {
    const q = rawQuery.trim();
    if (/^https?:\/\//i.test(q)) {
      return q.replace(/\/(videos|streams|shorts|live|about|featured)\/?$/i, '');
    }
    if (q.startsWith('@')) {
      return `https://www.youtube.com/${q}`;
    }
    if (/^UC[A-Za-z0-9_-]{20,}$/.test(q)) {
      return `https://www.youtube.com/channel/${q}`;
    }
    return `https://www.youtube.com/@${q.replace(/^@/, '')}`;
  }

  app.get('/api/youtube/channel', async (req: Request, res: Response) => {
    const rawQuery = String(req.query.q || '').trim();
    const forceRefresh = String(req.query.refresh || '') === '1';

    if (!rawQuery) {
      res.status(400).json({ error: 'Channel handle, URL, or channel ID query (q) is required.' });
      return;
    }

    const cacheKey = rawQuery.toLowerCase();
    const cached = ytChannelCache.get(cacheKey);
    if (!forceRefresh && cached && cached.expiresAt > Date.now()) {
      res.json(cached.payload);
      return;
    }

    const ytHeaders = {
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
      'Accept-Language': 'en-US,en;q=0.9',
      Cookie: 'CONSENT=YES+cb.20210328-17-p0.en+FX+678',
    };

    try {
      const targetUrl = normalizeYouTubeChannelUrl(rawQuery);
      const pageRes = await fetch(targetUrl, { headers: ytHeaders });
      if (!pageRes.ok) {
        res.status(pageRes.status).json({ error: `YouTube returned status ${pageRes.status}` });
        return;
      }

      const html = await pageRes.text();
      const initialData =
        extractJsonBlock(html, 'var ytInitialData = ') ||
        extractJsonBlock(html, 'window["ytInitialData"] = ');

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const data = initialData as any;
      const meta = data?.metadata?.channelMetadataRenderer;
      const c4 = data?.header?.c4TabbedHeaderRenderer;
      const pageHeader = data?.header?.pageHeaderRenderer?.content?.pageHeaderViewModel;

      let channelId: string = meta?.externalId || c4?.channelId || '';
      if (!channelId) {
        const canonicalMatch = html.match(/https:\/\/www\.youtube\.com\/channel\/(UC[A-Za-z0-9_-]+)/);
        if (canonicalMatch?.[1]) channelId = canonicalMatch[1];
      }

      if (!channelId) {
        res.status(404).json({ error: 'Could not resolve a YouTube channel from that query.' });
        return;
      }

      const title: string =
        meta?.title ||
        c4?.title ||
        pageHeader?.title?.dynamicTextViewModel?.text?.content ||
        rawQuery;

      const description: string =
        meta?.description ||
        pageHeader?.description?.descriptionPreviewViewModel?.description?.content ||
        '';

      // Extract handle & subscribers from pageHeaderRenderer metadataRows or c4TabbedHeaderRenderer
      let handle = '';
      let subscriberText = '';
      let videoCountText = '';

      const vanityUrl: string = meta?.vanityChannelUrl || '';
      if (vanityUrl.includes('@')) {
        handle = vanityUrl.slice(vanityUrl.indexOf('@'));
      } else if (rawQuery.startsWith('@')) {
        handle = rawQuery;
      }

      const metaRows = pageHeader?.metadata?.contentMetadataViewModel?.metadataRows;
      if (Array.isArray(metaRows)) {
        for (const row of metaRows) {
          const parts = row?.metadataParts || [];
          for (const part of parts) {
            const text: string = part?.text?.content || '';
            if (!text) continue;
            if (text.startsWith('@') && !handle) handle = text;
            else if (/subscriber/i.test(text) && !subscriberText) subscriberText = text;
            else if (/video/i.test(text) && !videoCountText) videoCountText = text;
          }
        }
      }

      if (!subscriberText && c4?.subscriberCountText?.simpleText) {
        subscriberText = c4.subscriberCountText.simpleText;
      }

      // Extract Avatar & Banner
      const avatarSources =
        pageHeader?.image?.decoratedAvatarViewModel?.avatar?.avatarViewModel?.image?.sources ||
        c4?.avatar?.thumbnails ||
        meta?.avatar?.thumbnails ||
        [];
      const avatarUrl: string =
        Array.isArray(avatarSources) && avatarSources.length > 0
          ? avatarSources[avatarSources.length - 1]?.url || avatarSources[0]?.url || ''
          : '';

      const bannerSources =
        pageHeader?.banner?.imageBannerViewModel?.image?.sources ||
        c4?.banner?.thumbnails ||
        [];
      let bannerUrl: string =
        Array.isArray(bannerSources) && bannerSources.length > 0
          ? bannerSources[bannerSources.length - 1]?.url || bannerSources[0]?.url || ''
          : '';
      if (bannerUrl && bannerUrl.startsWith('//')) bannerUrl = `https:${bannerUrl}`;

      // Fetch Official YouTube Atom RSS Feed for latest videos
      const videos: Array<{
        videoId: string;
        title: string;
        publishedAt: string;
        thumbnailUrl: string;
        url: string;
        viewsText?: string;
        description?: string;
      }> = [];

      try {
        const rssRes = await fetch(
          `https://www.youtube.com/feeds/videos.xml?channel_id=${encodeURIComponent(channelId)}`,
          { headers: { 'User-Agent': 'OmniGrid/3.0' } }
        );
        if (rssRes.ok) {
          const xml = await rssRes.text();
          const entryMatches = xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g);
          for (const m of entryMatches) {
            const entry = m[1];
            const videoId = entry.match(/<yt:videoId>([^<]+)<\/yt:videoId>/)?.[1]?.trim() || '';
            const vidTitle = decodeXmlEntities(
              entry.match(/<title>([^<]*)<\/title>/)?.[1]?.trim() || 'Untitled'
            );
            const publishedAt = entry.match(/<published>([^<]+)<\/published>/)?.[1]?.trim() || '';
            const thumb =
              entry.match(/<media:thumbnail[^>]+url="([^"]+)"/)?.[1] ||
              (videoId ? `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg` : '');
            const views = entry.match(/<media:statistics[^>]+views="(\d+)"/)?.[1];
            const desc = decodeXmlEntities(
              entry.match(/<media:description>([\s\S]*?)<\/media:description>/)?.[1]?.trim() || ''
            );

            if (videoId) {
              videos.push({
                videoId,
                title: vidTitle,
                publishedAt,
                thumbnailUrl: thumb,
                url: `https://www.youtube.com/watch?v=${videoId}`,
                viewsText: views ? `${Number(views).toLocaleString()} views` : undefined,
                description: desc.slice(0, 260),
              });
            }
          }
        }
      } catch {
        // RSS fallback ignored if unavailable
      }

      // Check active Live Stream on /channel/<id>/live
      let isLive = false;
      let liveStream: {
        videoId: string;
        title: string;
        thumbnailUrl: string;
        watchingText?: string;
      } | null = null;

      try {
        const liveRes = await fetch(`https://www.youtube.com/channel/${channelId}/live`, {
          headers: ytHeaders,
        });
        if (liveRes.ok) {
          const liveHtml = await liveRes.text();
          const playerData = extractJsonBlock(liveHtml, 'var ytInitialPlayerResponse = ');
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const p = playerData as any;
          const vidDetails = p?.videoDetails;
          if (vidDetails?.isLive && vidDetails?.videoId) {
            isLive = true;
            liveStream = {
              videoId: vidDetails.videoId,
              title: vidDetails.title || `${title} Live`,
              thumbnailUrl: `https://i.ytimg.com/vi/${vidDetails.videoId}/maxresdefault.jpg`,
              watchingText: vidDetails.viewCount
                ? `${Number(vidDetails.viewCount).toLocaleString()} watching`
                : 'Live now',
            };
          }
        }
      } catch {
        // Ignore live probe error
      }

      const payload = {
        channelId,
        handle: handle || `@${title.replace(/\s+/g, '')}`,
        title,
        url: `https://www.youtube.com/channel/${channelId}`,
        avatarUrl,
        bannerUrl,
        subscriberText,
        videoCountText,
        description,
        isLive,
        liveStream,
        videos,
        updatedAt: new Date().toISOString(),
      };

      ytChannelCache.set(cacheKey, {
        expiresAt: Date.now() + 3 * 60 * 1000,
        payload,
      });

      res.json(payload);
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Unable to fetch YouTube channel data.',
      });
    }
  });

  // Live TV: M3U / M3U8 IPTV Tuner Parser (Jellyfin-style channel list)
  function parseM3uText(rawText: string) {
    const lines = rawText.split(/\r?\n/).map((l) => l.trim());
    const channels: Array<{
      id: string;
      number?: string;
      name: string;
      logo?: string;
      group?: string;
      tvgId?: string;
      url: string;
    }> = [];

    let pendingMeta: {
      name: string;
      logo?: string;
      group?: string;
      tvgId?: string;
      number?: string;
    } | null = null;

    for (const line of lines) {
      if (!line) continue;
      if (line.startsWith('#EXTINF:')) {
        const attrMatch = (key: string) => {
          const m = line.match(new RegExp(`${key}="([^"]*)"`, 'i'));
          return m?.[1]?.trim() || '';
        };
        const commaIdx = line.lastIndexOf(',');
        const nameFromLine = commaIdx >= 0 ? line.slice(commaIdx + 1).trim() : '';
        const tvgName = attrMatch('tvg-name');
        pendingMeta = {
          name: nameFromLine || tvgName || `Channel ${channels.length + 1}`,
          logo: attrMatch('tvg-logo') || undefined,
          group: attrMatch('group-title') || 'General',
          tvgId: attrMatch('tvg-id') || undefined,
          number: attrMatch('tvg-chno') || attrMatch('channel-number') || undefined,
        };
      } else if (!line.startsWith('#') && isValidHttpUrl(line)) {
        const meta = pendingMeta || {
          name: `Channel ${channels.length + 1}`,
          group: 'General',
        };
        channels.push({
          id: `livetv_${channels.length}_${Buffer.from(line).toString('base64url').slice(0, 12)}`,
          number: meta.number,
          name: meta.name,
          logo: meta.logo,
          group: meta.group,
          tvgId: meta.tvgId,
          url: line,
        });
        pendingMeta = null;
      }
    }
    return channels;
  }

  app.get('/api/livetv/m3u', async (req: Request, res: Response) => {
    const url = String(req.query.url || '').trim();
    if (!url || !isValidHttpUrl(url)) {
      res.status(400).json({ error: 'Valid M3U playlist URL is required.' });
      return;
    }
    try {
      const upstream = await fetch(url, { headers: { 'User-Agent': 'OmniGrid/3.0' } });
      if (!upstream.ok) {
        res.status(upstream.status).json({ error: `Upstream returned ${upstream.status}` });
        return;
      }
      const text = await upstream.text();
      res.json({ channels: parseM3uText(text) });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Unable to fetch M3U playlist.',
      });
    }
  });

  app.post('/api/livetv/m3u', (req: Request, res: Response) => {
    const rawText = String(req.body?.content || '');
    if (!rawText.trim()) {
      res.status(400).json({ error: 'M3U content is required.' });
      return;
    }
    res.json({ channels: parseM3uText(rawText) });
  });

  // Live TV: XMLTV Electronic Program Guide (EPG) Parser
  function parseXmltvDate(raw: string): number {
    // Format: 20261203140000 +0000 or 20261203140000
    const m = raw.trim().match(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(?:\s*([+-]\d{4}))?/);
    if (!m) return 0;
    const [, y, mo, d, h, mi, s, tz] = m;
    const isoBase = `${y}-${mo}-${d}T${h}:${mi}:${s}`;
    const tzIso = tz ? `${tz.slice(0, 3)}:${tz.slice(3)}` : 'Z';
    const ms = Date.parse(`${isoBase}${tzIso}`);
    return Number.isNaN(ms) ? 0 : ms;
  }

  function parseXmltvText(xml: string) {
    const programs: Array<{
      channelId: string;
      title: string;
      description?: string;
      category?: string;
      startMs: number;
      stopMs: number;
    }> = [];

    const now = Date.now();
    const windowStart = now - 6 * 60 * 60 * 1000;
    const windowEnd = now + 24 * 60 * 60 * 1000;

    const progMatches = xml.matchAll(
      /<programme\s+([^>]+)>([\s\S]*?)<\/programme>/gi
    );
    for (const match of progMatches) {
      const attrs = match[1];
      const body = match[2];
      const startAttr = attrs.match(/start="([^"]+)"/i)?.[1] || '';
      const stopAttr = attrs.match(/stop="([^"]+)"/i)?.[1] || '';
      const channelId = attrs.match(/channel="([^"]+)"/i)?.[1]?.trim() || '';

      const startMs = parseXmltvDate(startAttr);
      const stopMs = parseXmltvDate(stopAttr);
      if (!channelId || !startMs || !stopMs) continue;
      if (stopMs < windowStart || startMs > windowEnd) continue;

      const title = decodeXmlEntities(
        body.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]?.trim() || 'Program'
      );
      const description = decodeXmlEntities(
        body.match(/<desc[^>]*>([\s\S]*?)<\/desc>/i)?.[1]?.trim() || ''
      );
      const category = decodeXmlEntities(
        body.match(/<category[^>]*>([\s\S]*?)<\/category>/i)?.[1]?.trim() || ''
      );

      programs.push({
        channelId,
        title,
        description: description || undefined,
        category: category || undefined,
        startMs,
        stopMs,
      });

      if (programs.length >= 2500) break;
    }
    return programs;
  }

  app.get('/api/livetv/epg', async (req: Request, res: Response) => {
    const url = String(req.query.url || '').trim();
    if (!url || !isValidHttpUrl(url)) {
      res.status(400).json({ error: 'Valid XMLTV EPG URL is required.' });
      return;
    }
    try {
      const upstream = await fetch(url, { headers: { 'User-Agent': 'OmniGrid/3.0' } });
      if (!upstream.ok) {
        res.status(upstream.status).json({ error: `Upstream returned ${upstream.status}` });
        return;
      }
      const xml = await upstream.text();
      res.json({ programs: parseXmltvText(xml) });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Unable to fetch XMLTV EPG.',
      });
    }
  });

  app.post('/api/livetv/epg', (req: Request, res: Response) => {
    const xml = String(req.body?.content || '');
    if (!xml.trim()) {
      res.status(400).json({ error: 'XMLTV content is required.' });
      return;
    }
    res.json({ programs: parseXmltvText(xml) });
  });

  // Live TV HLS / IPTV Stream Proxy (rewrites relative m3u8 segments & avoids mixed-content/CORS blocks)
  app.get('/api/livetv/proxy', async (req: Request, res: Response) => {
    const target = String(req.query.url || '').trim();
    if (!target || !isValidHttpUrl(target)) {
      res.status(400).json({ error: 'Valid stream url required' });
      return;
    }
    try {
      const upstream = await fetch(target, {
        headers: { 'User-Agent': 'OmniGrid/3.0' },
      });
      if (!upstream.ok) {
        res.status(upstream.status).end();
        return;
      }
      const contentType = upstream.headers.get('content-type') || 'application/octet-stream';
      const isPlaylist =
        target.toLowerCase().includes('.m3u8') ||
        contentType.includes('mpegurl') ||
        contentType.includes('x-mpegurl');

      if (isPlaylist) {
        const text = await upstream.text();
        const base = upstream.url || target;
        const rewritten = text
          .split(/\r?\n/)
          .map((line) => {
            const trimmed = line.trim();
            if (!trimmed || trimmed.startsWith('#')) {
              // Rewrite URI="..." inside #EXT-X-KEY / #EXT-X-MAP if present
              return line.replace(/URI="([^"]+)"/g, (_m, uri) => {
                try {
                  const abs = new URL(uri, base).toString();
                  return `URI="/api/livetv/proxy?url=${encodeURIComponent(abs)}"`;
                } catch {
                  return `URI="${uri}"`;
                }
              });
            }
            try {
              const abs = new URL(trimmed, base).toString();
              return `/api/livetv/proxy?url=${encodeURIComponent(abs)}`;
            } catch {
              return line;
            }
          })
          .join('\n');
        res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
        res.setHeader('Cache-Control', 'no-store');
        res.send(rewritten);
        return;
      }

      res.setHeader('Content-Type', contentType);
      res.setHeader('Cache-Control', 'no-store');
      const buf = Buffer.from(await upstream.arrayBuffer());
      res.send(buf);
    } catch {
      if (!res.headersSent) res.status(502).end();
    }
  });

  if (!IS_PROD) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`OmniGrid server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
