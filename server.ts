import 'dotenv/config';
import { execFile, spawn } from 'child_process';
import crypto from 'crypto';
import express from 'express';
import type { Request, Response } from 'express';
import fs from 'fs';
import http from 'http';
import https from 'https';
import JSZip from 'jszip';
import { parseFile, selectCover } from 'music-metadata';
import os from 'os';
import path from 'path';
import { Readable } from 'stream';
import { fileURLToPath } from 'url';
import { registerOmniGridFeatureRoutes } from './server-features.ts';
import { registerOmniGridProRoutes } from './server-features-pro.ts';
import { registerOmniGridMegaRoutes } from './server-features-mega.ts';
import {
  extractLegacyVaultToken,
  isMaskedSecret,
  mergeClientPreferences,
  resolveMergedBridgeToken,
} from './src/utils/configPersistence.ts';
import {
  parseInstagramSourceQuery,
  parseTikTokSourceQuery,
  resolveRedditSubredditsForTopic,
} from './src/utils/shortsDiscovery.ts';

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
  app.use(express.json({ limit: '15mb' }));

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

    let parsedTarget: URL;
    try {
      parsedTarget = new URL(targetUrl);
      const h = parsedTarget.hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
      if (
        !h ||
        h === 'metadata.google.internal' ||
        h === 'metadata.goog' ||
        h === '0.0.0.0' ||
        h.endsWith('.internal') ||
        h.startsWith('169.254.') ||
        h.startsWith('fe80:')
      ) {
        res.status(403).json({ error: 'Blocked internal or metadata relay host.' });
        return;
      }
    } catch {
      res.status(400).json({ error: 'Invalid relay URL.' });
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

      const upstreamRes = await fetch(parsedTarget.toString(), {
        method: req.method,
        headers,
        redirect: 'manual',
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
    const ucMatch = q.match(/(?:youtube\.com\/channel\/)?(UC[A-Za-z0-9_-]{20,})/i);
    if (ucMatch?.[1] && (!/^https?:\/\//i.test(q) || q.includes('/channel/'))) {
      return `https://www.youtube.com/channel/${ucMatch[1]}`;
    }
    if (/^https?:\/\//i.test(q)) {
      return q.replace(/\/(videos|streams|shorts|live|about|featured)\/?$/i, '');
    }
    if (q.startsWith('@')) {
      return `https://www.youtube.com/${q}`;
    }
    return `https://www.youtube.com/@${q.replace(/^@/, '').replace(/\s+/g, '')}`;
  }

  interface YouTubeChannelSearchMatch {
    channelId: string;
    title: string;
    handle: string;
    avatarUrl: string;
    subscriberText?: string;
    description?: string;
    url: string;
  }

  async function searchYouTubeChannels(
    rawQuery: string,
    ytHeaders: Record<string, string>
  ): Promise<YouTubeChannelSearchMatch[]> {
    const query = rawQuery.trim();
    if (!query) return [];
    try {
      const searchUrl = `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}&sp=EgIQAg%253D%253D&gl=US&hl=en&persist_gl=1&persist_hl=1`;
      const res = await fetch(searchUrl, { headers: ytHeaders, signal: AbortSignal.timeout(7000) });
      if (!res.ok) return [];
      const html = await res.text();
      const initialData =
        extractJsonBlock(html, 'var ytInitialData = ') ||
        extractJsonBlock(html, 'window["ytInitialData"] = ');
      if (!initialData) return [];

      const results: YouTubeChannelSearchMatch[] = [];
      const seenIds = new Set<string>();
      const walk = (node: unknown) => {
        if (!node || typeof node !== 'object') return;
        if (Array.isArray(node)) {
          for (const el of node) walk(el);
          return;
        }
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const obj = node as Record<string, any>;
        if (obj.channelRenderer) {
          const ch = obj.channelRenderer;
          const channelId = String(ch.channelId || '').trim();
          if (channelId && !seenIds.has(channelId)) {
            seenIds.add(channelId);
            const title =
              ch.title?.simpleText ||
              (Array.isArray(ch.title?.runs) ? ch.title.runs.map((r: { text?: string }) => r.text || '').join('') : '') ||
              channelId;
            const canonicalBase = String(
              ch.navigationEndpoint?.browseEndpoint?.canonicalBaseUrl || ''
            ).trim();
            const handle = canonicalBase.startsWith('/@')
              ? canonicalBase.slice(1)
              : String(ch.subscriberCountText?.simpleText || '').startsWith('@')
                ? String(ch.subscriberCountText.simpleText)
                : `@${title.replace(/\s+/g, '')}`;
            const thumbs = ch.thumbnail?.thumbnails || [];
            let avatarUrl =
              (Array.isArray(thumbs) && thumbs.length > 0
                ? thumbs[thumbs.length - 1]?.url || thumbs[0]?.url || ''
                : '') || '';
            if (avatarUrl.startsWith('//')) avatarUrl = `https:${avatarUrl}`;
            const subCandidates = [
              ch.videoCountText?.simpleText,
              ch.subscriberCountText?.simpleText,
            ].filter(Boolean) as string[];
            const subscriberText =
              subCandidates.find((s) => /subscriber/i.test(s)) || subCandidates[0] || undefined;
            const descRuns = ch.descriptionSnippet?.runs;
            const description = Array.isArray(descRuns)
              ? descRuns.map((r: { text?: string }) => r.text || '').join('').trim()
              : undefined;
            results.push({
              channelId,
              title,
              handle,
              avatarUrl,
              subscriberText,
              description,
              url: `https://www.youtube.com/channel/${channelId}`,
            });
          }
        }
        for (const val of Object.values(obj)) {
          if (val && typeof val === 'object') walk(val);
        }
      };
      walk(initialData);
      return results.slice(0, 12);
    } catch {
      return [];
    }
  }

  interface ExtractedShortItem {
    videoId: string;
    title: string;
    publishedAt?: string;
    thumbnailUrl: string;
    url: string;
    viewsText?: string;
    platform: string;
  }

  function extractYouTubeShortsFromData(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    data: any
  ): ExtractedShortItem[] {
    const shorts: ExtractedShortItem[] = [];
    const seenVid = new Set<string>();
    const collect = (node: unknown) => {
      if (!node || typeof node !== 'object') return;
      if (Array.isArray(node)) {
        for (const el of node) collect(el);
        return;
      }
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const obj = node as Record<string, any>;
      if (obj.shortsLockupViewModel) {
        const vm = obj.shortsLockupViewModel;
        const vidId =
          vm?.onTap?.innertubeCommand?.reelWatchEndpoint?.videoId ||
          vm?.entityId?.replace(/^shorts-shelf-item-/, '') ||
          '';
        const shortTitle =
          vm?.overlayMetadata?.primaryText?.content ||
          vm?.accessibilityText?.split(',')[0] ||
          'YouTube Short';
        const viewsText = vm?.overlayMetadata?.secondaryText?.content || undefined;
        const thumbList = vm?.thumbnail?.sources || [];
        const thumb =
          (Array.isArray(thumbList) && thumbList[thumbList.length - 1]?.url) ||
          (vidId ? `https://i.ytimg.com/vi/${vidId}/oar2.jpg` : '');
        if (vidId && !seenVid.has(vidId)) {
          seenVid.add(vidId);
          shorts.push({
            videoId: vidId,
            title: shortTitle,
            thumbnailUrl: thumb,
            url: `https://www.youtube.com/shorts/${vidId}`,
            viewsText,
            platform: 'youtube',
          });
        }
      } else if (obj.reelItemRenderer) {
        const r = obj.reelItemRenderer;
        const vidId = r?.videoId || r?.navigationEndpoint?.reelWatchEndpoint?.videoId || '';
        const shortTitle = r?.headline?.simpleText || 'YouTube Short';
        const viewsText = r?.viewCountText?.simpleText || undefined;
        const thumbs = r?.thumbnail?.thumbnails || [];
        const thumb =
          (Array.isArray(thumbs) && thumbs[thumbs.length - 1]?.url) ||
          (vidId ? `https://i.ytimg.com/vi/${vidId}/oar2.jpg` : '');
        if (vidId && !seenVid.has(vidId)) {
          seenVid.add(vidId);
          shorts.push({
            videoId: vidId,
            title: shortTitle,
            thumbnailUrl: thumb,
            url: `https://www.youtube.com/shorts/${vidId}`,
            viewsText,
            platform: 'youtube',
          });
        }
      }
      for (const val of Object.values(obj)) {
        if (val && typeof val === 'object') collect(val);
      }
    };
    if (data?.contents) collect(data.contents);
    return shorts;
  }

  async function fetchChannelShortsList(
    baseChannelUrl: string,
    ytHeaders: Record<string, string>
  ): Promise<ExtractedShortItem[]> {
    try {
      const shortsTabUrl = `${baseChannelUrl.replace(/\/+$/, '')}/shorts`;
      const res = await fetch(shortsTabUrl, { headers: ytHeaders, signal: AbortSignal.timeout(7000) });
      if (!res.ok) return [];
      const html = await res.text();
      const initialData =
        extractJsonBlock(html, 'var ytInitialData = ') ||
        extractJsonBlock(html, 'window["ytInitialData"] = ');
      const rawShorts = extractYouTubeShortsFromData(initialData).slice(0, 30);
      const ytDlpCap = await resolveShortsYtDlp();
      return await enrichAndFilterYouTubeShorts(rawShorts, Boolean(ytDlpCap.bin), true);
    } catch {
      return [];
    }
  }

  app.get('/api/youtube/search', async (req: Request, res: Response) => {
    const rawQuery = String(req.query.q || '').trim();
    if (!rawQuery) {
      res.status(400).json({ error: 'Search query (q) is required.' });
      return;
    }
    const ytHeaders = {
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
      'Accept-Language': 'en-US,en;q=0.9',
      Cookie: 'CONSENT=YES+cb.20210328-17-p0.en+FX+678',
    };
    const results = await searchYouTubeChannels(rawQuery, ytHeaders);
    res.json({ ok: true, results });
  });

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
      const looksDirect =
        /^https?:\/\//i.test(rawQuery) ||
        rawQuery.startsWith('@') ||
        /^UC[A-Za-z0-9_-]{20,}$/i.test(rawQuery);

      let targetUrl = normalizeYouTubeChannelUrl(rawQuery);
      let pageRes = await fetch(targetUrl, { headers: ytHeaders });
      let html = pageRes.ok ? await pageRes.text() : '';
      let initialData = html
        ? extractJsonBlock(html, 'var ytInitialData = ') ||
          extractJsonBlock(html, 'window["ytInitialData"] = ')
        : null;

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      let data = initialData as any;
      let meta = data?.metadata?.channelMetadataRenderer;
      let c4 = data?.header?.c4TabbedHeaderRenderer;
      let pageHeader = data?.header?.pageHeaderRenderer?.content?.pageHeaderViewModel;

      let channelId: string = meta?.externalId || c4?.channelId || '';
      if (!channelId && html) {
        const canonicalMatch = html.match(/https:\/\/www\.youtube\.com\/channel\/(UC[A-Za-z0-9_-]+)/);
        if (canonicalMatch?.[1]) channelId = canonicalMatch[1];
      }

      // If direct lookup failed or query was a plain channel name / ambiguous query, resolve via YouTube search
      if (!channelId || (!looksDirect && !pageRes.ok)) {
        const matches = await searchYouTubeChannels(rawQuery, ytHeaders);
        if (matches.length > 0) {
          targetUrl = `https://www.youtube.com/channel/${matches[0].channelId}`;
          pageRes = await fetch(targetUrl, { headers: ytHeaders });
          if (pageRes.ok) {
            html = await pageRes.text();
            initialData =
              extractJsonBlock(html, 'var ytInitialData = ') ||
              extractJsonBlock(html, 'window["ytInitialData"] = ');
            data = initialData as Record<string, unknown>;
            meta = data?.metadata?.channelMetadataRenderer;
            c4 = data?.header?.c4TabbedHeaderRenderer;
            pageHeader = data?.header?.pageHeaderRenderer?.content?.pageHeaderViewModel;
            channelId = meta?.externalId || c4?.channelId || matches[0].channelId;
          }
        }
      }

      if (!pageRes.ok && !channelId) {
        res.status(pageRes.status || 404).json({ error: `YouTube returned status ${pageRes.status}` });
        return;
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

      // Fetch Shorts tab concurrently for this channel
      const channelShorts = await fetchChannelShortsList(
        `https://www.youtube.com/channel/${channelId}`,
        ytHeaders
      );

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
        shorts: channelShorts,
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

  // yt-dlp discovery & direct stream resolution cache for Social Shorts (TikTok, Instagram, YouTube)
  let cachedShortsYtDlp: {
    checkedAt: number;
    bin: string | null;
    prefixArgs: string[];
    command: string | null;
  } | null = null;
  async function resolveShortsYtDlp(): Promise<{
    bin: string | null;
    prefixArgs: string[];
    command: string | null;
  }> {
    if (cachedShortsYtDlp && Date.now() - cachedShortsYtDlp.checkedAt < 60_000) {
      return cachedShortsYtDlp;
    }
    const envBin = String(process.env.YTDLP_PATH || '').trim();
    const candidates: Array<{ bin: string; prefixArgs: string[]; label: string }> = [];
    const seenCand = new Set<string>();
    const addCand = (bin: string, prefixArgs: string[] = [], label?: string) => {
      const key = `${bin}::${prefixArgs.join(' ')}`;
      if (!bin || seenCand.has(key)) return;
      seenCand.add(key);
      candidates.push({ bin, prefixArgs, label: label || [bin, ...prefixArgs].join(' ') });
    };

    if (envBin) addCand(envBin);
    addCand('yt-dlp');
    addCand('/usr/local/bin/yt-dlp');
    addCand('/usr/bin/yt-dlp');
    addCand('/bin/yt-dlp');
    addCand('/snap/bin/yt-dlp');
    addCand('/opt/homebrew/bin/yt-dlp');
    addCand('/home/linuxbrew/.linuxbrew/bin/yt-dlp');

    // Search home dirs, pipx, MediaGrabber virtualenvs, and /opt or /srv installations (handles systemd without user PATH)
    const homeBases = new Set<string>([os.homedir(), '/root']);
    try {
      if (fs.existsSync('/home')) {
        for (const entry of fs.readdirSync('/home', { withFileTypes: true })) {
          if (entry.isDirectory()) homeBases.add(path.join('/home', entry.name));
        }
      }
    } catch {
      // ignore
    }

    const appRoots = new Set<string>([
      process.cwd(),
      path.dirname(process.cwd()),
      '/opt',
      '/srv',
      '/app',
      ...homeBases,
    ]);

    for (const h of homeBases) {
      addCand(path.join(h, '.local/bin/yt-dlp'));
      addCand(path.join(h, '.local/pipx/venvs/yt-dlp/bin/yt-dlp'));
      addCand(path.join(h, '.local/share/pipx/venvs/yt-dlp/bin/yt-dlp'));
    }

    const venvRelPaths = [
      'venv/bin/yt-dlp',
      '.venv/bin/yt-dlp',
      'env/bin/yt-dlp',
      'mediagrabber/venv/bin/yt-dlp',
      'mediagrabber/.venv/bin/yt-dlp',
      'MediaGrabber/venv/bin/yt-dlp',
      'MediaGrabber/.venv/bin/yt-dlp',
      'mediagrabber-bridge/venv/bin/yt-dlp',
      'MediaGrabber-Bridge/venv/bin/yt-dlp',
    ];
    for (const rootDir of appRoots) {
      for (const rel of venvRelPaths) {
        addCand(path.join(rootDir, rel));
      }
      // Scan direct child folders matching mediagrabber/yt-dlp/venv for bin/yt-dlp
      try {
        if (fs.existsSync(rootDir)) {
          for (const entry of fs.readdirSync(rootDir, { withFileTypes: true })) {
            if (!entry.isDirectory()) continue;
            const n = entry.name.toLowerCase();
            if (n.includes('mediagrab') || n.includes('yt-dlp') || n.includes('ytdlp') || n === 'venv' || n === '.venv') {
              const base = path.join(rootDir, entry.name);
              addCand(path.join(base, 'bin/yt-dlp'));
              addCand(path.join(base, 'venv/bin/yt-dlp'));
              addCand(path.join(base, '.venv/bin/yt-dlp'));
              addCand(path.join(base, 'bin/python3'), ['-m', 'yt_dlp']);
              addCand(path.join(base, 'venv/bin/python3'), ['-m', 'yt_dlp']);
              addCand(path.join(base, '.venv/bin/python3'), ['-m', 'yt_dlp']);
            }
          }
        }
      } catch {
        // ignore permission errors
      }
    }

    addCand('python3', ['-m', 'yt_dlp']);
    addCand('/usr/bin/python3', ['-m', 'yt_dlp']);

    for (const c of candidates) {
      if (c.bin.startsWith('/') && !fs.existsSync(c.bin)) continue;
      try {
        const res = await execFileAsync(c.bin, [...c.prefixArgs, '--version'], 3500);
        if (res.stdout.trim()) {
          cachedShortsYtDlp = {
            checkedAt: Date.now(),
            bin: c.bin,
            prefixArgs: c.prefixArgs,
            command: c.label,
          };
          return cachedShortsYtDlp;
        }
      } catch {
        // try next
      }
    }
    cachedShortsYtDlp = { checkedAt: Date.now(), bin: null, prefixArgs: [], command: null };
    return cachedShortsYtDlp;
  }

  function isSafePublicHttpUrl(rawUrl: string): boolean {
    try {
      const u = new URL(rawUrl.trim());
      if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
      const h = u.hostname.toLowerCase();
      if (
        h === 'localhost' ||
        h === '127.0.0.1' ||
        h === '::1' ||
        h.endsWith('.local') ||
        h.endsWith('.internal') ||
        h.startsWith('169.254.') ||
        h.startsWith('10.') ||
        h.startsWith('192.168.') ||
        /^172\.(1[6-9]|2\d|3[01])\./.test(h)
      ) {
        return false;
      }
      return true;
    } catch {
      return false;
    }
  }

  async function extractDirectSocialVideoUrl(rawUrl: string): Promise<string> {
    const lower = rawUrl.toLowerCase();
    const browserHeaders = {
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
      'Accept-Language': 'en-US,en;q=0.9',
    };
    try {
      const res = await fetch(rawUrl, { headers: browserHeaders, signal: AbortSignal.timeout(7000) });
      if (!res.ok) return '';
      const html = await res.text();
      const decodeEscaped = (u: string) =>
        decodeXmlEntities(
          u.replace(/\\u002F/gi, '/').replace(/\\u0026/gi, '&').replace(/\\\//g, '/')
        );

      if (lower.includes('tiktok.com')) {
        const rehydMatch = html.match(
          /<script[^>]+id="__UNIVERSAL_DATA_FOR_REHYDRATION__"[^>]*>([\s\S]*?)<\/script>/i
        );
        if (rehydMatch?.[1]) {
          try {
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const parsed = JSON.parse(rehydMatch[1]) as Record<string, any>;
            const vid = parsed?.__DEFAULT_SCOPE__?.['webapp.video-detail']?.itemInfo?.itemStruct?.video;
            const candidate = String(vid?.playAddr || vid?.downloadAddr || '');
            if (isSafePublicHttpUrl(candidate)) return candidate;
          } catch {
            // ignore JSON parse issues
          }
        }
        const playMatch = html.match(/"playAddr"\s*:\s*"(https?:[^"]+)"/i);
        if (playMatch?.[1]) {
          const decoded = decodeEscaped(playMatch[1]);
          if (isSafePublicHttpUrl(decoded)) return decoded;
        }
      }

      if (lower.includes('instagram.com')) {
        const ogVid =
          html.match(/<meta[^>]+property="og:video(?::secure_url)?"[^>]+content="([^"]+)"/i)?.[1] ||
          '';
        if (ogVid) {
          const decoded = decodeEscaped(ogVid);
          if (isSafePublicHttpUrl(decoded)) return decoded;
        }
        const jsonVid = html.match(/"video_url"\s*:\s*"(https?:[^"]+)"/i)?.[1] || '';
        if (jsonVid) {
          const decoded = decodeEscaped(jsonVid);
          if (isSafePublicHttpUrl(decoded)) return decoded;
        }
      }
    } catch {
      // fallback unavailable
    }
    return '';
  }

  const shortsStreamUrlCache = new Map<
    string,
    { directUrl: string; headers?: Record<string, string>; expiresAt: number }
  >();
  const shortsStreamWarmInFlight = new Map<
    string,
    Promise<{ directUrl: string; headers?: Record<string, string> }>
  >();
  const ytOembedCheckCache = new Map<
    string,
    { ok: boolean; status: number; creatorName?: string; creatorUrl?: string; expiresAt: number }
  >();

  async function enrichAndFilterYouTubeShorts<
    T extends {
      videoId: string;
      url: string;
      streamUrl?: string;
      embedDisabled?: boolean;
      creatorChannelId?: string;
      creatorUrl?: string;
      creatorName?: string;
      creatorHandle?: string;
    }
  >(
    ytItems: T[],
    ytDlpAvailable: boolean,
    dropBlockedWhenNoYtDlp: boolean
  ): Promise<T[]> {
    if (ytItems.length === 0) return ytItems;
    const blockedIds = new Set<string>();
    const checkList = ytItems.slice(0, 50);

    for (let i = 0; i < checkList.length; i += 12) {
      const batch = checkList.slice(i, i + 12);
      await Promise.allSettled(
        batch.map(async (item) => {
          const cached = ytOembedCheckCache.get(item.videoId);
          if (cached && cached.expiresAt > Date.now()) {
            if (!cached.ok && (cached.status === 401 || cached.status === 403 || cached.status === 404)) {
              if (ytDlpAvailable) {
                item.streamUrl = `/api/shorts/stream?url=${encodeURIComponent(item.url)}`;
              } else {
                item.embedDisabled = true;
                blockedIds.add(item.videoId);
              }
              return;
            }
            if (cached.creatorName && !item.creatorChannelId && !item.creatorUrl) {
              item.creatorName = cached.creatorName;
            }
            if (cached.creatorUrl && !item.creatorUrl) {
              item.creatorUrl = cached.creatorUrl;
              const atIdx = cached.creatorUrl.indexOf('@');
              if (atIdx >= 0) {
                item.creatorHandle = cached.creatorUrl.slice(atIdx);
              } else if (cached.creatorName) {
                item.creatorHandle = `@${cached.creatorName.replace(/\s+/g, '')}`;
              }
            }
            return;
          }
          try {
            const oeRes = await fetch(
              `https://www.youtube.com/oembed?url=${encodeURIComponent(item.url)}&format=json`,
              { signal: AbortSignal.timeout(2200) }
            );
            if (!oeRes.ok) {
              ytOembedCheckCache.set(item.videoId, {
                ok: false,
                status: oeRes.status,
                expiresAt: Date.now() + 60 * 60 * 1000,
              });
              if (oeRes.status === 401 || oeRes.status === 403 || oeRes.status === 404) {
                if (ytDlpAvailable) {
                  item.streamUrl = `/api/shorts/stream?url=${encodeURIComponent(item.url)}`;
                } else {
                  item.embedDisabled = true;
                  blockedIds.add(item.videoId);
                }
              }
              return;
            }
            const oe = (await oeRes.json()) as {
              author_name?: string;
              author_url?: string;
            };
            ytOembedCheckCache.set(item.videoId, {
              ok: true,
              status: oeRes.status,
              creatorName: oe.author_name,
              creatorUrl: oe.author_url,
              expiresAt: Date.now() + 60 * 60 * 1000,
            });
            if (oe.author_name && !item.creatorChannelId && !item.creatorUrl) {
              item.creatorName = oe.author_name;
            }
            if (oe.author_url && !item.creatorUrl) {
              item.creatorUrl = oe.author_url;
              const atIdx = oe.author_url.indexOf('@');
              if (atIdx >= 0) {
                item.creatorHandle = oe.author_url.slice(atIdx);
              } else if (oe.author_name) {
                item.creatorHandle = `@${oe.author_name.replace(/\s+/g, '')}`;
              }
            }
          } catch {
            // Keep item if oEmbed times out transiently
          }
        })
      );
    }

    if (dropBlockedWhenNoYtDlp && blockedIds.size > 0) {
      return ytItems.filter((it) => !blockedIds.has(it.videoId));
    }
    return ytItems;
  }

  async function resolveDirectStreamInfo(
    rawUrl: string
  ): Promise<{ directUrl: string; headers?: Record<string, string> }> {
    const cached = shortsStreamUrlCache.get(rawUrl);
    if (cached && cached.expiresAt > Date.now()) {
      return { directUrl: cached.directUrl, headers: cached.headers };
    }
    const existing = shortsStreamWarmInFlight.get(rawUrl);
    if (existing) return existing;

    const job = (async () => {
      let directUrl = '';
      let extractedHeaders: Record<string, string> | undefined;
      const ytDlp = await resolveShortsYtDlp();
      if (ytDlp.bin) {
        try {
          const { stdout } = await execFileAsync(
            ytDlp.bin,
            [
              ...ytDlp.prefixArgs,
              '--no-warnings',
              '--no-playlist',
              '--force-ipv4',
              '--extractor-args',
              'youtube:player_client=android,web',
              '-f',
              'best[ext=mp4][vcodec!=none][acodec!=none][protocol^=http][protocol!=m3u8][protocol!=m3u8_native]/b[ext=mp4][protocol^=http]/18/b[protocol^=http]',
              '--dump-single-json',
              rawUrl,
            ],
            16000
          );
          const trimmed = stdout.trim();
          if (trimmed) {
            const parsed = JSON.parse(trimmed) as {
              url?: string;
              http_headers?: Record<string, string>;
              requested_downloads?: Array<{ url?: string; http_headers?: Record<string, string> }>;
            };
            const pickedUrl =
              (parsed.url && isSafePublicHttpUrl(parsed.url) ? parsed.url : '') ||
              (parsed.requested_downloads?.[0]?.url &&
              isSafePublicHttpUrl(parsed.requested_downloads[0].url)
                ? parsed.requested_downloads[0].url
                : '');
            if (pickedUrl) {
              directUrl = pickedUrl;
              const rawHdrs = parsed.http_headers || parsed.requested_downloads?.[0]?.http_headers;
              if (rawHdrs && typeof rawHdrs === 'object') {
                extractedHeaders = {};
                for (const [k, v] of Object.entries(rawHdrs)) {
                  if (typeof v === 'string' && v.trim()) extractedHeaders[k] = v;
                }
              }
            }
          }
        } catch {
          // Fallback to yt-dlp -g if --dump-single-json failed
          try {
            const { stdout } = await execFileAsync(
              ytDlp.bin,
              [
                ...ytDlp.prefixArgs,
                '--no-warnings',
                '--no-playlist',
                '--force-ipv4',
                '-f',
                'b[ext=mp4]/18/b',
                '-g',
                rawUrl,
              ],
              15000
            );
            const firstLine = stdout
              .split(/\r?\n/)
              .map((l) => l.trim())
              .find((l) => isSafePublicHttpUrl(l));
            if (firstLine) directUrl = firstLine;
          } catch {
            // Try direct HTML extractor below
          }
        }
      }
      if (!directUrl) {
        directUrl = await extractDirectSocialVideoUrl(rawUrl);
      }
      if (directUrl) {
        shortsStreamUrlCache.set(rawUrl, {
          directUrl,
          headers: extractedHeaders,
          expiresAt: Date.now() + 8 * 60 * 1000,
        });
      }
      return { directUrl, headers: extractedHeaders };
    })().finally(() => {
      shortsStreamWarmInFlight.delete(rawUrl);
    });

    shortsStreamWarmInFlight.set(rawUrl, job);
    return job;
  }

  app.get('/api/shorts/capabilities', async (_req: Request, res: Response) => {
    const ytDlp = await resolveShortsYtDlp();
    res.json({
      ytDlpAvailable: Boolean(ytDlp.bin),
      command: ytDlp.command || undefined,
    });
  });

  app.get('/api/shorts/warm-stream', async (req: Request, res: Response) => {
    const rawUrl = String(req.query.url || '').trim();
    if (!rawUrl || !isSafePublicHttpUrl(rawUrl)) {
      res.status(400).json({ error: 'Valid public http(s) URL is required.' });
      return;
    }
    try {
      const info = await resolveDirectStreamInfo(rawUrl);
      res.json({
        ready: Boolean(info.directUrl),
        streamUrl: info.directUrl ? `/api/shorts/stream?url=${encodeURIComponent(rawUrl)}` : undefined,
      });
    } catch {
      res.json({ ready: false });
    }
  });

  app.get('/api/shorts/stream', async (req: Request, res: Response) => {
    const rawUrl = String(req.query.url || '').trim();
    if (!rawUrl || !isSafePublicHttpUrl(rawUrl)) {
      res.status(400).json({ error: 'Valid public http(s) URL is required.' });
      return;
    }

    try {
      const info = await resolveDirectStreamInfo(rawUrl);
      const directUrl = info.directUrl;
      if (!directUrl) {
        res.status(404).json({ error: 'Direct stream unavailable; use embed fallback', fallbackEmbed: true });
        return;
      }

      const headers: Record<string, string> = info.headers
        ? { ...info.headers }
        : {
            'User-Agent':
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
            ...(!/googlevideo\.com/i.test(directUrl) ? { Referer: rawUrl } : {}),
          };
      if (req.headers.range) {
        headers.Range = String(req.headers.range);
      }

      const upstream = await fetch(directUrl, {
        headers,
        signal: AbortSignal.timeout(20000),
      });
      if (!upstream.ok || !upstream.body) {
        shortsStreamUrlCache.delete(rawUrl);
        res.status(upstream.status || 502).json({ error: 'Upstream stream error', fallbackEmbed: true });
        return;
      }

      res.status(upstream.status);
      const copyHeaders = ['content-type', 'content-length', 'content-range', 'accept-ranges'];
      for (const h of copyHeaders) {
        const val = upstream.headers.get(h);
        if (val) res.setHeader(h, val);
      }
      if (!upstream.headers.get('content-type')) {
        res.setHeader('Content-Type', 'video/mp4');
      }
      if (!upstream.headers.get('accept-ranges')) {
        res.setHeader('Accept-Ranges', 'bytes');
      }

      const nodeStream = Readable.fromWeb(upstream.body as unknown as import('stream/web').ReadableStream);
      nodeStream.on('error', () => {
        if (!res.headersSent) res.status(502).end();
        else res.end();
      });
      req.on('close', () => {
        nodeStream.destroy();
      });
      nodeStream.pipe(res);
    } catch {
      if (!res.headersSent) {
        res.status(404).json({ error: 'Stream extraction unavailable', fallbackEmbed: true });
      }
    }
  });

  app.get('/api/shorts/resolve-url', async (req: Request, res: Response) => {
    const rawUrl = String(req.query.url || '').trim();
    if (!rawUrl || !isSafePublicHttpUrl(rawUrl)) {
      res.status(400).json({ error: 'Valid public video URL is required.' });
      return;
    }

    const lower = rawUrl.toLowerCase();
    const ytMatch = rawUrl.match(/(?:youtube\.com\/(?:shorts\/|watch\?v=|embed\/|live\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/);
    if (ytMatch?.[1]) {
      const vid = ytMatch[1];
      res.json({
        videoId: vid,
        title: 'YouTube Short',
        thumbnailUrl: `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`,
        url: `https://www.youtube.com/shorts/${vid}`,
        embedUrl: `https://www.youtube.com/embed/${vid}?autoplay=1&loop=1&playlist=${vid}&playsinline=1&rel=0`,
        platform: 'youtube',
        creatorName: 'YouTube Short',
        creatorHandle: '@youtube',
      });
      return;
    }

    if (lower.includes('tiktok.com')) {
      const vidId = rawUrl.match(/\/video\/(\d+)/)?.[1] || crypto.createHash('sha1').update(rawUrl).digest('hex').slice(0, 12);
      const handleMatch = rawUrl.match(/@([A-Za-z0-9_.-]+)/);
      const creatorHandle = handleMatch ? `@${handleMatch[1]}` : '@tiktok';
      let creatorName = handleMatch?.[1] || 'TikTok Creator';
      let title = 'TikTok Video';
      let thumbnailUrl = '';
      try {
        const oe = await fetch(`https://www.tiktok.com/oembed?url=${encodeURIComponent(rawUrl)}`, {
          signal: AbortSignal.timeout(5000),
        });
        if (oe.ok) {
          const data = (await oe.json()) as { title?: string; author_name?: string; thumbnail_url?: string };
          if (data.title) title = data.title.slice(0, 140);
          if (data.author_name) creatorName = data.author_name;
          if (data.thumbnail_url) thumbnailUrl = data.thumbnail_url;
        }
      } catch {
        // Fallback to parsed URL
      }
      res.json({
        videoId: vidId,
        title,
        thumbnailUrl,
        url: rawUrl,
        embedUrl: /^\d+$/.test(vidId) ? `https://www.tiktok.com/embed/v2/${vidId}?autoplay=1` : undefined,
        streamUrl: `/api/shorts/stream?url=${encodeURIComponent(rawUrl)}`,
        platform: 'tiktok',
        creatorName,
        creatorHandle,
      });
      return;
    }

    if (lower.includes('instagram.com')) {
      const code = rawUrl.match(/\/(?:reel|reels|p)\/([A-Za-z0-9_-]+)/)?.[1] || crypto.createHash('sha1').update(rawUrl).digest('hex').slice(0, 12);
      const cleanReelUrl = `https://www.instagram.com/reel/${code}/`;
      res.json({
        videoId: code,
        title: 'Instagram Reel',
        thumbnailUrl: '',
        url: cleanReelUrl,
        embedUrl: `https://www.instagram.com/reel/${code}/embed/`,
        streamUrl: `/api/shorts/stream?url=${encodeURIComponent(cleanReelUrl)}`,
        platform: 'instagram',
        creatorName: 'Instagram Reels',
        creatorHandle: '@instagram',
      });
      return;
    }

    // Generic vertical video URL (Direct MP4 or yt-dlp supported URL)
    const isDirectFile = /\.(mp4|m4v|webm|mov)(\?|$)/i.test(rawUrl);
    res.json({
      videoId: crypto.createHash('sha1').update(rawUrl).digest('hex').slice(0, 12),
      title: 'Online Short Clip',
      thumbnailUrl: '',
      url: rawUrl,
      streamUrl: isDirectFile ? rawUrl : `/api/shorts/stream?url=${encodeURIComponent(rawUrl)}`,
      platform: 'gallery',
      creatorName: new URL(rawUrl).hostname.replace(/^www\./, ''),
      creatorHandle: '@stream',
    });
  });

  // Shorts & Creator Feed Resolver (YouTube Shorts tab + RSS + TikTok + Instagram Reels)
  app.get('/api/shorts/feed', async (req: Request, res: Response) => {
    const rawQuery = String(req.query.q || '').trim();
    const forceRefresh = String(req.query.refresh || '') === '1';
    const platformParam = String(req.query.platform || '').trim().toLowerCase();
    if (!rawQuery) {
      res.status(400).json({ error: 'Creator @handle or channel URL (q) is required.' });
      return;
    }

    const ytHeaders = {
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
      'Accept-Language': 'en-US,en;q=0.9',
      Cookie: 'CONSENT=YES+cb.20210328-17-p0.en+FX+678',
    };

    const qLower = rawQuery.toLowerCase();

    // 1. TikTok Creator Profile / Hashtag / Topic / Video Feed
    if (qLower.includes('tiktok.com') || platformParam === 'tiktok') {
      const parsedTt = parseTikTokSourceQuery(rawQuery);
      const cleanName = parsedTt.cleanValue || 'tiktok';
      const isTopicOrTag = parsedTt.kind === 'hashtag' || parsedTt.kind === 'search';
      const handle =
        parsedTt.kind === 'hashtag'
          ? `#${cleanName}`
          : parsedTt.kind === 'search'
            ? `#${cleanName.replace(/\s+/g, '')}`
            : `@${cleanName}`;
      const profileUrl =
        parsedTt.kind === 'hashtag'
          ? `https://www.tiktok.com/tag/${encodeURIComponent(cleanName)}`
          : parsedTt.kind === 'search'
            ? `https://www.tiktok.com/search?q=${encodeURIComponent(cleanName)}`
            : `https://www.tiktok.com/@${cleanName}`;
      const cacheKey = `shorts_feed_tt::${parsedTt.kind}::${handle.toLowerCase()}`;
      const cached = ytChannelCache.get(cacheKey);
      if (!forceRefresh && cached && cached.expiresAt > Date.now()) {
        res.json(cached.payload);
        return;
      }

      let title =
        parsedTt.kind === 'hashtag'
          ? `#${cleanName} (TikTok)`
          : parsedTt.kind === 'search'
            ? `${cleanName} (TikTok)`
            : cleanName || 'TikTok Creator';
      let avatarUrl = '';
      let description = isTopicOrTag
        ? `TikTok topic feed for ${cleanName}`
        : `TikTok creator feed for ${handle}`;
      const shorts: Array<{
        videoId: string;
        title: string;
        publishedAt?: string;
        thumbnailUrl: string;
        url: string;
        streamUrl?: string;
        embedUrl?: string;
        viewsText?: string;
        platform: string;
      }> = [];
      const seenTtIds = new Set<string>();

      if (isTopicOrTag && cleanName) {
        try {
          const wmSearch = await fetch(
            `https://www.tikwm.com/api/feed/search?keywords=${encodeURIComponent(cleanName)}&count=24`,
            {
              headers: { 'User-Agent': ytHeaders['User-Agent'] },
              signal: AbortSignal.timeout(9000),
            }
          );
          if (wmSearch.ok) {
            const wmJson = (await wmSearch.json()) as {
              data?: {
                videos?: Array<{
                  video_id?: string;
                  title?: string;
                  cover?: string;
                  origin_cover?: string;
                  play?: string;
                  hdplay?: string;
                  play_count?: number;
                  create_time?: number;
                  author?: { nickname?: string; avatar?: string; unique_id?: string };
                }>;
              };
            };
            for (const v of wmJson?.data?.videos || []) {
              const vidId = String(v?.video_id || '').trim();
              if (!vidId || seenTtIds.has(vidId)) continue;
              seenTtIds.add(vidId);
              const authorHandle = v.author?.unique_id || 'tiktok';
              if (v.author?.avatar && !avatarUrl) avatarUrl = v.author.avatar;
              const vidUrl = `https://www.tiktok.com/@${authorHandle}/video/${vidId}`;
              const candMp4 = String(v.hdplay || v.play || '').trim();
              const resolvedMp4 = candMp4.startsWith('/') ? `https://www.tikwm.com${candMp4}` : candMp4;
              if (isSafePublicHttpUrl(resolvedMp4)) {
                shortsStreamUrlCache.set(vidUrl, {
                  directUrl: resolvedMp4,
                  expiresAt: Date.now() + 8 * 60 * 1000,
                });
              }
              shorts.push({
                videoId: vidId,
                title: String(v.title || `TikTok ${handle}`).slice(0, 140),
                publishedAt: v.create_time
                  ? new Date(v.create_time * 1000).toISOString()
                  : undefined,
                thumbnailUrl: String(v.cover || v.origin_cover || avatarUrl || ''),
                url: vidUrl,
                streamUrl: `/api/shorts/stream?url=${encodeURIComponent(vidUrl)}`,
                embedUrl: /^\d+$/.test(vidId)
                  ? `https://www.tiktok.com/embed/v2/${vidId}?autoplay=1`
                  : undefined,
                viewsText: v.play_count ? `${Number(v.play_count).toLocaleString()} plays` : undefined,
                platform: 'tiktok',
              });
            }
          }
        } catch {
          // Fall through
        }
      }

      // Try yt-dlp flat-playlist first for reliable video list when yt-dlp is installed
      try {
        const ytDlp = !isTopicOrTag ? await resolveShortsYtDlp() : { bin: null, prefixArgs: [] };
        if (ytDlp.bin) {
          const { stdout } = await execFileAsync(
            ytDlp.bin,
            [...ytDlp.prefixArgs, '--flat-playlist', '--dump-json', '--playlist-end', '18', '--no-warnings', profileUrl],
            16000
          );
          for (const line of stdout.split(/\r?\n/)) {
            if (!line.trim()) continue;
            try {
              const info = JSON.parse(line) as {
                id?: string;
                title?: string;
                description?: string;
                thumbnail?: string;
                thumbnails?: Array<{ url?: string }>;
                webpage_url?: string;
                url?: string;
                view_count?: number;
                upload_date?: string;
                uploader?: string;
              };
              const vidId = String(info.id || '').trim();
              const vidUrl = info.webpage_url || info.url || (vidId ? `${profileUrl}/video/${vidId}` : '');
              if (!vidId || !vidUrl || seenTtIds.has(vidId)) continue;
              seenTtIds.add(vidId);
              if (info.uploader && title === cleanName) title = info.uploader;
              const thumb = info.thumbnail || info.thumbnails?.[info.thumbnails.length - 1]?.url || '';
              shorts.push({
                videoId: vidId,
                title: (info.title || info.description || `TikTok ${handle}`).slice(0, 120),
                publishedAt: info.upload_date
                  ? `${info.upload_date.slice(0, 4)}-${info.upload_date.slice(4, 6)}-${info.upload_date.slice(6, 8)}`
                  : undefined,
                thumbnailUrl: thumb,
                url: vidUrl,
                streamUrl: `/api/shorts/stream?url=${encodeURIComponent(vidUrl)}`,
                embedUrl: /^\d+$/.test(vidId) ? `https://www.tiktok.com/embed/v2/${vidId}?autoplay=1` : undefined,
                viewsText: info.view_count ? `${Number(info.view_count).toLocaleString()} views` : undefined,
                platform: 'tiktok',
              });
            } catch {
              // ignore bad json line
            }
          }
        }
      } catch {
        // Fallback to HTML scraping below
      }

      // Always fetch profile HTML for avatar/title/bio & fallback video extraction
      if (!isTopicOrTag || shorts.length === 0) {
        try {
          const ttRes = await fetch(profileUrl, {
            headers: { 'User-Agent': ytHeaders['User-Agent'], 'Accept-Language': 'en-US,en;q=0.9' },
            signal: AbortSignal.timeout(7000),
          });
          if (ttRes.ok) {
            const html = await ttRes.text();
            const ogTitle = html.match(/<meta[^>]+property="og:title"[^>]+content="([^"]+)"/i)?.[1];
            const ogImg = html.match(/<meta[^>]+property="og:image"[^>]+content="([^"]+)"/i)?.[1];
            const ogDesc = html.match(/<meta[^>]+property="og:description"[^>]+content="([^"]+)"/i)?.[1];
            if (ogTitle && title === cleanName) {
              title = decodeXmlEntities(ogTitle.replace(/\(@[^)]+\).*$/, '').trim()) || title;
            }
            if (ogImg && !avatarUrl) avatarUrl = ogImg;
            if (ogDesc) description = decodeXmlEntities(ogDesc);

            if (shorts.length === 0) {
              const rehydrationMatch = html.match(
                /<script[^>]+id="__UNIVERSAL_DATA_FOR_REHYDRATION__"[^>]*>([\s\S]*?)<\/script>/i
              );
              if (rehydrationMatch?.[1]) {
                try {
                  // eslint-disable-next-line @typescript-eslint/no-explicit-any
                  const parsed = JSON.parse(rehydrationMatch[1]) as Record<string, any>;
                  const userDetail = parsed?.__DEFAULT_SCOPE__?.['webapp.user-detail'];
                  const userMeta = userDetail?.userInfo?.user;
                  if (userMeta) {
                    if (userMeta.nickname && title === cleanName) title = String(userMeta.nickname);
                    if (!avatarUrl && (userMeta.avatarLarger || userMeta.avatarMedium)) {
                      avatarUrl = String(userMeta.avatarLarger || userMeta.avatarMedium);
                    }
                    if (userMeta.signature && description.startsWith('TikTok creator feed for')) {
                      description = String(userMeta.signature);
                    }
                  }
                  const videoDetailStruct =
                    parsed?.__DEFAULT_SCOPE__?.['webapp.video-detail']?.itemInfo?.itemStruct;
                  const itemList: unknown[] = Array.isArray(userDetail?.itemList)
                    ? userDetail.itemList
                    : videoDetailStruct
                      ? [videoDetailStruct]
                      : [];
                  for (const rawItem of itemList) {
                    // eslint-disable-next-line @typescript-eslint/no-explicit-any
                    const it = rawItem as Record<string, any>;
                    const vidId = String(it?.id || '').trim();
                    if (!vidId || seenTtIds.has(vidId)) continue;
                    seenTtIds.add(vidId);
                    const vidUrl = `${profileUrl}/video/${vidId}`;
                    shorts.push({
                      videoId: vidId,
                      title: String(it?.desc || `TikTok ${handle}`).slice(0, 120),
                      thumbnailUrl: String(it?.video?.cover || it?.video?.originCover || avatarUrl || ''),
                      url: vidUrl,
                      streamUrl: `/api/shorts/stream?url=${encodeURIComponent(vidUrl)}`,
                      embedUrl: `https://www.tiktok.com/embed/v2/${vidId}?autoplay=1`,
                      viewsText: it?.stats?.playCount
                        ? `${Number(it.stats.playCount).toLocaleString()} plays`
                        : undefined,
                      platform: 'tiktok',
                    });
                  }
                } catch {
                  // ignore JSON parse issues
                }
              }

              if (shorts.length === 0) {
                const idRegex = /\/video\/(\d{12,22})/g;
                for (const m of html.matchAll(idRegex)) {
                  const vidId = m[1];
                  if (!vidId || seenTtIds.has(vidId)) continue;
                  seenTtIds.add(vidId);
                  const vidUrl = `${profileUrl}/video/${vidId}`;
                  shorts.push({
                    videoId: vidId,
                    title: `${title} TikTok #${shorts.length + 1}`,
                    thumbnailUrl: avatarUrl || '',
                    url: vidUrl,
                    streamUrl: `/api/shorts/stream?url=${encodeURIComponent(vidUrl)}`,
                    embedUrl: `https://www.tiktok.com/embed/v2/${vidId}?autoplay=1`,
                    platform: 'tiktok',
                  });
                  if (shorts.length >= 12) break;
                }
              }
            }
          }
        } catch {
          // Fallback to handle profile
        }
      }

      // Fallback: TikWM public creator post feed when yt-dlp & HTML yield 0 clips
      if (shorts.length === 0 && cleanName && !isTopicOrTag) {
        try {
          const wmRes = await fetch(
            `https://www.tikwm.com/api/user/posts?unique_id=${encodeURIComponent(cleanName)}&count=24`,
            {
              headers: { 'User-Agent': ytHeaders['User-Agent'] },
              signal: AbortSignal.timeout(9000),
            }
          );
          if (wmRes.ok) {
            const wmJson = (await wmRes.json()) as {
              data?: {
                videos?: Array<{
                  video_id?: string;
                  title?: string;
                  cover?: string;
                  origin_cover?: string;
                  play?: string;
                  hdplay?: string;
                  play_count?: number;
                  create_time?: number;
                  author?: { nickname?: string; avatar?: string };
                }>;
              };
            };
            for (const v of wmJson?.data?.videos || []) {
              const vidId = String(v?.video_id || '').trim();
              if (!vidId || seenTtIds.has(vidId)) continue;
              seenTtIds.add(vidId);
              if (v.author?.nickname && title === cleanName) title = v.author.nickname;
              if (v.author?.avatar && !avatarUrl) avatarUrl = v.author.avatar;
              const vidUrl = `${profileUrl}/video/${vidId}`;
              const candMp4 = String(v.hdplay || v.play || '').trim();
              const resolvedMp4 = candMp4.startsWith('/') ? `https://www.tikwm.com${candMp4}` : candMp4;
              if (isSafePublicHttpUrl(resolvedMp4)) {
                shortsStreamUrlCache.set(vidUrl, {
                  directUrl: resolvedMp4,
                  expiresAt: Date.now() + 8 * 60 * 1000,
                });
              }
              shorts.push({
                videoId: vidId,
                title: String(v.title || `TikTok ${handle}`).slice(0, 120),
                publishedAt: v.create_time
                  ? new Date(v.create_time * 1000).toISOString()
                  : undefined,
                thumbnailUrl: String(v.cover || v.origin_cover || avatarUrl || ''),
                url: vidUrl,
                streamUrl: `/api/shorts/stream?url=${encodeURIComponent(vidUrl)}`,
                embedUrl: /^\d+$/.test(vidId)
                  ? `https://www.tiktok.com/embed/v2/${vidId}?autoplay=1`
                  : undefined,
                viewsText: v.play_count ? `${Number(v.play_count).toLocaleString()} plays` : undefined,
                platform: 'tiktok',
              });
            }
          }
        } catch {
          // Keep profile without clips
        }
      }

      // Also support direct TikTok single-video URL passed into Add Feed
      const directTtVid = rawQuery.match(/\/video\/(\d{10,22})/)?.[1];
      if (directTtVid && !seenTtIds.has(directTtVid)) {
        const vidUrl = rawQuery;
        shorts.unshift({
          videoId: directTtVid,
          title: `TikTok Video ${directTtVid}`,
          thumbnailUrl: avatarUrl || '',
          url: vidUrl,
          streamUrl: `/api/shorts/stream?url=${encodeURIComponent(vidUrl)}`,
          embedUrl: `https://www.tiktok.com/embed/v2/${directTtVid}?autoplay=1`,
          platform: 'tiktok',
        });
      }

      const payload = {
        id: `shorts_tt_${handle.toLowerCase()}`,
        platform: 'tiktok',
        handle,
        title,
        url: profileUrl,
        avatarUrl: avatarUrl || undefined,
        description,
        shorts: shorts.slice(0, 24),
        updatedAt: new Date().toISOString(),
      };
      ytChannelCache.set(cacheKey, { expiresAt: Date.now() + 5 * 60 * 1000, payload });
      res.json(payload);
      return;
    }

    // 2. Instagram Reels Creator / Hashtag / Reel Feed
    if (qLower.includes('instagram.com') || platformParam === 'instagram') {
      const parsedIg = parseInstagramSourceQuery(rawQuery);
      const reelMatch = rawQuery.match(/instagram\.com\/(?:reel|reels|p)\/([A-Za-z0-9_-]+)/i);
      const cleanName = parsedIg.kind === 'video' ? 'instagram' : parsedIg.cleanValue || 'instagram';
      const handle = parsedIg.kind === 'hashtag' ? `#${cleanName}` : `@${cleanName}`;
      const profileUrl =
        parsedIg.kind === 'hashtag'
          ? `https://www.instagram.com/explore/tags/${encodeURIComponent(cleanName)}/`
          : `https://www.instagram.com/${cleanName}/`;
      const reelsUrl =
        parsedIg.kind === 'hashtag'
          ? profileUrl
          : `https://www.instagram.com/${cleanName}/reels/`;
      const cacheKey = `shorts_feed_ig::${parsedIg.kind}::${handle.toLowerCase()}`;
      const cached = ytChannelCache.get(cacheKey);
      if (!forceRefresh && cached && cached.expiresAt > Date.now()) {
        res.json(cached.payload);
        return;
      }

      let title =
        parsedIg.kind === 'hashtag' ? `#${cleanName} (Instagram)` : cleanName || 'Instagram Creator';
      let avatarUrl = '';
      let description = `Instagram Reels feed for ${handle}`;
      const shorts: Array<{
        videoId: string;
        title: string;
        publishedAt?: string;
        thumbnailUrl: string;
        url: string;
        streamUrl?: string;
        embedUrl?: string;
        viewsText?: string;
        platform: string;
      }> = [];
      const seenIgIds = new Set<string>();

      try {
        const ytDlp = await resolveShortsYtDlp();
        if (ytDlp.bin) {
          const target = reelMatch ? rawQuery : reelsUrl;
          const { stdout } = await execFileAsync(
            ytDlp.bin,
            [...ytDlp.prefixArgs, '--flat-playlist', '--dump-json', '--playlist-end', '15', '--no-warnings', target],
            16000
          );
          for (const line of stdout.split(/\r?\n/)) {
            if (!line.trim()) continue;
            try {
              const info = JSON.parse(line) as {
                id?: string;
                title?: string;
                description?: string;
                thumbnail?: string;
                thumbnails?: Array<{ url?: string }>;
                webpage_url?: string;
                url?: string;
                view_count?: number;
                uploader?: string;
              };
              const code = String(info.id || '').trim();
              const vidUrl = info.webpage_url || info.url || (code ? `https://www.instagram.com/reel/${code}/` : '');
              if (!code || !vidUrl || seenIgIds.has(code)) continue;
              seenIgIds.add(code);
              if (info.uploader && title === cleanName) title = info.uploader;
              const thumb = info.thumbnail || info.thumbnails?.[info.thumbnails.length - 1]?.url || '';
              shorts.push({
                videoId: code,
                title: (info.title || info.description || `Instagram Reel ${handle}`).slice(0, 120),
                thumbnailUrl: thumb,
                url: vidUrl,
                streamUrl: `/api/shorts/stream?url=${encodeURIComponent(vidUrl)}`,
                embedUrl: `https://www.instagram.com/reel/${code}/embed/?autoplay=1&muted=1`,
                viewsText: info.view_count ? `${Number(info.view_count).toLocaleString()} views` : undefined,
                platform: 'instagram',
              });
            } catch {
              // ignore
            }
          }
        }
      } catch {
        // Fallback to HTML probe
      }

      for (const probeUrl of [reelsUrl, profileUrl]) {
        try {
          const igRes = await fetch(probeUrl, {
            headers: { 'User-Agent': ytHeaders['User-Agent'], 'Accept-Language': 'en-US,en;q=0.9' },
            signal: AbortSignal.timeout(7000),
          });
          if (!igRes.ok) continue;
          const html = await igRes.text();
          const ogTitle = html.match(/<meta[^>]+property="og:title"[^>]+content="([^"]+)"/i)?.[1];
          const ogImg = html.match(/<meta[^>]+property="og:image"[^>]+content="([^"]+)"/i)?.[1];
          const ogDesc = html.match(/<meta[^>]+property="og:description"[^>]+content="([^"]+)"/i)?.[1];
          if (ogTitle && title === cleanName) {
            title = decodeXmlEntities(ogTitle.split('•')[0].replace(/\(@[^)]+\).*$/, '').trim()) || title;
          }
          if (ogImg && !avatarUrl) avatarUrl = ogImg;
          if (ogDesc) description = decodeXmlEntities(ogDesc);

          if (shorts.length === 0) {
            const codeRegex = /\/(?:reel|reels)\/([A-Za-z0-9_-]{6,20})/g;
            for (const m of html.matchAll(codeRegex)) {
              const code = m[1];
              if (!code || seenIgIds.has(code)) continue;
              seenIgIds.add(code);
              const reelUrl = `https://www.instagram.com/reel/${code}/`;
              shorts.push({
                videoId: code,
                title: `${title} Reel #${shorts.length + 1}`,
                thumbnailUrl: avatarUrl || '',
                url: reelUrl,
                streamUrl: `/api/shorts/stream?url=${encodeURIComponent(reelUrl)}`,
                embedUrl: `https://www.instagram.com/reel/${code}/embed/?autoplay=1&muted=1`,
                platform: 'instagram',
              });
              if (shorts.length >= 16) break;
            }
          }
          if (shorts.length > 0) break;
        } catch {
          // Keep handle profile fallback
        }
      }

      if (reelMatch?.[1] && !seenIgIds.has(reelMatch[1])) {
        const code = reelMatch[1];
        const reelUrl = `https://www.instagram.com/reel/${code}/`;
        shorts.unshift({
          videoId: code,
          title: `Instagram Reel (${code})`,
          thumbnailUrl: avatarUrl || '',
          url: reelUrl,
          streamUrl: `/api/shorts/stream?url=${encodeURIComponent(reelUrl)}`,
          embedUrl: `https://www.instagram.com/reel/${code}/embed/?autoplay=1&muted=1`,
          platform: 'instagram',
        });
      }

      const payload = {
        id: `shorts_ig_${handle.toLowerCase()}`,
        platform: 'instagram',
        handle,
        title,
        url: profileUrl,
        avatarUrl: avatarUrl || undefined,
        description,
        shorts: shorts.slice(0, 24),
        updatedAt: new Date().toISOString(),
      };
      ytChannelCache.set(cacheKey, { expiresAt: Date.now() + 5 * 60 * 1000, payload });
      res.json(payload);
      return;
    }

    // 3. Reddit Subreddit / User / Search Video Feed (r/sub, reddit.com/r/sub, or search topic)
    if (
      qLower.includes('reddit.com') ||
      qLower.startsWith('r/') ||
      qLower.startsWith('/r/') ||
      platformParam === 'reddit'
    ) {
      const subMatch =
        rawQuery.match(/reddit\.com\/r\/([A-Za-z0-9_]+)/i) ||
        rawQuery.match(/^\/?r\/([A-Za-z0-9_]+)/i);
      const userMatch = rawQuery.match(/reddit\.com\/u(?:ser)?\/([A-Za-z0-9_-]+)/i);
      const isSearchTopic =
        !subMatch && !userMatch && platformParam === 'reddit' && rawQuery.includes(' ');
      const slug = subMatch?.[1] || userMatch?.[1] || rawQuery.replace(/^[@r/]+/, '').replace(/[/?#].*$/, '');
      const isUser = Boolean(!subMatch && userMatch);
      const handle = isSearchTopic
        ? `#${rawQuery.trim().replace(/\s+/g, '')}`
        : isUser
          ? `u/${slug}`
          : `r/${slug}`;
      const jsonUrl = isSearchTopic
        ? `https://www.reddit.com/search.json?q=${encodeURIComponent(rawQuery)}&sort=hot&t=week&limit=35`
        : isUser
          ? `https://www.reddit.com/user/${encodeURIComponent(slug)}/submitted.json?limit=30`
          : `https://www.reddit.com/r/${encodeURIComponent(slug)}/hot.json?limit=35`;
      const profileUrl = isSearchTopic
        ? `https://www.reddit.com/search/?q=${encodeURIComponent(rawQuery)}`
        : isUser
          ? `https://www.reddit.com/user/${slug}`
          : `https://www.reddit.com/r/${slug}`;
      const cacheKey = `shorts_feed_reddit::${handle.toLowerCase()}`;
      const cached = ytChannelCache.get(cacheKey);
      if (!forceRefresh && cached && cached.expiresAt > Date.now()) {
        res.json(cached.payload);
        return;
      }
      const shorts: Array<{
        videoId: string;
        title: string;
        publishedAt?: string;
        thumbnailUrl: string;
        url: string;
        streamUrl?: string;
        viewsText?: string;
        platform: string;
      }> = [];
      try {
        const rRes = await fetch(jsonUrl, {
          headers: { 'User-Agent': 'OmniGrid/3.0 (Media Server)' },
          signal: AbortSignal.timeout(8000),
        });
        if (!rRes.ok) {
          res.status(rRes.status).json({ error: `Could not reach Reddit feed ${handle} (${rRes.status})` });
          return;
        }
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const data = (await rRes.json()) as { data?: { children?: Array<{ data?: any }> } };
        for (const child of data?.data?.children || []) {
          const post = child?.data;
          if (!post) continue;
          const fallbackUrl =
            post?.secure_media?.reddit_video?.fallback_url ||
            post?.media?.reddit_video?.fallback_url ||
            post?.preview?.reddit_video_preview?.fallback_url ||
            (typeof post?.url_overridden_by_dest === 'string' &&
            /\.(mp4|m4v|webm)(\?|$)/i.test(post.url_overridden_by_dest)
              ? post.url_overridden_by_dest
              : '');
          const cleanStream = String(fallbackUrl || '').replace(/&amp;/g, '&').trim();
          if (!cleanStream || !isSafePublicHttpUrl(cleanStream)) continue;
          const thumbRaw =
            post?.preview?.images?.[0]?.source?.url ||
            (typeof post?.thumbnail === 'string' && post.thumbnail.startsWith('http')
              ? post.thumbnail
              : '');
          shorts.push({
            videoId: String(post.id || crypto.createHash('sha1').update(cleanStream).digest('hex').slice(0, 10)),
            title: decodeXmlEntities(String(post.title || `${handle} Video`)).slice(0, 140),
            publishedAt: post.created_utc ? new Date(Number(post.created_utc) * 1000).toISOString() : undefined,
            thumbnailUrl: String(thumbRaw).replace(/&amp;/g, '&'),
            url: `https://www.reddit.com${post.permalink || ''}`,
            streamUrl: cleanStream,
            viewsText: typeof post.score === 'number' ? `${post.score.toLocaleString()} upvotes` : undefined,
            platform: 'reddit',
          });
        }
      } catch (err) {
        res.status(502).json({
          error: err instanceof Error ? err.message : `Unable to fetch Reddit feed ${handle}`,
        });
        return;
      }
      const payload = {
        id: `shorts_reddit_${handle.toLowerCase()}`,
        platform: 'reddit',
        handle,
        title: handle,
        url: profileUrl,
        description: `Reddit video feed for ${handle}`,
        shorts: shorts.slice(0, 24),
        updatedAt: new Date().toISOString(),
      };
      ytChannelCache.set(cacheKey, { expiresAt: Date.now() + 5 * 60 * 1000, payload });
      res.json(payload);
      return;
    }

    // 4. Vimeo User / Channel Video Feed
    if (qLower.includes('vimeo.com') || platformParam === 'vimeo') {
      const cleanName = rawQuery
        .replace(/^https?:\/\/(?:www\.)?vimeo\.com\/(?:channels\/)?/i, '')
        .replace(/^@/, '')
        .replace(/[/?#].*$/, '');
      const handle = `@${cleanName || 'vimeo'}`;
      const profileUrl = `https://vimeo.com/${cleanName}`;
      const cacheKey = `shorts_feed_vimeo::${handle.toLowerCase()}`;
      const cached = ytChannelCache.get(cacheKey);
      if (!forceRefresh && cached && cached.expiresAt > Date.now()) {
        res.json(cached.payload);
        return;
      }
      let title = cleanName || 'Vimeo Creator';
      let avatarUrl = '';
      const shorts: Array<{
        videoId: string;
        title: string;
        publishedAt?: string;
        thumbnailUrl: string;
        url: string;
        streamUrl?: string;
        embedUrl?: string;
        viewsText?: string;
        platform: string;
      }> = [];
      try {
        const apiRes = await fetch(`https://vimeo.com/api/v2/${encodeURIComponent(cleanName)}/videos.json`, {
          headers: { 'User-Agent': ytHeaders['User-Agent'] },
          signal: AbortSignal.timeout(8000),
        });
        if (apiRes.ok) {
          const list = (await apiRes.json()) as Array<{
            id?: number;
            title?: string;
            url?: string;
            thumbnail_large?: string;
            thumbnail_medium?: string;
            upload_date?: string;
            stats_number_of_plays?: number;
            user_name?: string;
            user_portrait_large?: string;
          }>;
          for (const item of Array.isArray(list) ? list : []) {
            const vid = String(item.id || '').trim();
            const vidUrl = item.url || (vid ? `https://vimeo.com/${vid}` : '');
            if (!vid || !vidUrl) continue;
            if (item.user_name && title === cleanName) title = item.user_name;
            if (item.user_portrait_large && !avatarUrl) avatarUrl = item.user_portrait_large;
            shorts.push({
              videoId: vid,
              title: String(item.title || 'Vimeo Clip').slice(0, 140),
              publishedAt: item.upload_date,
              thumbnailUrl: item.thumbnail_large || item.thumbnail_medium || '',
              url: vidUrl,
              streamUrl: `/api/shorts/stream?url=${encodeURIComponent(vidUrl)}`,
              embedUrl: `https://player.vimeo.com/video/${vid}?autoplay=1&muted=1`,
              viewsText: item.stats_number_of_plays
                ? `${Number(item.stats_number_of_plays).toLocaleString()} plays`
                : undefined,
              platform: 'vimeo',
            });
          }
        }
      } catch {
        // Fallback to empty
      }
      const payload = {
        id: `shorts_vimeo_${handle.toLowerCase()}`,
        platform: 'vimeo',
        handle,
        title,
        url: profileUrl,
        avatarUrl: avatarUrl || undefined,
        description: `Vimeo video feed for ${title}`,
        shorts: shorts.slice(0, 24),
        updatedAt: new Date().toISOString(),
      };
      ytChannelCache.set(cacheKey, { expiresAt: Date.now() + 5 * 60 * 1000, payload });
      res.json(payload);
      return;
    }

    // 5. Generic Video RSS / Atom Feed
    if (
      platformParam === 'rss' ||
      (/\.(xml|rss|atom)(\?|$)/i.test(qLower) && !qLower.includes('youtube.com'))
    ) {
      if (!isSafePublicHttpUrl(rawQuery)) {
        res.status(400).json({ error: 'RSS/Atom feed requires a valid public http(s) URL.' });
        return;
      }
      const cacheKey = `shorts_feed_rss::${rawQuery.toLowerCase()}`;
      const cached = ytChannelCache.get(cacheKey);
      if (!forceRefresh && cached && cached.expiresAt > Date.now()) {
        res.json(cached.payload);
        return;
      }
      try {
        const rssRes = await fetch(rawQuery, {
          headers: { 'User-Agent': 'OmniGrid/3.0', Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml' },
          signal: AbortSignal.timeout(9000),
        });
        if (!rssRes.ok) {
          res.status(rssRes.status).json({ error: `Could not fetch RSS feed (${rssRes.status})` });
          return;
        }
        const xml = await rssRes.text();
        const feedTitle = decodeXmlEntities(
          xml.match(/<channel>[\s\S]*?<title>([\s\S]*?)<\/title>/i)?.[1]?.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1') ||
            new URL(rawQuery).hostname.replace(/^www\./, '')
        ).trim();
        const shorts: Array<{
          videoId: string;
          title: string;
          publishedAt?: string;
          thumbnailUrl: string;
          url: string;
          streamUrl?: string;
          platform: string;
        }> = [];
        const itemMatches = [...xml.matchAll(/<(?:item|entry)>([\s\S]*?)<\/(?:item|entry)>/gi)];
        for (const m of itemMatches) {
          const block = m[1];
          const enclosureUrl =
            block.match(/<enclosure[^>]+url="([^"]+)"[^>]*type="video\/[^"]*"/i)?.[1] ||
            block.match(/<enclosure[^>]+type="video\/[^"]*"[^>]+url="([^"]+)"/i)?.[1] ||
            block.match(/<media:content[^>]+url="([^"]+)"/i)?.[1] ||
            '';
          const linkUrl =
            block.match(/<link[^>]+href="([^"]+)"/i)?.[1] ||
            block.match(/<link>([^<]+)<\/link>/i)?.[1] ||
            '';
          const videoSrc = (enclosureUrl || linkUrl).replace(/&amp;/g, '&').trim();
          if (!videoSrc || !isSafePublicHttpUrl(videoSrc)) continue;
          const isDirectVideo = /\.(mp4|m4v|webm|mov)(\?|$)/i.test(videoSrc);
          if (!enclosureUrl && !isDirectVideo) continue;
          const itemTitle = decodeXmlEntities(
            (block.match(/<title>([\s\S]*?)<\/title>/i)?.[1] || 'RSS Video')
              .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
              .trim()
          );
          const thumbUrl =
            block.match(/<media:thumbnail[^>]+url="([^"]+)"/i)?.[1] ||
            block.match(/<itunes:image[^>]+href="([^"]+)"/i)?.[1] ||
            '';
          const pub = block.match(/<(?:pubDate|published|updated)>([^<]+)<\//i)?.[1]?.trim();
          shorts.push({
            videoId: crypto.createHash('sha1').update(videoSrc).digest('hex').slice(0, 12),
            title: itemTitle.slice(0, 140),
            publishedAt: pub,
            thumbnailUrl: thumbUrl.replace(/&amp;/g, '&'),
            url: linkUrl || videoSrc,
            streamUrl: isDirectVideo
              ? videoSrc
              : `/api/shorts/stream?url=${encodeURIComponent(videoSrc)}`,
            platform: 'rss',
          });
        }
        const handleSlug = feedTitle.replace(/\s+/g, '').slice(0, 24) || 'rssfeed';
        const payload = {
          id: `shorts_rss_${crypto.createHash('sha1').update(rawQuery).digest('hex').slice(0, 10)}`,
          platform: 'rss',
          handle: `@${handleSlug}`,
          title: feedTitle || 'RSS Video Feed',
          url: rawQuery,
          description: `RSS video feed from ${new URL(rawQuery).hostname}`,
          shorts: shorts.slice(0, 24),
          updatedAt: new Date().toISOString(),
        };
        ytChannelCache.set(cacheKey, { expiresAt: Date.now() + 5 * 60 * 1000, payload });
        res.json(payload);
        return;
      } catch (err) {
        res.status(502).json({
          error: err instanceof Error ? err.message : 'Unable to parse RSS video feed.',
        });
        return;
      }
    }

    try {
      const baseChannelUrl = normalizeYouTubeChannelUrl(rawQuery);
      const shortsTabUrl = `${baseChannelUrl.replace(/\/+$/, '')}/shorts`;
      const cacheKey = `shorts_feed::${shortsTabUrl.toLowerCase()}`;
      const cached = ytChannelCache.get(cacheKey);
      if (!forceRefresh && cached && cached.expiresAt > Date.now()) {
        res.json(cached.payload);
        return;
      }

      const pageRes = await fetch(shortsTabUrl, { headers: ytHeaders, signal: AbortSignal.timeout(8000) });
      if (!pageRes.ok) {
        res.status(pageRes.status).json({ error: `Could not reach creator Shorts tab (${pageRes.status})` });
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
        res.status(404).json({ error: 'Could not resolve a channel from that @handle or URL.' });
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
      let handle = '';
      let subscriberText = '';
      const vanityUrl: string = meta?.vanityChannelUrl || '';
      if (vanityUrl.includes('@')) handle = vanityUrl.slice(vanityUrl.indexOf('@'));
      else if (rawQuery.startsWith('@')) handle = rawQuery;
      const metaRows = pageHeader?.metadata?.contentMetadataViewModel?.metadataRows;
      if (Array.isArray(metaRows)) {
        for (const row of metaRows) {
          for (const part of row?.metadataParts || []) {
            const text: string = part?.text?.content || '';
            if (!text) continue;
            if (text.startsWith('@') && !handle) handle = text;
            else if (/subscriber/i.test(text) && !subscriberText) subscriberText = text;
          }
        }
      }
      if (!subscriberText && c4?.subscriberCountText?.simpleText) {
        subscriberText = c4.subscriberCountText.simpleText;
      }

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

      const shorts: Array<{
        videoId: string;
        title: string;
        publishedAt?: string;
        thumbnailUrl: string;
        url: string;
        viewsText?: string;
        platform: string;
      }> = [];
      const seenVid = new Set<string>();

      const collectShortsFromNode = (node: unknown) => {
        if (!node || typeof node !== 'object') return;
        if (Array.isArray(node)) {
          for (const el of node) collectShortsFromNode(el);
          return;
        }
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const obj = node as Record<string, any>;
        if (obj.shortsLockupViewModel) {
          const vm = obj.shortsLockupViewModel;
          const vidId =
            vm?.onTap?.innertubeCommand?.reelWatchEndpoint?.videoId ||
            vm?.entityId?.replace(/^shorts-shelf-item-/, '') ||
            '';
          const shortTitle =
            vm?.overlayMetadata?.primaryText?.content ||
            vm?.accessibilityText?.split(',')[0] ||
            'YouTube Short';
          const viewsText = vm?.overlayMetadata?.secondaryText?.content || undefined;
          const thumbList = vm?.thumbnail?.sources || [];
          const thumb =
            (Array.isArray(thumbList) && thumbList[thumbList.length - 1]?.url) ||
            (vidId ? `https://i.ytimg.com/vi/${vidId}/oar2.jpg` : '');
          if (vidId && !seenVid.has(vidId)) {
            seenVid.add(vidId);
            shorts.push({
              videoId: vidId,
              title: shortTitle,
              thumbnailUrl: thumb,
              url: `https://www.youtube.com/shorts/${vidId}`,
              viewsText,
              platform: 'youtube',
            });
          }
        } else if (obj.reelItemRenderer) {
          const r = obj.reelItemRenderer;
          const vidId = r?.videoId || r?.navigationEndpoint?.reelWatchEndpoint?.videoId || '';
          const shortTitle = r?.headline?.simpleText || 'YouTube Short';
          const viewsText = r?.viewCountText?.simpleText || undefined;
          const thumbs = r?.thumbnail?.thumbnails || [];
          const thumb =
            (Array.isArray(thumbs) && thumbs[thumbs.length - 1]?.url) ||
            (vidId ? `https://i.ytimg.com/vi/${vidId}/oar2.jpg` : '');
          if (vidId && !seenVid.has(vidId)) {
            seenVid.add(vidId);
            shorts.push({
              videoId: vidId,
              title: shortTitle,
              thumbnailUrl: thumb,
              url: `https://www.youtube.com/shorts/${vidId}`,
              viewsText,
              platform: 'youtube',
            });
          }
        }
        for (const val of Object.values(obj)) {
          if (val && typeof val === 'object') collectShortsFromNode(val);
        }
      };

      if (data?.contents) {
        collectShortsFromNode(data.contents);
      }

      // Fallback/supplement via YouTube Atom RSS feed if Shorts tab layout yielded < 3 items
      if (shorts.length < 3) {
        try {
          const rssRes = await fetch(
            `https://www.youtube.com/feeds/videos.xml?channel_id=${encodeURIComponent(channelId)}`,
            { headers: { 'User-Agent': 'OmniGrid/3.0' }, signal: AbortSignal.timeout(4500) }
          );
          if (rssRes.ok) {
            const xml = await rssRes.text();
            for (const m of xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)) {
              const entry = m[1];
              const videoId = entry.match(/<yt:videoId>([^<]+)<\/yt:videoId>/)?.[1]?.trim() || '';
              if (!videoId || seenVid.has(videoId)) continue;
              const vidTitle = decodeXmlEntities(entry.match(/<title>([^<]*)<\/title>/)?.[1]?.trim() || 'Short');
              const publishedAt = entry.match(/<published>([^<]+)<\/published>/)?.[1]?.trim() || '';
              const isLinkShort = entry.includes('/shorts/');
              if (!isLinkShort && !/#short/i.test(vidTitle) && shorts.length > 0) continue;
              seenVid.add(videoId);
              shorts.push({
                videoId,
                title: vidTitle,
                publishedAt,
                thumbnailUrl: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
                url: `https://www.youtube.com/shorts/${videoId}`,
                platform: 'youtube',
              });
            }
          }
        } catch {
          // Ignore RSS fallback error
        }
      }

      const ytDlpCap = await resolveShortsYtDlp();
      const verifiedShorts = await enrichAndFilterYouTubeShorts(
        shorts.slice(0, 30),
        Boolean(ytDlpCap.bin),
        true
      );

      const payload = {
        id: `shorts_yt_${channelId}`,
        platform: 'youtube',
        channelId,
        handle: handle || `@${title.replace(/\s+/g, '')}`,
        title,
        url: `https://www.youtube.com/channel/${channelId}/shorts`,
        avatarUrl: avatarUrl || undefined,
        bannerUrl: bannerUrl || undefined,
        subscriberText: subscriberText || undefined,
        description: description || undefined,
        shorts: verifiedShorts,
        updatedAt: new Date().toISOString(),
      };

      ytChannelCache.set(cacheKey, {
        expiresAt: Date.now() + 5 * 60 * 1000,
        payload,
      });
      res.json(payload);
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Unable to fetch creator Shorts feed.',
      });
    }
  });

  // Multi-Platform Unlisted Shorts Discovery (YouTube Shorts, TikTok, Reddit, Instagram by topic)
  app.get('/api/shorts/discover', async (req: Request, res: Response) => {
    const rawTopics = String(req.query.topics || req.query.q || 'TV Show Clips,Movie Scenes').trim();
    const rawPlatformSingle = String(req.query.platform || '').trim().toLowerCase();
    const rawPlatforms = String(
      req.query.platforms ||
        (rawPlatformSingle && rawPlatformSingle !== 'all'
          ? rawPlatformSingle
          : 'youtube,tiktok,instagram,reddit')
    ).trim();
    const forceRefresh = String(req.query.refresh || '') === '1';

    const topics = rawTopics
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean)
      .slice(0, 6);
    const activeTopics = topics.length > 0 ? topics : ['TV Show Clips'];
    const platforms = rawPlatforms
      .split(',')
      .map((p) => p.trim().toLowerCase())
      .filter((p) => p === 'youtube' || p === 'tiktok' || p === 'instagram' || p === 'reddit');
    const activePlatforms =
      platforms.length > 0 ? platforms : ['youtube', 'tiktok', 'instagram', 'reddit'];

    const cacheKey = `shorts_discover_us_v4::${activeTopics.join('|').toLowerCase()}::${activePlatforms.sort().join(',')}`;
    const cached = ytChannelCache.get(cacheKey);
    if (!forceRefresh && cached && cached.expiresAt > Date.now()) {
      res.json(cached.payload);
      return;
    }

    const ytHeaders = {
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
      'Accept-Language': 'en-US,en;q=0.9',
      Cookie: 'CONSENT=YES+cb.20210328-17-p0.en+FX+678; PREF=hl=en&gl=US',
    };

    interface DiscoveredShortServerItem {
      videoId: string;
      title: string;
      publishedAt?: string;
      thumbnailUrl: string;
      url: string;
      streamUrl?: string;
      embedUrl?: string;
      viewsText?: string;
      platform: 'youtube' | 'tiktok' | 'instagram' | 'reddit';
      topic: string;
      creatorName: string;
      creatorHandle: string;
      creatorChannelId?: string;
      creatorAvatarUrl?: string;
      creatorUrl?: string;
      isDiscovered: true;
    }

    const parseDurationSec = (lenText?: string): number => {
      if (!lenText) return Infinity;
      const parts = lenText.trim().split(':').map(Number);
      if (parts.some((n) => !Number.isFinite(n))) return Infinity;
      if (parts.length === 2) return parts[0] * 60 + parts[1];
      if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
      return Infinity;
    };

    const collected: DiscoveredShortServerItem[] = [];
    const seenKeys = new Set<string>();
    const sourcesUsedSet = new Set<string>();
    const partialWarnings: string[] = [];

    const pushItem = (item: DiscoveredShortServerItem) => {
      const k = `${item.platform}:${item.videoId}`;
      if (!item.videoId || seenKeys.has(k)) return;
      seenKeys.add(k);
      collected.push(item);
      sourcesUsedSet.add(item.platform);
    };

    const tasks: Array<Promise<void>> = [];

    const shouldSkipForeignShortsResult = (
      titleText: string,
      creatorName: string,
      topicStr: string,
      snippetText = ''
    ): boolean => {
      // Only filter regional uploads when user explicitly queried an English/Latin topic without regional keywords
      if (/[^\x00-\x7F]/.test(topicStr)) return false;
      if (
        /\b(india|indian|hindi|bollywood|tamil|telugu|bhojpuri|punjabi|marathi|desi|urdu|pakistan|bangladesh)\b/i.test(
          topicStr
        )
      ) {
        return false;
      }
      const combined = `${titleText} ${creatorName} ${snippetText}`;
      if (/[\u0900-\u0DFF\u0600-\u06FF]/.test(combined)) return true;
      if (
        /#?(hindi\s*shorts?|bollywood|bhojpuri|tamil|telugu|malayalam|kannada|punjabi|marathi|bengali|desi|india\s*shorts?|indian\s*(shorts?|reels?|comedy|memes?|movie)|south\s*movie|south\s*indian|tollywood|kollywood|sandalwood|mollywood|kanyakumari|bhajan|hindi\s*dubbed|hindi\s*explain|tiktokindia|reelsindia|ytindia|bharat|pakistan|pakistani|bangladesh|dhaka|mumbai|kolkata|chennai|hyderabad)\b/i.test(
          combined
        )
      ) {
        return true;
      }
      if (/#india\b|#indian\b/i.test(combined)) return true;
      return false;
    };

    const parseViewsCount = (viewsText?: string): number | null => {
      if (!viewsText) return null;
      const m = viewsText.trim().match(/^([\d.,]+)\s*([KMB])?/i);
      if (!m) return null;
      const base = Number(m[1].replace(/,/g, ''));
      if (!Number.isFinite(base)) return null;
      const unit = (m[2] || '').toUpperCase();
      if (unit === 'K') return base * 1_000;
      if (unit === 'M') return base * 1_000_000;
      if (unit === 'B') return base * 1_000_000_000;
      return base;
    };

    const buildUsShortsSearchQuery = (topicStr: string, idx: number, refreshMode: boolean): string => {
      const lower = topicStr.trim().toLowerCase();
      const neg =
        '-india -hindi -tamil -telugu -bollywood -bhojpuri -desi -urdu -malayalam -kannada -punjabi -indian';
      const presets: Record<string, string[]> = {
        'tv show clips': [
          'late night tv clip comedy shorts',
          'sitcom tv show funny clip shorts',
          'Friends OR SNL OR Jimmy Fallon OR Conan shorts',
        ],
        'movie scenes': [
          'movieclips best scene shorts',
          'hollywood action comedy movie scene shorts',
          'Movieclips OR Rotten Tomatoes film scene shorts',
        ],
        'comedy clips': [
          'stand up comedy shorts',
          'Comedy Central OR Netflix Is A Joke standup shorts',
          'late night comedy sketch shorts',
        ],
        'anime clips': [
          `crunchyroll anime fight scene shorts ${neg}`,
          `anime best moments english dub shorts ${neg}`,
        ],
        'podcast moments': [
          'podcast funny clip shorts',
          'Joe Rogan OR Theo Von OR podcast highlights shorts',
        ],
        'sports highlights': [
          'NBA OR NFL OR ESPN highlights shorts',
          'sports crazy moments highlights shorts',
        ],
        tech: [
          'MKBHD OR Linus Tech Tips OR JerryRigEverything shorts',
          `smartphone gadget tech review shorts ${neg}`,
        ],
        gaming: [
          `gaming funny moments twitch clip shorts ${neg}`,
          `IGN OR Nintendo OR PlayStation game clip shorts ${neg}`,
        ],
        music: [
          `live music performance concert clip shorts ${neg}`,
          `acoustic cover song studio session shorts ${neg}`,
        ],
      };
      const variants = presets[lower];
      if (variants && variants.length > 0) {
        const pick = refreshMode
          ? variants[Math.floor(Math.random() * variants.length)]
          : variants[idx % variants.length];
        return pick;
      }
      if (/\b(india|indian|hindi|bollywood|tamil|telugu|bhojpuri|punjabi|desi|urdu)\b/i.test(lower)) {
        return `${topicStr} youtube shorts`;
      }
      return `${topicStr} youtube shorts ${neg}`;
    };

    const US_ENGLISH_REGIONS = new Set(['US', 'CA', 'GB', 'AU', 'NZ', 'IE']);
    const BLOCKED_FOREIGN_REGIONS = new Set([
      'IN',
      'PK',
      'BD',
      'LK',
      'NP',
      'ID',
      'MY',
      'PH',
      'VN',
      'TH',
      'KZ',
      'UZ',
      'SA',
      'AE',
      'EG',
      'IQ',
      'MA',
      'DZ',
      'RU',
      'UA',
      'BY',
      'TR',
      'BR',
      'MX',
      'AR',
      'CO',
      'NG',
      'KE',
      'ZA',
    ]);
    const hasNonEnglishTopic = activeTopics.some(
      (t) =>
        /[^\x00-\x7F]/.test(t) ||
        /\b(india|indian|hindi|bollywood|tamil|telugu|bhojpuri|punjabi|marathi|desi|urdu|pakistan|bangladesh|spanish|latino|arabic|russian)\b/i.test(
          t
        )
    );

    if (activePlatforms.includes('tiktok')) {
      tasks.push(
        (async () => {
          type TikWmItem = {
            video_id?: string;
            title?: string;
            region?: string;
            cover?: string;
            origin_cover?: string;
            play?: string;
            hdplay?: string;
            images?: unknown[];
            play_count?: number;
            create_time?: number;
            author?: { nickname?: string; avatar?: string; unique_id?: string };
          };
          const fetchTikWmList = async (regionCode: string, count: number): Promise<TikWmItem[]> => {
            const listRes = await fetch(
              `https://www.tikwm.com/api/feed/list?region=${encodeURIComponent(regionCode)}&count=${count}`,
              {
                headers: {
                  'User-Agent': ytHeaders['User-Agent'],
                  'Accept-Language': 'en-US,en;q=0.9',
                },
                signal: AbortSignal.timeout(7500),
              }
            );
            if (!listRes.ok) return [];
            const rawText = await listRes.text();
            if (!rawText || rawText.trim().startsWith('<')) return [];
            try {
              const parsed = JSON.parse(rawText) as {
                code?: number;
                data?: TikWmItem[] | { videos?: TikWmItem[] };
              };
              if (Array.isArray(parsed?.data)) return parsed.data;
              if (parsed?.data && Array.isArray(parsed.data.videos)) return parsed.data.videos;
              return [];
            } catch {
              return [];
            }
          };

          try {
            const keptVideos: TikWmItem[] = [];
            const seenTikTokIds = new Set<string>();
            const filterAndCollect = (batch: TikWmItem[]) => {
              for (const v of batch) {
                const vidId = String(v?.video_id || '').trim();
                if (!vidId || seenTikTokIds.has(vidId)) continue;
                const candMp4 = String(v.hdplay || v.play || '').trim();
                if (!candMp4 || /\.mp3(\?|$)/i.test(candMp4) || (Array.isArray(v.images) && v.images.length > 0)) {
                  continue;
                }
                const titleText = String(v.title || '').trim();
                const creatorName = String(v.author?.nickname || v.author?.unique_id || '').trim();
                const regionCode = String(v.region || '').trim().toUpperCase();
                if (!hasNonEnglishTopic) {
                  if (regionCode && BLOCKED_FOREIGN_REGIONS.has(regionCode)) continue;
                  if (/[\u0400-\u04FF\u0600-\u06FF\u0900-\u0DFF\u3040-\u30FF\u4E00-\u9FFF]/.test(titleText)) {
                    continue;
                  }
                  if (shouldSkipForeignShortsResult(titleText, creatorName, activeTopics.join(' '))) {
                    continue;
                  }
                  if (regionCode && !US_ENGLISH_REGIONS.has(regionCode) && !/[a-zA-Z]{3,}/.test(titleText)) {
                    continue;
                  }
                }
                seenTikTokIds.add(vidId);
                keptVideos.push(v);
              }
            };

            const usBatch = await fetchTikWmList('US', 30);
            filterAndCollect(usBatch);
            if (keptVideos.length < 12) {
              await new Promise((r) => setTimeout(r, 1150));
              const gbBatch = await fetchTikWmList('GB', 24);
              filterAndCollect(gbBatch);
            }

            if (keptVideos.length === 0) {
              partialWarnings.push(
                'TikTok discovery unavailable from this network (add @handles or URLs directly)'
              );
              return;
            }

            keptVideos.forEach((v, idx) => {
              const vidId = String(v.video_id || '').trim();
              const uniqueId = String(v.author?.unique_id || 'tiktokcreator').trim();
              const creatorName = String(v.author?.nickname || uniqueId).trim();
              const creatorHandle = `@${uniqueId}`;
              const vidUrl = `https://www.tiktok.com/@${uniqueId}/video/${vidId}`;
              const candMp4 = String(v.hdplay || v.play || '').trim();
              const resolvedMp4 = candMp4.startsWith('/') ? `https://www.tikwm.com${candMp4}` : candMp4;
              if (isSafePublicHttpUrl(resolvedMp4)) {
                shortsStreamUrlCache.set(vidUrl, {
                  directUrl: resolvedMp4,
                  expiresAt: Date.now() + 8 * 60 * 1000,
                });
              }
              const rawTitle = String(v.title || '').trim();
              const lowerTitle = rawTitle.toLowerCase();
              const matchedTopic =
                activeTopics.find((t) =>
                  t
                    .toLowerCase()
                    .split(/\s+/)
                    .some((w) => w.length >= 4 && lowerTitle.includes(w))
                ) || activeTopics[idx % activeTopics.length];

              pushItem({
                videoId: vidId,
                title: (rawTitle || `${matchedTopic} TikTok`).slice(0, 140),
                publishedAt: v.create_time
                  ? new Date(v.create_time * 1000).toISOString()
                  : undefined,
                thumbnailUrl: String(v.cover || v.origin_cover || v.author?.avatar || ''),
                url: vidUrl,
                streamUrl: `/api/shorts/stream?url=${encodeURIComponent(vidUrl)}`,
                embedUrl: /^\d+$/.test(vidId)
                  ? `https://www.tiktok.com/embed/v2/${vidId}?autoplay=1`
                  : undefined,
                viewsText: v.play_count ? `${Number(v.play_count).toLocaleString()} plays` : undefined,
                platform: 'tiktok',
                topic: matchedTopic,
                creatorName,
                creatorHandle,
                creatorAvatarUrl: v.author?.avatar || undefined,
                creatorUrl: `https://www.tiktok.com/${creatorHandle}`,
                isDiscovered: true,
              });
            });
          } catch {
            partialWarnings.push('TikTok discovery unavailable right now');
          }
        })()
      );
    }

    for (let topicIdx = 0; topicIdx < activeTopics.length; topicIdx += 1) {
      const topic = activeTopics[topicIdx];
      if (activePlatforms.includes('youtube')) {
        tasks.push(
          (async () => {
            try {
              const queryStr = buildUsShortsSearchQuery(topic, topicIdx, forceRefresh);
              const searchUrl = `https://www.youtube.com/results?search_query=${encodeURIComponent(
                queryStr
              )}&gl=US&hl=en&persist_gl=1&persist_hl=1`;
              const ytRes = await fetch(searchUrl, {
                headers: ytHeaders,
                signal: AbortSignal.timeout(7000),
              });
              if (!ytRes.ok) {
                partialWarnings.push(`YouTube discovery (${ytRes.status})`);
                return;
              }
              const html = await ytRes.text();
              const initialData =
                extractJsonBlock(html, 'var ytInitialData = ') ||
                extractJsonBlock(html, 'window["ytInitialData"] = ');
              if (!initialData) return;

              let ytTopicCount = 0;
              const walkYt = (node: unknown) => {
                if (!node || typeof node !== 'object' || ytTopicCount >= 24) return;
                if (Array.isArray(node)) {
                  for (const el of node) walkYt(el);
                  return;
                }
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                const obj = node as Record<string, any>;

                if (obj.videoRenderer) {
                  const v = obj.videoRenderer;
                  const vidId = String(v?.videoId || '').trim();
                  const navUrl = String(
                    v?.navigationEndpoint?.commandMetadata?.webCommandMetadata?.url || ''
                  );
                  const lenText = String(v?.lengthText?.simpleText || '');
                  const titleText = String(
                    v?.title?.runs?.map((r: { text?: string }) => r.text || '').join('') ||
                      v?.title?.simpleText ||
                      ''
                  ).trim();
                  const snippetText = String(
                    v?.detailedMetadataSnippets?.[0]?.snippetText?.runs
                      ?.map((r: { text?: string }) => r.text || '')
                      .join('') || ''
                  ).trim();
                  const viewsText =
                    v?.shortViewCountText?.simpleText ||
                    v?.viewCountText?.simpleText ||
                    undefined;
                  const viewsNum = parseViewsCount(viewsText);
                  const isShortCandidate =
                    navUrl.includes('/shorts/') ||
                    parseDurationSec(lenText) <= 95 ||
                    /#shorts?\b/i.test(titleText);
                  if (vidId && isShortCandidate) {
                    if (viewsNum !== null && viewsNum < 500) return;
                    const ownerRun = v?.ownerText?.runs?.[0] || v?.longBylineText?.runs?.[0];
                    const creatorName = String(ownerRun?.text || 'YouTube Creator').trim();
                    if (shouldSkipForeignShortsResult(titleText, creatorName, topic, snippetText)) {
                      return;
                    }
                    const browseId = String(
                      ownerRun?.navigationEndpoint?.browseEndpoint?.browseId || ''
                    ).trim();
                    const canonicalBase = String(
                      ownerRun?.navigationEndpoint?.browseEndpoint?.canonicalBaseUrl || ''
                    ).trim();
                    const creatorHandle = canonicalBase.includes('@')
                      ? canonicalBase.slice(canonicalBase.indexOf('@'))
                      : `@${creatorName.replace(/\s+/g, '')}`;
                    const thumbs = v?.thumbnail?.thumbnails || [];
                    let thumbUrl =
                      (Array.isArray(thumbs) && thumbs[thumbs.length - 1]?.url) ||
                      `https://i.ytimg.com/vi/${vidId}/oar2.jpg`;
                    if (thumbUrl.startsWith('//')) thumbUrl = `https:${thumbUrl}`;
                    const avatarThumbs =
                      v?.channelThumbnailSupportedRenderers?.channelThumbnailWithLinkRenderer
                        ?.thumbnail?.thumbnails || [];
                    let avatarUrl =
                      (Array.isArray(avatarThumbs) && avatarThumbs[avatarThumbs.length - 1]?.url) ||
                      '';
                    if (avatarUrl.startsWith('//')) avatarUrl = `https:${avatarUrl}`;

                    pushItem({
                      videoId: vidId,
                      title: titleText || `${topic} Short`,
                      thumbnailUrl: thumbUrl,
                      url: `https://www.youtube.com/shorts/${vidId}`,
                      viewsText,
                      platform: 'youtube',
                      topic,
                      creatorName,
                      creatorHandle,
                      creatorChannelId: browseId || undefined,
                      creatorAvatarUrl: avatarUrl || undefined,
                      creatorUrl: browseId
                        ? `https://www.youtube.com/channel/${browseId}`
                        : `https://www.youtube.com/${creatorHandle}`,
                      isDiscovered: true,
                    });
                    ytTopicCount += 1;
                  }
                } else if (obj.shortsLockupViewModel) {
                  const vm = obj.shortsLockupViewModel;
                  const vidId = String(
                    vm?.onTap?.innertubeCommand?.reelWatchEndpoint?.videoId ||
                      vm?.entityId?.replace(/^shorts-shelf-item-/, '') ||
                      ''
                  ).trim();
                  const shortTitle = String(
                    vm?.overlayMetadata?.primaryText?.content ||
                      vm?.accessibilityText?.split(',')[0] ||
                      `${topic} Short`
                  ).trim();
                  if (shouldSkipForeignShortsResult(shortTitle, '', topic)) return;
                  const viewsText = vm?.overlayMetadata?.secondaryText?.content || undefined;
                  const shelfViewsNum = parseViewsCount(viewsText);
                  if (shelfViewsNum !== null && shelfViewsNum < 500) return;
                  const thumbList = vm?.thumbnail?.sources || [];
                  const thumb =
                    (Array.isArray(thumbList) && thumbList[thumbList.length - 1]?.url) ||
                    (vidId ? `https://i.ytimg.com/vi/${vidId}/oar2.jpg` : '');
                  if (vidId && ytTopicCount < 16) {
                    const slug = shortTitle.replace(/[^a-zA-Z0-9]+/g, '').slice(0, 14) || 'clips';
                    pushItem({
                      videoId: vidId,
                      title: shortTitle,
                      thumbnailUrl: thumb,
                      url: `https://www.youtube.com/shorts/${vidId}`,
                      viewsText,
                      platform: 'youtube',
                      topic,
                      creatorName: `${topic} Shorts`,
                      creatorHandle: `@${slug.toLowerCase()}`,
                      isDiscovered: true,
                    });
                    ytTopicCount += 1;
                  }
                }

                for (const val of Object.values(obj)) {
                  if (val && typeof val === 'object') walkYt(val);
                }
              };
              walkYt(initialData);
            } catch {
              partialWarnings.push(`YouTube timeout for "${topic}"`);
            }
          })()
        );
      }

      if (activePlatforms.includes('reddit')) {
        tasks.push(
          (async () => {
            try {
              const subs = resolveRedditSubredditsForTopic(topic);
              const urls =
                subs.length > 0
                  ? subs.slice(0, 2).map((s) => `https://www.reddit.com/r/${encodeURIComponent(s)}/hot.json?limit=20`)
                  : [`https://www.reddit.com/search.json?q=${encodeURIComponent(topic)}&sort=hot&t=week&limit=25`];

              await Promise.all(
                urls.map(async (redditUrl) => {
                  const rRes = await fetch(redditUrl, {
                    headers: { 'User-Agent': 'OmniGrid/3.0 (Media Server)' },
                    signal: AbortSignal.timeout(6500),
                  });
                  if (!rRes.ok) return;
                  // eslint-disable-next-line @typescript-eslint/no-explicit-any
                  const data = (await rRes.json()) as { data?: { children?: Array<{ data?: any }> } };
                  for (const child of data?.data?.children || []) {
                    const post = child?.data;
                    if (!post || post.over_18) continue;
                    const fallbackUrl =
                      post?.secure_media?.reddit_video?.fallback_url ||
                      post?.media?.reddit_video?.fallback_url ||
                      post?.preview?.reddit_video_preview?.fallback_url ||
                      (typeof post?.url_overridden_by_dest === 'string' &&
                      /\.(mp4|m4v|webm)(\?|$)/i.test(post.url_overridden_by_dest)
                        ? post.url_overridden_by_dest
                        : '');
                    const cleanStream = String(fallbackUrl || '').replace(/&amp;/g, '&').trim();
                    if (!cleanStream || !isSafePublicHttpUrl(cleanStream)) continue;
                    const thumbRaw =
                      post?.preview?.images?.[0]?.source?.url ||
                      (typeof post?.thumbnail === 'string' && post.thumbnail.startsWith('http')
                        ? post.thumbnail
                        : '');
                    const subredditName = String(post.subreddit || 'videos');
                    const authorName = String(post.author || subredditName);
                    pushItem({
                      videoId: String(
                        post.id || crypto.createHash('sha1').update(cleanStream).digest('hex').slice(0, 10)
                      ),
                      title: decodeXmlEntities(String(post.title || `${topic} Clip`)).slice(0, 140),
                      publishedAt: post.created_utc
                        ? new Date(Number(post.created_utc) * 1000).toISOString()
                        : undefined,
                      thumbnailUrl: String(thumbRaw).replace(/&amp;/g, '&'),
                      url: `https://www.reddit.com${post.permalink || ''}`,
                      streamUrl: cleanStream,
                      viewsText:
                        typeof post.score === 'number'
                          ? `${post.score.toLocaleString()} upvotes`
                          : undefined,
                      platform: 'reddit',
                      topic,
                      creatorName: `u/${authorName}`,
                      creatorHandle: `r/${subredditName}`,
                      creatorUrl: `https://www.reddit.com/r/${subredditName}`,
                      isDiscovered: true,
                    });
                  }
                })
              );
            } catch {
              partialWarnings.push(`Reddit discovery unavailable for "${topic}"`);
            }
          })()
        );
      }

      if (activePlatforms.includes('instagram') && topicIdx === 0) {
        tasks.push(
          (async () => {
            try {
              const tagSlug = topic.toLowerCase().replace(/[^a-z0-9]/g, '');
              if (!tagSlug) return;
              const igRes = await fetch(`https://www.instagram.com/explore/tags/${tagSlug}/`, {
                headers: {
                  'User-Agent': ytHeaders['User-Agent'],
                  'Accept-Language': 'en-US,en;q=0.9',
                },
                signal: AbortSignal.timeout(4500),
              });
              if (!igRes.ok) {
                partialWarnings.push(
                  'Instagram public discovery requires login (paste Reel URLs or @handles to add)'
                );
                return;
              }
              const html = await igRes.text();
              let igCount = 0;
              for (const m of html.matchAll(/\/(?:reel|reels)\/([A-Za-z0-9_-]{6,20})/g)) {
                const code = m[1];
                if (!code) continue;
                const reelUrl = `https://www.instagram.com/reel/${code}/`;
                pushItem({
                  videoId: code,
                  title: `#${tagSlug} Reel`,
                  thumbnailUrl: '',
                  url: reelUrl,
                  streamUrl: `/api/shorts/stream?url=${encodeURIComponent(reelUrl)}`,
                  embedUrl: `https://www.instagram.com/reel/${code}/embed/?autoplay=1&muted=1`,
                  platform: 'instagram',
                  topic,
                  creatorName: `#${tagSlug} Reels`,
                  creatorHandle: `@${tagSlug}`,
                  creatorUrl: `https://www.instagram.com/explore/tags/${tagSlug}/`,
                  isDiscovered: true,
                });
                igCount += 1;
                if (igCount >= 8) break;
              }
              if (igCount === 0) {
                partialWarnings.push(
                  'Instagram public discovery requires login (paste Reel URLs or @handles to add)'
                );
              }
            } catch {
              partialWarnings.push(
                'Instagram public discovery requires login (paste Reel URLs or @handles to add)'
              );
            }
          })()
        );
      }
    }

    await Promise.allSettled(tasks);

    // Verify embeddability & enrich creator attribution via YouTube oEmbed (force-streams via yt-dlp when blocked, else drops unplayable clips)
    const ytDlpCap = await resolveShortsYtDlp();
    const ytDlpAvailable = Boolean(ytDlpCap.bin);
    const ytVerified = await enrichAndFilterYouTubeShorts(
      collected.filter((it) => it.platform === 'youtube'),
      ytDlpAvailable,
      true
    );
    const nonYtCollected = collected.filter((it) => it.platform !== 'youtube');

    const shuffleArr = <T,>(list: T[]): T[] => {
      const arr = [...list];
      for (let i = arr.length - 1; i > 0; i -= 1) {
        const j = Math.floor(Math.random() * (i + 1));
        const tmp = arr[i];
        arr[i] = arr[j];
        arr[j] = tmp;
      }
      return arr;
    };

    // Cap YouTube when non-YouTube clips are present and interleave evenly (TikTok/Reddit first alongside YouTube)
    const ytCap = nonYtCollected.length > 0 ? Math.min(36, Math.max(20, nonYtCollected.length * 2)) : 50;
    const ytQueue = shuffleArr(ytVerified).slice(0, ytCap);
    const tiktokQueue = shuffleArr(nonYtCollected.filter((it) => it.platform === 'tiktok'));
    const redditQueue = shuffleArr(nonYtCollected.filter((it) => it.platform === 'reddit'));
    const igQueue = shuffleArr(nonYtCollected.filter((it) => it.platform === 'instagram'));

    const interleaved: DiscoveredShortServerItem[] = [];
    while (
      interleaved.length < 90 &&
      (tiktokQueue.length > 0 || redditQueue.length > 0 || igQueue.length > 0 || ytQueue.length > 0)
    ) {
      const tt1 = tiktokQueue.shift();
      if (tt1) interleaved.push(tt1);
      const yt1 = ytQueue.shift();
      if (yt1) interleaved.push(yt1);
      const rd1 = redditQueue.shift();
      if (rd1) interleaved.push(rd1);
      const tt2 = tiktokQueue.shift();
      if (tt2) interleaved.push(tt2);
      const ig1 = igQueue.shift();
      if (ig1) interleaved.push(ig1);
      const yt2 = ytQueue.shift();
      if (yt2) interleaved.push(yt2);
    }

    const payload = {
      ok: true,
      topics: activeTopics,
      platforms: activePlatforms,
      items: interleaved,
      sourcesUsed: Array.from(sourcesUsedSet),
      partialWarnings: Array.from(new Set(partialWarnings)),
      ytDlpAvailable,
      updatedAt: new Date().toISOString(),
    };

    if (interleaved.length > 0) {
      ytChannelCache.set(cacheKey, { expiresAt: Date.now() + 4 * 60 * 1000, payload });
    }
    res.json(payload);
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
      } else if (!line.startsWith('#')) {
        const cleanUrl = line.split('|')[0].trim();
        if (isValidHttpUrl(cleanUrl)) {
          const meta = pendingMeta || {
            name: `Channel ${channels.length + 1}`,
            group: 'General',
          };
          channels.push({
            id: `livetv_${channels.length}_${Buffer.from(cleanUrl).toString('base64url').slice(0, 12)}`,
            number: meta.number,
            name: meta.name,
            logo: meta.logo,
            group: meta.group,
            tvgId: meta.tvgId,
            url: cleanUrl,
          });
          pendingMeta = null;
        }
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

  const LIVE_TV_HEADERS = {
    'User-Agent':
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
    Accept: '*/*',
  };

  function rewriteLiveTvM3u8(text: string, baseUrl: string): string {
    return text
      .split(/\r?\n/)
      .map((line) => {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#')) {
          return line.replace(/URI="([^"]+)"/g, (_m, uri) => {
            try {
              const abs = new URL(uri, baseUrl).toString();
              return `URI="/api/livetv/proxy?url=${encodeURIComponent(abs)}"`;
            } catch {
              return `URI="${uri}"`;
            }
          });
        }
        try {
          const abs = new URL(trimmed, baseUrl).toString();
          return `/api/livetv/proxy?url=${encodeURIComponent(abs)}`;
        } catch {
          return line;
        }
      })
      .join('\n');
  }

  // Live TV HLS / IPTV Stream Proxy (streams raw TS without buffering, sniffs mislabeled m3u8 playlists, rewrites relative URLs)
  app.get('/api/livetv/proxy', async (req: Request, res: Response) => {
    const target = String(req.query.url || '').trim();
    if (!target || !isValidHttpUrl(target)) {
      res.status(400).json({ error: 'Valid stream url required' });
      return;
    }

    const controller = new AbortController();
    req.on('close', () => controller.abort());

    try {
      const upstreamHeaders: Record<string, string> = { ...LIVE_TV_HEADERS };
      if (typeof req.headers.range === 'string' && req.headers.range) {
        upstreamHeaders.Range = req.headers.range;
      }

      const upstream = await fetch(target, {
        headers: upstreamHeaders,
        redirect: 'follow',
        signal: controller.signal,
      });
      if ((!upstream.ok && upstream.status !== 206) || !upstream.body) {
        res.status(upstream.ok ? 502 : upstream.status).end();
        return;
      }

      const contentType = (upstream.headers.get('content-type') || 'application/octet-stream').toLowerCase();
      const base = upstream.url || target;
      let pathname = '';
      try {
        pathname = new URL(base).pathname.toLowerCase();
      } catch {
        pathname = base.toLowerCase().split('?')[0];
      }

      const isExplicitPlaylist =
        pathname.endsWith('.m3u8') ||
        pathname.endsWith('.m3u') ||
        contentType.includes('mpegurl') ||
        contentType.includes('x-mpegurl');
      const isExplicitMediaSegment =
        pathname.endsWith('.ts') ||
        pathname.endsWith('.aac') ||
        pathname.endsWith('.m4s') ||
        pathname.endsWith('.mp4') ||
        contentType.includes('mp2t') ||
        contentType.startsWith('video/') ||
        contentType.startsWith('audio/');

      if (isExplicitPlaylist) {
        const text = (await upstream.text()).replace(/^\uFEFF/, '');
        res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
        res.setHeader('Cache-Control', 'no-store');
        res.send(rewriteLiveTvM3u8(text, base));
        return;
      }

      const forwardMediaHeaders = () => {
        res.status(upstream.status === 206 ? 206 : 200);
        res.setHeader('Content-Type', contentType);
        res.setHeader('Cache-Control', 'no-store');
        const acceptRanges = upstream.headers.get('accept-ranges');
        const contentRange = upstream.headers.get('content-range');
        const contentLength = upstream.headers.get('content-length');
        res.setHeader('Accept-Ranges', acceptRanges || 'bytes');
        if (contentRange) res.setHeader('Content-Range', contentRange);
        if (contentLength) res.setHeader('Content-Length', contentLength);
      };

      if (isExplicitMediaSegment) {
        forwardMediaHeaders();
        const nodeStream = Readable.fromWeb(
          upstream.body as unknown as import('stream/web').ReadableStream
        );
        nodeStream.on('error', () => {
          if (!res.headersSent) res.status(502).end();
          else res.end();
        });
        nodeStream.pipe(res);
        return;
      }

      // Sniff first chunk for mislabeled #EXTM3U playlists (e.g. text/plain or octet-stream) without hanging on continuous TS feeds
      const reader = upstream.body.getReader();
      const first = await reader.read();
      if (first.done) {
        res.end();
        return;
      }

      const firstChunk = Buffer.from(first.value);
      const headText = firstChunk
        .toString('utf8', 0, Math.min(firstChunk.length, 128))
        .replace(/^\uFEFF/, '')
        .trimStart();
      if (headText.startsWith('#EXTM3U')) {
        const chunks: Buffer[] = [firstChunk];
        let totalBytes = firstChunk.length;
        while (totalBytes < 2 * 1024 * 1024) {
          const next = await reader.read();
          if (next.done) break;
          const buf = Buffer.from(next.value);
          chunks.push(buf);
          totalBytes += buf.length;
        }
        const fullText = Buffer.concat(chunks).toString('utf8').replace(/^\uFEFF/, '');
        res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
        res.setHeader('Cache-Control', 'no-store');
        res.send(rewriteLiveTvM3u8(fullText, base));
        return;
      }

      forwardMediaHeaders();
      res.write(firstChunk);
      const pump = async () => {
        try {
          while (true) {
            const next = await reader.read();
            if (next.done) break;
            if (!res.writableEnded) res.write(Buffer.from(next.value));
          }
        } catch {
          // Upstream closed or client disconnected
        } finally {
          if (!res.writableEnded) res.end();
        }
      };
      void pump();
    } catch {
      if (!res.headersSent) res.status(502).end();
    }
  });

  // ---------------------------------------------------------------------------
  // OmniGrid Server-Side Config, Metadata Engine, FFmpeg Transcoding & Plugins
  // ---------------------------------------------------------------------------
  interface TranscodingConfig {
    enabled: boolean;
    ffmpegPath: string;
    ffprobePath: string;
    hwAccel: 'none' | 'vaapi' | 'amf' | 'nvenc' | 'qsv' | 'videotoolbox';
    defaultQuality: 'direct' | 'remux' | 'original' | '1080p' | '720p' | '480p';
    preset: 'ultrafast' | 'superfast' | 'veryfast' | 'fast' | 'medium';
    audioBitrate: '128k' | '192k' | '256k' | '320k';
    autoTranscodeUnsupported: boolean;
  }

  interface PluginConfig {
    id: string;
    name: string;
    version: string;
    author: string;
    category: 'metadata' | 'lyrics' | 'subtitles' | 'transcoder' | 'webhook';
    description: string;
    enabled: boolean;
    builtIn?: boolean;
    supports?: string[];
    apiKey?: string;
    endpointUrl?: string;
  }

  interface ServerRadioStation {
    id: string;
    name: string;
    url: string;
    favicon?: string;
    country?: string;
    tags?: string;
    bitrate?: number;
    codec?: string;
    isCustom?: boolean;
  }

  type LibraryVisibilityMode = 'auto' | 'enabled' | 'disabled';
  type CustomLibraryKind =
    | 'movies'
    | 'tv'
    | 'youtube'
    | 'shorts'
    | 'music'
    | 'comics'
    | 'books'
    | 'audiobooks'
    | 'mixed';

  interface CustomLibraryConfig {
    id: string;
    name: string;
    kind: CustomLibraryKind;
    dirs: string[];
    enabled: boolean;
    visibility?: LibraryVisibilityMode;
    accentColor?: string;
  }

  interface ServerDirectoryConfig {
    moviesDir: string;
    tvDir: string;
    youtubeDir: string;
    galleryDir?: string;
    musicDir: string;
    comicsDir: string;
    booksDir: string;
    audiobooksDir: string;
    moviesDirs?: string[];
    tvDirs?: string[];
    youtubeDirs?: string[];
    galleryDirs?: string[];
    musicDirs?: string[];
    comicsDirs?: string[];
    booksDirs?: string[];
    audiobooksDirs?: string[];
    libraryStates?: Record<string, LibraryVisibilityMode>;
    customLibraries?: CustomLibraryConfig[];
    liveTvM3uUrl: string;
    liveTvEpgUrl: string;
    bridgeUrl?: string;
    bridgeToken?: string;
    bridgeSettings?: {
      serverUrl?: string;
      token?: string;
      useRelay?: boolean;
      autoConnect?: boolean;
      radioPollIntervalSec?: number;
      youtubeFolderName?: string;
    };
    clientPreferences?: {
      themePreset?: string;
      uiDensity?: string;
      biasLighting?: boolean;
      hoverPreviews?: boolean;
      screensaverMinutes?: number;
      tvMode?: boolean;
      notificationsEnabled?: boolean;
    };
    ytFolderChannelOverrides?: Record<string, string>;
    ytVideoChannelOverrides?: Record<string, string>;
    transcoding?: TranscodingConfig;
    plugins?: PluginConfig[];
    radioStations?: ServerRadioStation[];
    hiddenRadioIds?: string[];
    radioOverrides?: Record<string, Partial<ServerRadioStation>>;
  }

  interface MetadataRecord {
    cacheKey: string;
    title: string;
    seriesName?: string;
    tmdbId?: number;
    tvmazeId?: number;
    episodeStillUrl?: string;
    episodeTitle?: string;
    episodeOverview?: string;
    year?: string | number;
    artist?: string;
    album?: string;
    overview?: string;
    tagline?: string;
    runtimeMin?: number;
    cast?: string[];
    genres?: string[];
    rating?: string;
    posterUrl?: string;
    backdropUrl?: string;
    logoUrl?: string;
    collectionName?: string;
    trailerKey?: string;
    trailerUrl?: string;
    width?: number;
    height?: number;
    aspectRatio?: number;
    isShort?: boolean;
    provider: string;
    updatedAt: number;
  }

  interface ActiveStreamSession {
    id: string;
    title: string;
    mode: 'Direct Play' | 'Direct Stream' | 'Transcode' | 'Bridge Proxy';
    quality: string;
    clientIp: string;
    startedAt: number;
    kill?: () => void;
  }

  interface IndexedServerFile {
    id: string;
    filePath: string;
    libraryKey: string;
    kind: 'cinema' | 'music' | 'book' | 'audiobook';
    title: string;
    seriesName?: string;
    seasonNumber?: number;
    episodeNumber?: number;
    episodeTitle?: string;
    artist?: string;
    albumArtist?: string;
    album?: string;
    albumSort?: string;
    trackNumber?: number;
    trackTotal?: number;
    discNumber?: number;
    discTotal?: number;
    releaseType?: 'album' | 'single' | 'ep' | 'compilation' | 'live' | 'soundtrack' | 'remix' | 'other';
    releaseTypesRaw?: string[];
    releaseStatus?: string;
    isCompilation?: boolean;
    releaseTypeSource?: 'tag' | 'inferred';
    durationSec?: number;
    year?: string | number;
    overview?: string;
    tagline?: string;
    runtimeMin?: number;
    cast?: string[];
    genres?: string[];
    rating?: string;
    artworkPath?: string;
    exactArtworkPath?: string;
    thumbPath?: string;
    backdropPath?: string;
    logoPath?: string;
    posterUrl?: string;
    episodeStillUrl?: string;
    backdropUrl?: string;
    logoUrl?: string;
    manualPoster?: boolean;
    manualBackdrop?: boolean;
    manualLogo?: boolean;
    subtitlePath?: string;
    lyricsPath?: string;
    extension: string;
    isShort?: boolean;
    aspectRatio?: number;
    mediaType?: 'video' | 'image';
    creatorHandle?: string;
    creatorChannelId?: string;
    creatorUrl?: string;
    creatorPlatform?: string;
    collectionName?: string;
    trailerKey?: string;
    trailerUrl?: string;
    hasEmbeddedCover?: boolean;
    mtimeMs?: number;
    sizeBytes?: number;
  }

  const DEFAULT_TRANSCODING_CONFIG: TranscodingConfig = {
    enabled: true,
    ffmpegPath: (process.env.FFMPEG_PATH || '').trim(),
    ffprobePath: (process.env.FFPROBE_PATH || '').trim(),
    hwAccel: 'none',
    defaultQuality: 'direct',
    preset: 'veryfast',
    audioBitrate: '192k',
    autoTranscodeUnsupported: true,
  };

  const DEFAULT_PLUGINS: PluginConfig[] = [
    {
      id: 'embedded-tags',
      name: 'Embedded Tag & NFO Reader',
      version: '3.0.0',
      author: 'OmniGrid Core',
      category: 'metadata',
      description: 'Reads ID3, FLAC, MP4/M4B tags, embedded album art, and Kodi/Jellyfin .nfo XML files.',
      enabled: true,
      builtIn: true,
      supports: ['movies', 'tv', 'music', 'audiobooks'],
    },
    {
      id: 'itunes-media',
      name: 'Apple iTunes Film & Music Lookup',
      version: '3.0.0',
      author: 'OmniGrid Core',
      category: 'metadata',
      description: 'Zero-key artwork, posters, release years, and overviews for movies and music tracks/albums.',
      enabled: true,
      builtIn: true,
      supports: ['movies', 'music', 'audiobooks'],
    },
    {
      id: 'tvmaze-shows',
      name: 'TVMaze Series & Episode Guide',
      version: '3.0.0',
      author: 'OmniGrid Core',
      category: 'metadata',
      description: 'Zero-key TV show posters, series descriptions, ratings, and genre metadata.',
      enabled: true,
      builtIn: true,
      supports: ['tv'],
    },
    {
      id: 'musicbrainz-cover',
      name: 'MusicBrainz & Cover Art Archive',
      version: '3.0.0',
      author: 'OmniGrid Core',
      category: 'metadata',
      description: 'Fallback album cover art and release matching via MusicBrainz & Cover Art Archive.',
      enabled: true,
      builtIn: true,
      supports: ['music'],
    },
    {
      id: 'openlibrary-books',
      name: 'Open Library Books & Comics',
      version: '3.0.0',
      author: 'OmniGrid Core',
      category: 'metadata',
      description: 'Zero-key book covers, comic artwork, authors, and descriptions via Open Library.',
      enabled: true,
      builtIn: true,
      supports: ['books', 'comics'],
    },
    {
      id: 'tmdb-movies',
      name: 'TMDB (The Movie Database)',
      version: '3.0.0',
      author: 'OmniGrid Core',
      category: 'metadata',
      description: 'High-resolution cinema posters, backdrops, transparent logos, cast & ratings (optional TMDB API Key).',
      enabled: true,
      builtIn: true,
      supports: ['movies', 'tv'],
      apiKey: (process.env.TMDB_API_KEY || '').trim(),
    },
    {
      id: 'fanart-tv',
      name: 'Fanart.tv HD Logos & Backdrops',
      version: '3.0.0',
      author: 'OmniGrid Core',
      category: 'metadata',
      description: 'Transparent HD movie/TV clearlogos and wide landscape fanart backdrops (optional Fanart.tv API Key).',
      enabled: true,
      builtIn: true,
      supports: ['movies', 'tv', 'music'],
      apiKey: (process.env.FANART_API_KEY || '').trim(),
    },
    {
      id: 'omdb-ratings',
      name: 'OMDb / IMDb Metadata',
      version: '3.0.0',
      author: 'OmniGrid Core',
      category: 'metadata',
      description: 'IMDb posters and scores using an optional OMDb API key.',
      enabled: false,
      builtIn: true,
      supports: ['movies', 'tv'],
      apiKey: (process.env.OMDB_API_KEY || '').trim(),
    },
    {
      id: 'anilist-anime',
      name: 'AniList Anime Metadata',
      version: '3.0.0',
      author: 'OmniGrid Core',
      category: 'metadata',
      description: 'Anime series posters, banners, and synopses from AniList GraphQL.',
      enabled: true,
      builtIn: true,
      supports: ['tv', 'movies', 'comics'],
    },
    {
      id: 'lrclib-lyrics',
      name: 'LRCLIB Synced Lyrics',
      version: '3.0.0',
      author: 'OmniGrid Core',
      category: 'lyrics',
      description: 'Fetches time-synced .lrc and plain lyrics automatically from LRCLIB (lrclib.net) & embedded audio tags.',
      enabled: true,
      builtIn: true,
      supports: ['music'],
      endpointUrl: 'https://lrclib.net/api',
    },
    {
      id: 'opensubtitles',
      name: 'OpenSubtitles Search & Download',
      version: '3.0.0',
      author: 'OmniGrid Core',
      category: 'subtitles',
      description: 'Search and download .srt/.vtt subtitles alongside movies and episodes (optional OpenSubtitles API Key for higher quota).',
      enabled: true,
      builtIn: true,
      supports: ['movies', 'tv'],
      apiKey: (process.env.OPENSUBTITLES_API_KEY || '').trim(),
    },
  ];

  function resolvePersistentDataDir(): string {
    const candidates = [
      (process.env.OMNIGRID_DATA_DIR || '').trim(),
      process.platform === 'win32'
        ? path.join(
            process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'),
            'OmniGrid'
          )
        : path.join(os.homedir(), '.omnigrid'),
      __dirname,
      path.join(os.tmpdir(), 'omnigrid'),
    ].filter(Boolean);

    for (const dir of candidates) {
      try {
        fs.mkdirSync(dir, { recursive: true });
        fs.accessSync(dir, fs.constants.W_OK);
        return dir;
      } catch {
        // Try next writable location
      }
    }
    return __dirname;
  }

  function writeJsonAtomic(filePath: string, data: unknown, backupPath?: string): void {
    const dir = path.dirname(filePath);
    fs.mkdirSync(dir, { recursive: true });
    if (backupPath && fs.existsSync(filePath)) {
      try {
        const existingRaw = fs.readFileSync(filePath, 'utf8');
        JSON.parse(existingRaw);
        const tmpBak = `${backupPath}.tmp.${process.pid}`;
        fs.writeFileSync(tmpBak, existingRaw, 'utf8');
        fs.renameSync(tmpBak, backupPath);
      } catch {
        // Ignore invalid existing file when creating backup
      }
    }
    const serialized = JSON.stringify(data, null, 2);
    const tmpPath = `${filePath}.tmp.${process.pid}.${Date.now()}`;
    fs.writeFileSync(tmpPath, serialized, 'utf8');
    fs.renameSync(tmpPath, filePath);
  }

  const DATA_DIR = resolvePersistentDataDir();
  const CONFIG_FILE_PATH = path.join(DATA_DIR, 'omnigrid-config.json');
  const CONFIG_BACKUP_PATH = path.join(DATA_DIR, 'omnigrid-config.json.bak');
  const CREDENTIALS_BACKUP_PATH = path.join(DATA_DIR, 'omnigrid-secrets.json');
  const METADATA_CACHE_PATH = path.join(DATA_DIR, 'metadata-cache.json');
  const LYRICS_CACHE_PATH = path.join(DATA_DIR, 'lyrics-cache.json');
  const AUDIO_TAG_CACHE_PATH = path.join(DATA_DIR, 'audio-tag-cache.json');
  const SERVER_CATALOG_CACHE_PATH = path.join(DATA_DIR, 'server-catalog-cache.json');
  const SERVER_INDEX_CACHE_PATH = path.join(DATA_DIR, 'server-index-cache.json');
  const THUMBS_DIR = path.join(DATA_DIR, 'thumbs');
  const COVERS_DIR = path.join(DATA_DIR, 'covers');
  try {
    fs.mkdirSync(THUMBS_DIR, { recursive: true });
    fs.mkdirSync(COVERS_DIR, { recursive: true });
  } catch {
    // Non-fatal if thumbs/covers dir created later
  }

  function migrateLegacyDataFiles(): void {
    const legacyConfigCandidates = [
      path.resolve(__dirname, 'omnigrid-config.json'),
      path.resolve(process.cwd(), 'omnigrid-config.json'),
    ];
    if (!fs.existsSync(CONFIG_FILE_PATH)) {
      for (const candidate of legacyConfigCandidates) {
        if (candidate === CONFIG_FILE_PATH || !fs.existsSync(candidate)) continue;
        try {
          const raw = fs.readFileSync(candidate, 'utf8');
          const parsed = JSON.parse(raw) as unknown;
          if (parsed && typeof parsed === 'object') {
            writeJsonAtomic(CONFIG_FILE_PATH, parsed, CONFIG_BACKUP_PATH);
            console.log(`[OmniGrid] Migrated config from ${candidate} to ${CONFIG_FILE_PATH}`);
            break;
          }
        } catch {
          // Ignore invalid legacy config
        }
      }
    }

    const legacyCacheCandidates = [
      path.resolve(__dirname, 'metadata-cache.json'),
      path.resolve(process.cwd(), 'metadata-cache.json'),
    ];
    if (!fs.existsSync(METADATA_CACHE_PATH)) {
      for (const candidate of legacyCacheCandidates) {
        if (candidate === METADATA_CACHE_PATH || !fs.existsSync(candidate)) continue;
        try {
          const raw = fs.readFileSync(candidate, 'utf8');
          const parsed = JSON.parse(raw) as unknown;
          if (parsed && typeof parsed === 'object') {
            writeJsonAtomic(METADATA_CACHE_PATH, parsed);
            break;
          }
        } catch {
          // Ignore invalid legacy cache
        }
      }
    }
  }
  migrateLegacyDataFiles();
  console.log(`[OmniGrid] Persistent config path: ${CONFIG_FILE_PATH}`);

  const serverFileIndex = new Map<string, IndexedServerFile>();
  const activeStreamSessions = new Map<string, ActiveStreamSession>();
  const metadataCache = new Map<string, MetadataRecord>();
  const pendingMetadataFetches = new Map<string, Promise<MetadataRecord | null>>();

  function loadMetadataCacheFromDisk() {
    try {
      if (fs.existsSync(METADATA_CACHE_PATH)) {
        const raw = fs.readFileSync(METADATA_CACHE_PATH, 'utf8');
        const parsed = JSON.parse(raw) as Record<string, MetadataRecord>;
        for (const [k, v] of Object.entries(parsed)) {
          if (v && v.cacheKey) metadataCache.set(k, v);
        }
      }
    } catch {
      // Ignore corrupt cache
    }
  }
  loadMetadataCacheFromDisk();

  let cachedServerCatalog: any | null = null;
  function loadPersistedServerMediaSnapshot() {
    try {
      if (fs.existsSync(SERVER_INDEX_CACHE_PATH)) {
        const rawIdx = fs.readFileSync(SERVER_INDEX_CACHE_PATH, 'utf8');
        const entries = JSON.parse(rawIdx) as IndexedServerFile[];
        if (Array.isArray(entries)) {
          for (const entry of entries) {
            if (entry && entry.id && entry.filePath) {
              serverFileIndex.set(entry.id, entry);
            }
          }
        }
      }
    } catch {
      // Ignore corrupt index snapshot
    }
    try {
      if (fs.existsSync(SERVER_CATALOG_CACHE_PATH)) {
        const rawCat = fs.readFileSync(SERVER_CATALOG_CACHE_PATH, 'utf8');
        const parsedCat = JSON.parse(rawCat) as {
          counts?: Record<string, number>;
          releaseTypeSchemaVersion?: number;
        };
        if (
          parsedCat &&
          parsedCat.counts &&
          typeof parsedCat.counts === 'object' &&
          (parsedCat.releaseTypeSchemaVersion === 2 || !(Number(parsedCat.counts.music || 0) > 0))
        ) {
          cachedServerCatalog = parsedCat;
        }
      }
    } catch {
      // Ignore corrupt catalog snapshot
    }
  }
  loadPersistedServerMediaSnapshot();

  function persistServerMediaSnapshot(catalogPayload: any) {
    cachedServerCatalog = catalogPayload;
    try {
      writeJsonAtomic(SERVER_CATALOG_CACHE_PATH, catalogPayload);
      writeJsonAtomic(SERVER_INDEX_CACHE_PATH, Array.from(serverFileIndex.values()));
    } catch {
      // Ignore transient snapshot write errors
    }
  }

  let saveCacheTimer: NodeJS.Timeout | null = null;
  function scheduleSaveMetadataCache() {
    if (saveCacheTimer) return;
    saveCacheTimer = setTimeout(() => {
      saveCacheTimer = null;
      try {
        const obj: Record<string, MetadataRecord> = {};
        for (const [k, v] of metadataCache.entries()) {
          obj[k] = v;
        }
        writeJsonAtomic(METADATA_CACHE_PATH, obj);
      } catch {
        // Ignore write error
      }
    }, 800);
  }

  type ServerMusicReleaseType =
    | 'album'
    | 'single'
    | 'ep'
    | 'compilation'
    | 'live'
    | 'soundtrack'
    | 'remix'
    | 'other';

  const AUDIO_TAG_SCHEMA_VERSION = 2;

  function classifyServerReleaseTokens(
    rawValues: string[],
    isCompilation?: boolean
  ): ServerMusicReleaseType | undefined {
    const tokens = rawValues
      .flatMap((v) => String(v || '').split(/[;,/|]+/))
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    if (tokens.some((t) => /\b(soundtrack|ost|score)\b/.test(t))) return 'soundtrack';
    if (tokens.some((t) => /\blive\b/.test(t))) return 'live';
    if (tokens.some((t) => /\bremix(es)?\b/.test(t))) return 'remix';
    if (tokens.some((t) => /\bcompilation\b/.test(t))) return 'compilation';
    if (tokens.some((t) => /^ep$|\bextended\s*play\b|\bep\b/.test(t))) return 'ep';
    if (tokens.some((t) => /\bsingle\b/.test(t))) return 'single';
    if (tokens.some((t) => /\b(mixtape|dj-mix|dj mix|broadcast|demo|spokenword|interview|audiobook|other)\b/.test(t))) {
      return 'other';
    }
    if (tokens.some((t) => /\b(album|lp)\b/.test(t))) return 'album';
    if (isCompilation) return 'compilation';
    return undefined;
  }

  function extractServerReleaseTags(meta: {
    common?: {
      releaseType?: string[];
      releaseStatus?: string;
      compilation?: boolean;
      trackTotal?: number;
      discTotal?: number;
    };
    native?: Record<string, Array<{ id?: string; value?: unknown }>>;
  }): {
    releaseType?: ServerMusicReleaseType;
    releaseTypesRaw?: string[];
    releaseStatus?: string;
    isCompilation?: boolean;
    releaseTypeSource?: 'tag';
    nativeReleaseTags: Array<{ format: string; id: string; value: string }>;
  } {
    const rawSet = new Map<string, string>();
    const nativeReleaseTags: Array<{ format: string; id: string; value: string }> = [];
    const addRaw = (val: unknown) => {
      if (Array.isArray(val)) {
        val.forEach(addRaw);
        return;
      }
      if (val && typeof val === 'object' && 'text' in (val as Record<string, unknown>)) {
        addRaw((val as { text?: unknown }).text);
        return;
      }
      const str = typeof val === 'string' ? val.trim() : typeof val === 'number' ? String(val) : '';
      if (!str) return;
      for (const part of str.split(/[;,/|]+/)) {
        const clean = part.trim();
        if (clean && !rawSet.has(clean.toLowerCase())) {
          rawSet.set(clean.toLowerCase(), clean);
        }
      }
    };

    if (Array.isArray(meta.common?.releaseType)) {
      addRaw(meta.common.releaseType);
    }

    let isCompilation = meta.common?.compilation === true ? true : undefined;
    if (meta.native && typeof meta.native === 'object') {
      for (const [format, tagList] of Object.entries(meta.native)) {
        if (!Array.isArray(tagList)) continue;
        for (const tag of tagList) {
          const id = String(tag?.id || '').trim();
          if (!id) continue;
          const isRelTag =
            /^(?:TXXX:(?:MusicBrainz Album Type|RELEASETYPE|RELEASE\s*TYPE|ALBUMTYPE|ALBUM\s*TYPE)|RELEASETYPE|RELEASE\s*TYPE|MUSICBRAINZ_ALBUMTYPE|MusicBrainz\/Album Type|----:com\.apple\.iTunes:MusicBrainz Album Type|ALBUMTYPE)$/i.test(
              id
            );
          const isCompTag = /^(?:TCMP|cpil|COMPILATION)$/i.test(id);
          const isRelStatusOrOther = /release.?status|musicbrainz|tcmp|cpil|compilation|album.?type|release.?type/i.test(id);
          if (isRelTag) {
            addRaw(tag.value);
          }
          if (isCompTag) {
            const strVal = String(tag.value ?? '').trim().toLowerCase();
            if (tag.value === true || tag.value === 1 || strVal === '1' || strVal === 'true') {
              isCompilation = true;
            }
          }
          if (isRelTag || isCompTag || isRelStatusOrOther) {
            const displayVal =
              typeof tag.value === 'string' || typeof tag.value === 'number' || typeof tag.value === 'boolean'
                ? String(tag.value)
                : tag.value && typeof tag.value === 'object' && 'text' in (tag.value as Record<string, unknown>)
                  ? String((tag.value as { text?: unknown }).text ?? '')
                  : JSON.stringify(tag.value);
            if (displayVal) {
              nativeReleaseTags.push({ format, id, value: displayVal.slice(0, 200) });
            }
          }
        }
      }
    }

    const releaseTypesRaw = Array.from(rawSet.values());
    const releaseStatus = meta.common?.releaseStatus?.trim() || undefined;
    const taggedType = classifyServerReleaseTokens(releaseTypesRaw, isCompilation);

    return {
      releaseType: taggedType,
      releaseTypesRaw: releaseTypesRaw.length > 0 ? releaseTypesRaw : undefined,
      releaseStatus,
      isCompilation,
      releaseTypeSource: taggedType ? 'tag' : undefined,
      nativeReleaseTags,
    };
  }

  function inferServerReleaseType(input: {
    album?: string;
    albumArtist?: string;
    relativePath?: string;
    trackNumber?: number;
    trackTotal?: number;
    discTotal?: number;
    isCompilation?: boolean;
  }): ServerMusicReleaseType | undefined {
    const album = (input.album || '').trim();
    const albumLower = album.toLowerCase();
    const relLower = (input.relativePath || '').replace(/\\/g, '/').toLowerCase();
    const artistLower = (input.albumArtist || '').trim().toLowerCase();

    if (
      input.isCompilation ||
      artistLower === 'various artists' ||
      /\b(greatest hits|best of|anthology|compilation|complete collection)\b/i.test(album)
    ) {
      return 'compilation';
    }
    if (/\b(soundtrack|original score|ost)\b/i.test(album) || /\/(?:soundtracks?|ost)\//.test(relLower)) {
      return 'soundtrack';
    }
    if (/\b(live at|live in|live from|unplugged)\b|[\[(]live[\])]|\s[-–]\s*live\b/i.test(album) || /\/live\//.test(relLower)) {
      return 'live';
    }
    if (/[\[(]remix(?:es)?[\])]|\bremixes\b/i.test(album) || /\/remixes?\//.test(relLower)) {
      return 'remix';
    }
    if (
      albumLower === 'single' ||
      albumLower === 'singles' ||
      /[\[(]single[\])]|\s[-–]\s*single\b/i.test(album) ||
      /\/singles?\//.test(relLower)
    ) {
      return 'single';
    }
    if (albumLower === 'ep' || /[\[(]ep[\])]|\s[-–]\s*ep\b|\bep$/i.test(album) || /\/eps?\//.test(relLower)) {
      return 'ep';
    }
    if (typeof input.discTotal === 'number' && input.discTotal >= 2) return 'album';
    if (typeof input.trackTotal === 'number' && input.trackTotal > 0) {
      if (input.trackTotal <= 2) return 'single';
      if (input.trackTotal <= 6) return 'ep';
      return 'album';
    }
    if (typeof input.trackNumber === 'number' && input.trackNumber >= 7) return 'album';
    return undefined;
  }

  interface CachedAudioTag {
    tagSchemaVersion?: number;
    title?: string;
    artist?: string;
    albumArtist?: string;
    album?: string;
    albumSort?: string;
    trackNumber?: number;
    trackTotal?: number;
    discNumber?: number;
    discTotal?: number;
    releaseType?: ServerMusicReleaseType;
    releaseTypesRaw?: string[];
    releaseStatus?: string;
    isCompilation?: boolean;
    releaseTypeSource?: 'tag';
    durationSec?: number;
    year?: string | number;
    genres?: string[];
    hasEmbeddedCover?: boolean;
  }

  const audioTagCache = new Map<string, CachedAudioTag>();
  function loadAudioTagCacheFromDisk() {
    try {
      if (fs.existsSync(AUDIO_TAG_CACHE_PATH)) {
        const raw = fs.readFileSync(AUDIO_TAG_CACHE_PATH, 'utf8');
        const parsed = JSON.parse(raw) as Record<string, CachedAudioTag>;
        if (parsed && typeof parsed === 'object') {
          for (const [k, v] of Object.entries(parsed)) {
            if (v && typeof v === 'object') audioTagCache.set(k, v);
          }
        }
      }
    } catch {
      // Ignore corrupt audio tag cache
    }
  }
  loadAudioTagCacheFromDisk();

  let saveAudioTagCacheTimer: NodeJS.Timeout | null = null;
  function scheduleSaveAudioTagCache() {
    if (saveAudioTagCacheTimer) return;
    saveAudioTagCacheTimer = setTimeout(() => {
      saveAudioTagCacheTimer = null;
      try {
        const obj: Record<string, CachedAudioTag> = {};
        let count = 0;
        for (const [k, v] of audioTagCache.entries()) {
          obj[k] = v;
          count++;
          if (count >= 120000) break;
        }
        writeJsonAtomic(AUDIO_TAG_CACHE_PATH, obj);
      } catch {
        // Ignore write error
      }
    }, 1800);
  }

  const siblingCoverDirCache = new Map<string, { path: string | null; checkedAt: number }>();
  const musicDirSiblingsIndex = new Map<string, IndexedServerFile[]>();
  const musicAlbumSiblingsIndex = new Map<string, IndexedServerFile[]>();

  function mergePluginsWithDefaults(
    savedPlugins?: PluginConfig[],
    fallbackPlugins?: PluginConfig[]
  ): PluginConfig[] {
    const savedMap = new Map((savedPlugins || []).map((p) => [p.id, p]));
    const fallbackMap = new Map((fallbackPlugins || []).map((p) => [p.id, p]));
    const merged: PluginConfig[] = DEFAULT_PLUGINS.map((def) => {
      const existing = savedMap.get(def.id);
      const fallback = fallbackMap.get(def.id);
      if (!existing) {
        return fallback ? { ...def, ...fallback } : { ...def };
      }
      const resolvedApiKey =
        existing.apiKey !== undefined && !isMaskedSecret(existing.apiKey)
          ? existing.apiKey
          : fallback?.apiKey !== undefined
            ? fallback.apiKey
            : def.apiKey;
      return {
        ...def,
        enabled: typeof existing.enabled === 'boolean' ? existing.enabled : def.enabled,
        apiKey: resolvedApiKey,
        endpointUrl: existing.endpointUrl || fallback?.endpointUrl || def.endpointUrl,
      };
    });
    for (const p of savedPlugins || []) {
      if (!merged.some((m) => m.id === p.id)) {
        const fallback = fallbackMap.get(p.id);
        merged.push({
          ...p,
          apiKey:
            p.apiKey !== undefined && !isMaskedSecret(p.apiKey) ? p.apiKey : fallback?.apiKey,
        });
      }
    }
    return merged;
  }

  function normalizeDirList(single?: unknown, list?: unknown): string[] {
    const out: string[] = [];
    const seen = new Set<string>();
    const addPath = (raw: string) => {
      const cleaned = raw.trim();
      if (!cleaned || seen.has(cleaned)) return;
      seen.add(cleaned);
      out.push(cleaned);
    };
    if (Array.isArray(list)) {
      for (const item of list) {
        if (typeof item === 'string') addPath(item);
      }
    }
    if (typeof single === 'string' && single.trim()) {
      for (const part of single.split(/[;\r\n]+/)) {
        addPath(part);
      }
    }
    return out;
  }

  const VALID_CUSTOM_KINDS = new Set<CustomLibraryKind>([
    'movies',
    'tv',
    'youtube',
    'shorts',
    'music',
    'comics',
    'books',
    'audiobooks',
    'mixed',
  ]);

  function normalizeLibraryStates(raw: unknown): Record<string, LibraryVisibilityMode> {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
    const out: Record<string, LibraryVisibilityMode> = {};
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      if (v === 'auto' || v === 'enabled' || v === 'disabled') {
        out[String(k)] = v;
      }
    }
    return out;
  }

  function normalizeCustomLibraries(raw: unknown): CustomLibraryConfig[] {
    if (!Array.isArray(raw)) return [];
    const seen = new Set<string>();
    const out: CustomLibraryConfig[] = [];
    for (let idx = 0; idx < raw.length; idx++) {
      const entry = raw[idx] as Record<string, unknown> | null;
      if (!entry || typeof entry !== 'object') continue;
      const name = String(entry.name || '').trim();
      if (!name) continue;
      const rawKind = String(entry.kind || 'movies') as CustomLibraryKind;
      const kind: CustomLibraryKind = VALID_CUSTOM_KINDS.has(rawKind) ? rawKind : 'movies';
      const id =
        String(entry.id || '')
          .trim()
          .replace(/[^a-zA-Z0-9_-]/g, '') ||
        `lib_${crypto.createHash('sha1').update(`${name}_${idx}`).digest('hex').slice(0, 8)}`;
      if (seen.has(id)) continue;
      seen.add(id);
      const dirs = normalizeDirList(undefined, entry.dirs);
      const visRaw = entry.visibility;
      const visibility: LibraryVisibilityMode =
        visRaw === 'auto' || visRaw === 'enabled' || visRaw === 'disabled'
          ? visRaw
          : entry.enabled === false
            ? 'disabled'
            : 'auto';
      out.push({
        id,
        name,
        kind,
        dirs,
        enabled: visibility !== 'disabled',
        visibility,
        accentColor: typeof entry.accentColor === 'string' && entry.accentColor.trim()
          ? entry.accentColor.trim()
          : undefined,
      });
    }
    return out;
  }

  function getDefaultServerConfig(): ServerDirectoryConfig {
    const moviesDirs = normalizeDirList(process.env.OMNIGRID_MOVIES_DIR);
    const tvDirs = normalizeDirList(process.env.OMNIGRID_TV_DIR);
    const youtubeDirs = normalizeDirList(process.env.OMNIGRID_YOUTUBE_DIR);
    const galleryDirs = normalizeDirList(process.env.OMNIGRID_GALLERY_DIR);
    const musicDirs = normalizeDirList(process.env.OMNIGRID_MUSIC_DIR);
    const comicsDirs = normalizeDirList(process.env.OMNIGRID_COMICS_DIR);
    const booksDirs = normalizeDirList(process.env.OMNIGRID_BOOKS_DIR);
    const audiobooksDirs = normalizeDirList(process.env.OMNIGRID_AUDIOBOOKS_DIR);
    return {
      moviesDir: moviesDirs[0] || '',
      tvDir: tvDirs[0] || '',
      youtubeDir: youtubeDirs[0] || '',
      galleryDir: galleryDirs[0] || '',
      musicDir: musicDirs[0] || '',
      comicsDir: comicsDirs[0] || '',
      booksDir: booksDirs[0] || '',
      audiobooksDir: audiobooksDirs[0] || '',
      moviesDirs,
      tvDirs,
      youtubeDirs,
      galleryDirs,
      musicDirs,
      comicsDirs,
      booksDirs,
      audiobooksDirs,
      libraryStates: {},
      customLibraries: [],
      liveTvM3uUrl: (process.env.OMNIGRID_LIVETV_M3U || '').trim(),
      liveTvEpgUrl: (process.env.OMNIGRID_LIVETV_EPG || '').trim(),
      bridgeUrl: (process.env.MEDIAGRABBER_URL || '').trim(),
      bridgeToken: (process.env.MEDIAGRABBER_TOKEN || '').trim(),
      bridgeSettings: {
        serverUrl: (process.env.MEDIAGRABBER_URL || '').trim(),
        token: (process.env.MEDIAGRABBER_TOKEN || '').trim(),
        useRelay: true,
        autoConnect: true,
        radioPollIntervalSec: 12,
        youtubeFolderName: 'YouTube',
      },
      clientPreferences: {
        themePreset: 'cyan',
        uiDensity: 'balanced',
        biasLighting: true,
        hoverPreviews: true,
        screensaverMinutes: 0,
        tvMode: false,
      },
      ytFolderChannelOverrides: {},
      ytVideoChannelOverrides: {},
      transcoding: { ...DEFAULT_TRANSCODING_CONFIG },
      plugins: mergePluginsWithDefaults(),
      radioStations: [],
      hiddenRadioIds: [],
      radioOverrides: {},
    };
  }

  function readParsedConfigFile(filePath: string): Partial<ServerDirectoryConfig> | null {
    try {
      if (!fs.existsSync(filePath)) return null;
      const raw = fs.readFileSync(filePath, 'utf8');
      if (!raw.trim()) return null;
      const parsed = JSON.parse(raw) as unknown;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
      return parsed as Partial<ServerDirectoryConfig>;
    } catch {
      return null;
    }
  }

  function loadServerConfig(): ServerDirectoryConfig {
    const defaults = getDefaultServerConfig();
    const parsed =
      readParsedConfigFile(CONFIG_FILE_PATH) ?? readParsedConfigFile(CONFIG_BACKUP_PATH);
    const vaultRaw = readParsedConfigFile(CREDENTIALS_BACKUP_PATH) as Record<string, unknown> | null;
    const vaultToken =
      vaultRaw && vaultRaw.clearBridgeToken !== true ? extractLegacyVaultToken(vaultRaw) : '';
    const vaultUrl =
      vaultRaw && typeof vaultRaw.bridgeUrl === 'string' ? vaultRaw.bridgeUrl.trim() : '';

    if (!parsed) {
      return {
        ...defaults,
        bridgeUrl: defaults.bridgeUrl || vaultUrl || '',
        bridgeToken: vaultToken || defaults.bridgeToken || '',
        bridgeSettings: {
          ...defaults.bridgeSettings,
          serverUrl: defaults.bridgeSettings?.serverUrl || vaultUrl || '',
          token: vaultToken || defaults.bridgeToken || '',
        },
      };
    }
    const resolveDirs = (
      singleKey: keyof ServerDirectoryConfig,
      multiKey: keyof ServerDirectoryConfig
    ): string[] => {
      const hasMulti = parsed[multiKey] !== undefined;
      const hasSingle = parsed[singleKey] !== undefined;
      if (hasMulti || hasSingle) {
        return normalizeDirList(parsed[singleKey], parsed[multiKey]);
      }
      return (defaults[multiKey] as string[]) || [];
    };
    const moviesDirs = resolveDirs('moviesDir', 'moviesDirs');
    const tvDirs = resolveDirs('tvDir', 'tvDirs');
    const youtubeDirs = resolveDirs('youtubeDir', 'youtubeDirs');
    const galleryDirs = resolveDirs('galleryDir', 'galleryDirs');
    const musicDirs = resolveDirs('musicDir', 'musicDirs');
    const comicsDirs = resolveDirs('comicsDir', 'comicsDirs');
    const booksDirs = resolveDirs('booksDir', 'booksDirs');
    const audiobooksDirs = resolveDirs('audiobooksDir', 'audiobooksDirs');

    const parsedTopToken =
      parsed.bridgeToken !== undefined ? String(parsed.bridgeToken).trim() : '';
    const parsedNestedToken =
      parsed.bridgeSettings?.token !== undefined ? String(parsed.bridgeSettings.token).trim() : '';
    const recoveredToken =
      (parsedTopToken && !isMaskedSecret(parsedTopToken) ? parsedTopToken : '') ||
      (parsedNestedToken && !isMaskedSecret(parsedNestedToken) ? parsedNestedToken : '') ||
      vaultToken ||
      defaults.bridgeToken ||
      '';
    const recoveredUrl =
      (parsed.bridgeUrl !== undefined && String(parsed.bridgeUrl).trim()) ||
      (parsed.bridgeSettings?.serverUrl && String(parsed.bridgeSettings.serverUrl).trim()) ||
      vaultUrl ||
      defaults.bridgeUrl ||
      '';

    return {
      moviesDir: moviesDirs[0] || '',
      tvDir: tvDirs[0] || '',
      youtubeDir: youtubeDirs[0] || '',
      galleryDir: galleryDirs[0] || '',
      musicDir: musicDirs[0] || '',
      comicsDir: comicsDirs[0] || '',
      booksDir: booksDirs[0] || '',
      audiobooksDir: audiobooksDirs[0] || '',
      moviesDirs,
      tvDirs,
      youtubeDirs,
      galleryDirs,
      musicDirs,
      comicsDirs,
      booksDirs,
      audiobooksDirs,
      libraryStates: normalizeLibraryStates(parsed.libraryStates),
      customLibraries: normalizeCustomLibraries(parsed.customLibraries),
      liveTvM3uUrl:
        parsed.liveTvM3uUrl !== undefined
          ? String(parsed.liveTvM3uUrl).trim()
          : defaults.liveTvM3uUrl,
      liveTvEpgUrl:
        parsed.liveTvEpgUrl !== undefined
          ? String(parsed.liveTvEpgUrl).trim()
          : defaults.liveTvEpgUrl,
      bridgeUrl: recoveredUrl,
      bridgeToken: recoveredToken,
      bridgeSettings: {
        ...defaults.bridgeSettings,
        ...(parsed.bridgeSettings && typeof parsed.bridgeSettings === 'object'
          ? parsed.bridgeSettings
          : {}),
        serverUrl: parsed.bridgeSettings?.serverUrl || recoveredUrl,
        token: recoveredToken,
      },
      clientPreferences: mergeClientPreferences(
        defaults.clientPreferences as Record<string, unknown>,
        parsed.clientPreferences as Record<string, unknown>
      ) as ServerDirectoryConfig['clientPreferences'],
      ytFolderChannelOverrides:
        parsed.ytFolderChannelOverrides && typeof parsed.ytFolderChannelOverrides === 'object'
          ? parsed.ytFolderChannelOverrides
          : {},
      ytVideoChannelOverrides:
        parsed.ytVideoChannelOverrides && typeof parsed.ytVideoChannelOverrides === 'object'
          ? parsed.ytVideoChannelOverrides
          : {},
      transcoding: {
        ...DEFAULT_TRANSCODING_CONFIG,
        ...(parsed.transcoding || {}),
      },
      plugins: mergePluginsWithDefaults(parsed.plugins),
      radioStations: Array.isArray(parsed.radioStations) ? parsed.radioStations : [],
      hiddenRadioIds: Array.isArray(parsed.hiddenRadioIds) ? parsed.hiddenRadioIds : [],
      radioOverrides:
        parsed.radioOverrides && typeof parsed.radioOverrides === 'object'
          ? parsed.radioOverrides
          : {},
    };
  }

  function saveServerConfig(
    next: Partial<ServerDirectoryConfig> & { clearBridgeToken?: boolean }
  ): ServerDirectoryConfig {
    const current = loadServerConfig();
    const pickStr = (incoming: unknown, fallback: string) =>
      incoming !== undefined ? String(incoming).trim() : fallback;
    const pickDirs = (
      singleKey:
        | 'moviesDir'
        | 'tvDir'
        | 'youtubeDir'
        | 'galleryDir'
        | 'musicDir'
        | 'comicsDir'
        | 'booksDir'
        | 'audiobooksDir',
      multiKey:
        | 'moviesDirs'
        | 'tvDirs'
        | 'youtubeDirs'
        | 'galleryDirs'
        | 'musicDirs'
        | 'comicsDirs'
        | 'booksDirs'
        | 'audiobooksDirs'
    ): string[] => {
      if (next[multiKey] !== undefined) {
        return normalizeDirList(undefined, next[multiKey]);
      }
      if (next[singleKey] !== undefined) {
        const curRest = (current[multiKey] || []).slice(1);
        const first = String(next[singleKey]).trim();
        return first ? normalizeDirList(undefined, [first, ...curRest]) : curRest;
      }
      return current[multiKey] || normalizeDirList(current[singleKey]);
    };

    const moviesDirs = pickDirs('moviesDir', 'moviesDirs');
    const tvDirs = pickDirs('tvDir', 'tvDirs');
    const youtubeDirs = pickDirs('youtubeDir', 'youtubeDirs');
    const galleryDirs = pickDirs('galleryDir', 'galleryDirs');
    const musicDirs = pickDirs('musicDir', 'musicDirs');
    const comicsDirs = pickDirs('comicsDir', 'comicsDirs');
    const booksDirs = pickDirs('booksDir', 'booksDirs');
    const audiobooksDirs = pickDirs('audiobooksDir', 'audiobooksDirs');

    // Never wipe a saved MediaGrabber key unless clearBridgeToken is explicitly true
    const resolvedBridgeToken = resolveMergedBridgeToken({
      currentToken: current.bridgeToken || current.bridgeSettings?.token || '',
      incomingTopToken: next.bridgeToken !== undefined ? String(next.bridgeToken) : undefined,
      incomingNestedToken:
        next.bridgeSettings?.token !== undefined ? String(next.bridgeSettings.token) : undefined,
      clearBridgeToken: next.clearBridgeToken,
    });

    const resolvedBridgeUrl =
      next.bridgeUrl !== undefined
        ? String(next.bridgeUrl).trim()
        : next.bridgeSettings?.serverUrl !== undefined
          ? String(next.bridgeSettings.serverUrl).trim()
          : current.bridgeUrl || '';

    const mergedBridgeSettings = {
      ...(current.bridgeSettings || {}),
      ...(next.bridgeSettings && typeof next.bridgeSettings === 'object'
        ? next.bridgeSettings
        : {}),
      serverUrl: resolvedBridgeUrl,
      token: resolvedBridgeToken,
    };

    const mergedClientPreferences = mergeClientPreferences(
      current.clientPreferences as Record<string, unknown>,
      next.clientPreferences as Record<string, unknown>
    ) as ServerDirectoryConfig['clientPreferences'];

    const merged: ServerDirectoryConfig = {
      moviesDir: moviesDirs[0] || '',
      tvDir: tvDirs[0] || '',
      youtubeDir: youtubeDirs[0] || '',
      galleryDir: galleryDirs[0] || '',
      musicDir: musicDirs[0] || '',
      comicsDir: comicsDirs[0] || '',
      booksDir: booksDirs[0] || '',
      audiobooksDir: audiobooksDirs[0] || '',
      moviesDirs,
      tvDirs,
      youtubeDirs,
      galleryDirs,
      musicDirs,
      comicsDirs,
      booksDirs,
      audiobooksDirs,
      libraryStates:
        next.libraryStates !== undefined
          ? normalizeLibraryStates(next.libraryStates)
          : current.libraryStates || {},
      customLibraries:
        next.customLibraries !== undefined
          ? normalizeCustomLibraries(next.customLibraries)
          : current.customLibraries || [],
      liveTvM3uUrl: pickStr(next.liveTvM3uUrl, current.liveTvM3uUrl),
      liveTvEpgUrl: pickStr(next.liveTvEpgUrl, current.liveTvEpgUrl),
      bridgeUrl: resolvedBridgeUrl,
      bridgeToken: resolvedBridgeToken,
      bridgeSettings: mergedBridgeSettings,
      clientPreferences: mergedClientPreferences,
      ytFolderChannelOverrides:
        next.ytFolderChannelOverrides !== undefined
          ? next.ytFolderChannelOverrides
          : current.ytFolderChannelOverrides || {},
      ytVideoChannelOverrides:
        next.ytVideoChannelOverrides !== undefined
          ? next.ytVideoChannelOverrides
          : current.ytVideoChannelOverrides || {},
      transcoding: next.transcoding
        ? { ...DEFAULT_TRANSCODING_CONFIG, ...current.transcoding, ...next.transcoding }
        : current.transcoding,
      plugins: next.plugins
        ? mergePluginsWithDefaults(next.plugins, current.plugins)
        : current.plugins,
      radioStations:
        next.radioStations !== undefined ? next.radioStations : current.radioStations || [],
      hiddenRadioIds:
        next.hiddenRadioIds !== undefined ? next.hiddenRadioIds : current.hiddenRadioIds || [],
      radioOverrides:
        next.radioOverrides !== undefined ? next.radioOverrides : current.radioOverrides || {},
    };
    writeJsonAtomic(CONFIG_FILE_PATH, merged, CONFIG_BACKUP_PATH);
    if (next.clearBridgeToken || resolvedBridgeToken) {
      try {
        writeJsonAtomic(CREDENTIALS_BACKUP_PATH, {
          bridgeToken: resolvedBridgeToken,
          bridgeUrl: resolvedBridgeUrl,
          clearBridgeToken: Boolean(next.clearBridgeToken),
          updatedAt: Date.now(),
        });
      } catch {
        // Non-fatal vault write error
      }
    }
    return merged;
  }

  function sanitizeServerConfigResponse(full: ServerDirectoryConfig) {
    const { plugins, ...safeConfig } = full;
    return {
      ...safeConfig,
      bridgeToken: full.bridgeToken || full.bridgeSettings?.token || '',
      bridgeSettings: {
        ...(full.bridgeSettings || {}),
        serverUrl: full.bridgeUrl || full.bridgeSettings?.serverUrl || '',
        token: full.bridgeToken || full.bridgeSettings?.token || '',
      },
      plugins: (plugins || []).map((p) => ({
        ...p,
        apiKey: p.apiKey ? '••••••••' : '',
        hasApiKey: Boolean(p.apiKey),
      })),
    };
  }

  function isPluginEnabled(config: ServerDirectoryConfig, id: string): PluginConfig | undefined {
    return (config.plugins || []).find((p) => p.id === id && p.enabled);
  }

  const SERVER_SCENE_TAG_REGEX =
    /\b(2160p|1080p|720p|480p|360p|4k|8k|uhd|fhd|hd|bluray|blu-ray|bdrip|brrip|web-dl|webdl|webrip|web|hdrip|dvdrip|remux|proper|repack|internal|extended|unrated|directors\.?cut|theatrical|x264|x265|h\.?264|h\.?265|hevc|av1|xvid|divx|10bit|8bit|hdr10\+|hdr10|hdr|dovi|dv|atmos|truehd|dts-hd|dts|ddp5\.?1|dd5\.?1|ddp|eac3|ac3|aac|flac|opus|mp3|amzn|nf|netflix|dsnp|hulu|atvp|max|hmax|pcok|pmtp|yts|yify|rarbg|sparks|geckos|fgt|ntb|flux|cakes|evo|tigole|qxr|psa|pahe)\b/gi;

  function cleanCinemaFilename(raw: string): string {
    const input = String(raw || '').trim();
    if (!input) return '';
    let text = input
      .replace(/\[[A-Za-z0-9_-]{11}\]/g, ' ')
      .replace(/\[(?:1080p|720p|480p|2160p|4k|x264|x265|hevc|av1|web|bluray|aac|opus|h264|h265)[^\]]*\]/gi, ' ')
      .replace(/\((?:1080p|720p|480p|2160p|4k|x264|x265|hevc|web|bluray)[^)]*\)/gi, ' ')
      .replace(/[._]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    const firstTag = text.match(SERVER_SCENE_TAG_REGEX);
    if (firstTag && firstTag.index !== undefined && firstTag.index >= 3) {
      text = text.slice(0, firstTag.index).trim();
    }
    text = text
      .replace(SERVER_SCENE_TAG_REGEX, ' ')
      .replace(/-\s*[A-Za-z0-9]{2,12}$/g, '')
      .replace(/[\s\-–|]+$/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    return text || input.replace(/[._]+/g, ' ').trim();
  }

  function parseTitleAndYear(rawBaseName: string): { cleanTitle: string; year?: string } {
    const cleaned = cleanCinemaFilename(rawBaseName);
    const yearMatch = cleaned.match(/\((\d{4})\)|\b((?:19|20)\d{2})\b/);
    const year = yearMatch?.[1] || yearMatch?.[2];
    const cleanTitle = cleaned
      .replace(/\(\d{4}\)/g, '')
      .replace(/\b(?:19|20)\d{2}\b/, '')
      .replace(/\s*-\s*$/, '')
      .replace(/\s+/g, ' ')
      .trim();

    return {
      cleanTitle: cleanTitle || rawBaseName,
      year,
    };
  }

  function extractSeriesName(relativePath: string, title: string): string {
    const parts = relativePath.replace(/\\/g, '/').split('/').filter(Boolean);
    let candidate = '';
    if (parts.length >= 3) {
      const parent = parts[parts.length - 2];
      if (/^(season|s\d+|specials|extras)/i.test(parent) || /^(19\d{2}|20\d{2})$/.test(parent.trim())) {
        candidate = parts[parts.length - 3];
      } else {
        candidate = parent;
      }
    } else if (
      parts.length === 2 &&
      !/^(season|s\d+|specials)/i.test(parts[0]) &&
      !/^(19\d{2}|20\d{2})$/.test(parts[0].trim())
    ) {
      candidate = parts[0];
    } else {
      candidate = title.replace(/\b(s\d{1,2}[\s._-]*e\d{1,3}|\d{1,2}x\d{2,3}).*$/i, '').trim();
    }
    return cleanCinemaFilename(candidate)
      .replace(/\(\s*(?:19|20)\d{2}\s*\)/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function parseTvEpisodeServer(relativePath: string, baseName: string): {
    seriesName: string;
    seasonNumber?: number;
    episodeNumber?: number;
    episodeTitle: string;
    cleanDisplayTitle: string;
  } {
    const seriesName = extractSeriesName(relativePath, baseName) || 'TV Series';
    const hay = baseName.replace(/[._]+/g, ' ');
    const sxe =
      hay.match(/\bS(\d{1,2})[\s._-]*E(\d{1,3})\b/i) ||
      hay.match(/\b(\d{1,2})x(\d{2,3})\b/i);

    let seasonNumber: number | undefined;
    let episodeNumber: number | undefined;
    if (sxe) {
      seasonNumber = parseInt(sxe[1], 10);
      episodeNumber = parseInt(sxe[2], 10);
    } else {
      const folderSeason = relativePath.replace(/\\/g, '/').match(/\/(?:season|s)\s*0*(\d{1,2})\//i);
      if (folderSeason?.[1]) seasonNumber = parseInt(folderSeason[1], 10);
      const epOnly = baseName.match(/\b(?:episode|ep|e)\s*0*(\d{1,3})\b/i) || baseName.match(/^0*(\d{1,3})[\s._-]+/);
      if (epOnly?.[1]) episodeNumber = parseInt(epOnly[1], 10);
    }

    const cleanedBase = cleanCinemaFilename(baseName);
    let episodeTitle = '';
    if (sxe) {
      const idx = cleanedBase.search(/\b(?:s\d{1,2}[\s._-]*e\d{1,3}|\d{1,2}x\d{2,3})\b/i);
      if (idx >= 0) {
        episodeTitle = cleanedBase
          .slice(idx)
          .replace(/^(?:s\d{1,2}[\s._-]*e\d{1,3}|\d{1,2}x\d{2,3})[\s\-–:]*/i, '')
          .trim();
      }
    }
    if (!episodeTitle) {
      episodeTitle = cleanedBase;
      if (episodeTitle.toLowerCase().startsWith(seriesName.toLowerCase())) {
        episodeTitle = episodeTitle.slice(seriesName.length).replace(/^[\s\-–:]+/, '').trim();
      }
    }
    const code =
      seasonNumber !== undefined && episodeNumber !== undefined
        ? `S${String(seasonNumber).padStart(2, '0')}E${String(episodeNumber).padStart(2, '0')}`
        : episodeNumber !== undefined
          ? `E${String(episodeNumber).padStart(2, '0')}`
          : '';
    if (!episodeTitle && code) {
      episodeTitle = `Episode ${episodeNumber ?? ''}`.trim();
    }
    const cleanDisplayTitle =
      code && episodeTitle && episodeTitle.toLowerCase() !== seriesName.toLowerCase()
        ? `${code} · ${episodeTitle}`
        : code
          ? `${seriesName} · ${code}`
          : episodeTitle || seriesName;
    return {
      seriesName,
      seasonNumber,
      episodeNumber,
      episodeTitle: episodeTitle || seriesName,
      cleanDisplayTitle,
    };
  }

  function normalizeArtistTrackString(raw: string): { artist?: string; trackTitle: string } {
    const cleaned = raw.replace(/^\d{1,3}[\s._-]+/, '').trim();
    const parts = cleaned.split(/\s+-\s+/);
    if (parts.length >= 2) {
      return {
        artist: parts[0].trim(),
        trackTitle: parts.slice(1).join(' - ').trim(),
      };
    }
    return { trackTitle: cleaned || raw };
  }

  function normalizeAlbumTitleServer(raw?: string): string {
    if (!raw) return '';
    let s = raw.trim().replace(/\s+/g, ' ');
    s = s
      .replace(/\s*[\[(](?:disc|disk|cd|vol|volume)\s*#?\s*\d+(?:\s*(?:of|\/)\s*\d+)?[\])]\s*$/i, '')
      .replace(/\s*[-:]\s*(?:disc|disk|cd)\s*#?\s*\d+\s*$/i, '')
      .replace(
        /\s*[\[(](?:explicit|clean|deluxe(?:\s+edition)?|expanded(?:\s+edition)?|remastered(?:\s+\d{4})?|anniversary(?:\s+edition)?)[\])]\s*$/i,
        ''
      );
    return s.trim();
  }

  function makeMetadataCacheKey(params: {
    kind: string;
    libraryKey?: string;
    title: string;
    artist?: string;
    albumArtist?: string;
    album?: string;
    year?: string | number;
    relativePath?: string;
  }): string {
    if (params.libraryKey === 'tv') {
      const show = extractSeriesName(params.relativePath || '', params.title);
      return `tv::${show.toLowerCase()}`;
    }
    if (params.kind === 'music' || params.libraryKey === 'music') {
      const albumArtist = (params.albumArtist || params.artist || '').trim().toLowerCase();
      const artist = (params.artist || '').trim().toLowerCase();
      const album = normalizeAlbumTitleServer(params.album).toLowerCase();
      if (album && album !== 'singles' && album !== 'single') {
        return `music_album::${albumArtist}::${album}`;
      }
      return `music_track::${artist}::${params.title.toLowerCase()}`;
    }
    const { cleanTitle, year } = parseTitleAndYear(params.title);
    return `${params.libraryKey || params.kind}::${cleanTitle.toLowerCase()}::${year || params.year || ''}`;
  }

  function makeTvEpisodeCacheKey(seriesName: string, season?: number, episode?: number): string | null {
    if (!seriesName || season === undefined || episode === undefined) return null;
    return `tv_ep::${seriesName.toLowerCase()}::s${season}e${episode}`;
  }

  async function lookupFanartTv(
    mediaType: 'movies' | 'tv',
    tmdbId: number | string,
    config: ServerDirectoryConfig
  ): Promise<{ logoUrl?: string; backdropUrl?: string }> {
    const fanartPlugin = isPluginEnabled(config, 'fanart-tv');
    if (!fanartPlugin?.apiKey || !tmdbId) return {};
    try {
      const endpoint =
        mediaType === 'movies'
          ? `https://webservice.fanart.tv/v3/movies/${encodeURIComponent(String(tmdbId))}?api_key=${encodeURIComponent(fanartPlugin.apiKey)}`
          : `https://webservice.fanart.tv/v3/tv/${encodeURIComponent(String(tmdbId))}?api_key=${encodeURIComponent(fanartPlugin.apiKey)}`;
      const res = await fetch(endpoint, { signal: AbortSignal.timeout(4500) });
      if (!res.ok) return {};
      const data = (await res.json()) as {
        hdmovielogo?: Array<{ url?: string; lang?: string }>;
        movielogo?: Array<{ url?: string; lang?: string }>;
        hdtvlogo?: Array<{ url?: string; lang?: string }>;
        clearlogo?: Array<{ url?: string; lang?: string }>;
        moviebackground?: Array<{ url?: string }>;
        showbackground?: Array<{ url?: string }>;
      };
      const logos =
        data.hdmovielogo ||
        data.hdtvlogo ||
        data.clearlogo ||
        data.movielogo ||
        [];
      const enLogo = logos.find((l) => l.lang === 'en') || logos[0];
      const bgs = data.moviebackground || data.showbackground || [];
      return {
        logoUrl: enLogo?.url,
        backdropUrl: bgs[0]?.url,
      };
    } catch {
      return {};
    }
  }

  async function resolveOnlineMetadata(
    params: {
      cacheKey: string;
      kind: string;
      libraryKey?: string;
      title: string;
      artist?: string;
      album?: string;
      year?: string | number;
      relativePath?: string;
    },
    config: ServerDirectoryConfig,
    forceRefresh = false
  ): Promise<MetadataRecord | null> {
    if (!forceRefresh) {
      const cached = metadataCache.get(params.cacheKey);
      if (cached) return cached;
    }

    const inflight = pendingMetadataFetches.get(params.cacheKey);
    if (inflight && !forceRefresh) return inflight;

    const task = (async (): Promise<MetadataRecord | null> => {
      const lib = params.libraryKey || (params.kind === 'music' ? 'music' : params.kind === 'book' ? 'books' : 'movies');
      const { cleanTitle, year: parsedYear } = parseTitleAndYear(params.title);
      const effectiveYear = params.year ? String(params.year) : parsedYear;

      try {
        // 1. MUSIC / AUDIOBOOK METADATA (iTunes + MusicBrainz/CoverArtArchive)
        if (lib === 'music' || params.kind === 'music' || lib === 'audiobooks' || params.kind === 'audiobook') {
          const itunesPlugin = isPluginEnabled(config, 'itunes-media');
          const mbPlugin = isPluginEnabled(config, 'musicbrainz-cover');
          const { artist: inferredArtist, trackTitle } = normalizeArtistTrackString(cleanTitle);
          const artist =
            params.artist && params.artist !== 'Unknown Artist' && params.artist !== 'Local Library'
              ? params.artist
              : inferredArtist || '';
          const album =
            params.album && params.album !== 'Singles' && params.album !== 'Single'
              ? params.album
              : '';

          const queryParts = [artist, album || trackTitle].filter(Boolean).join(' ').trim();
          if (itunesPlugin && queryParts.length >= 2) {
            const entity = album ? 'album' : 'song';
            const res = await fetch(
              `https://itunes.apple.com/search?term=${encodeURIComponent(queryParts)}&media=music&entity=${entity}&limit=5`,
              { signal: AbortSignal.timeout(5000) }
            );
            if (res.ok) {
              const data = (await res.json()) as {
                results?: Array<{
                  artistName?: string;
                  collectionName?: string;
                  trackName?: string;
                  artworkUrl100?: string;
                  primaryGenreName?: string;
                  releaseDate?: string;
                }>;
              };
              const trackLower = trackTitle.toLowerCase();
              const artistLower = artist.toLowerCase();
              const bestHit =
                data.results?.find(
                  (r) =>
                    Boolean(r.artworkUrl100) &&
                    (!artistLower || (r.artistName || '').toLowerCase().includes(artistLower)) &&
                    (!trackLower ||
                      (r.trackName || '').toLowerCase().includes(trackLower) ||
                      (r.collectionName || '').toLowerCase().includes(album.toLowerCase()))
                ) ||
                data.results?.find(
                  (r) =>
                    Boolean(r.artworkUrl100) &&
                    (!artistLower || (r.artistName || '').toLowerCase().includes(artistLower))
                ) ||
                data.results?.find((r) => Boolean(r.artworkUrl100));

              if (bestHit?.artworkUrl100) {
                const highRes = bestHit.artworkUrl100.replace(/\/\d+x\d+bb\./, '/600x600bb.');
                const record: MetadataRecord = {
                  cacheKey: params.cacheKey,
                  title: params.title,
                  artist: artist || bestHit.artistName || undefined,
                  album: album || bestHit.collectionName || undefined,
                  year: bestHit.releaseDate ? bestHit.releaseDate.slice(0, 4) : effectiveYear,
                  genres: bestHit.primaryGenreName ? [bestHit.primaryGenreName] : undefined,
                  posterUrl: highRes,
                  provider: 'Apple iTunes',
                  updatedAt: Date.now(),
                };
                metadataCache.set(params.cacheKey, record);
                scheduleSaveMetadataCache();
                return record;
              }
            }
          }

          if (mbPlugin && queryParts.length >= 2) {
            const mbUrl = `https://musicbrainz.org/ws/2/release/?query=${encodeURIComponent(queryParts)}&fmt=json&limit=3`;
            const mbRes = await fetch(mbUrl, {
              headers: { 'User-Agent': 'OmniGrid/3.0 (self-hosted media server)' },
              signal: AbortSignal.timeout(5000),
            });
            if (mbRes.ok) {
              const mbData = (await mbRes.json()) as {
                releases?: Array<{
                  id?: string;
                  title?: string;
                  date?: string;
                  'artist-credit'?: Array<{ name?: string }>;
                }>;
              };
              const rel = mbData.releases?.[0];
              if (rel?.id) {
                const caaRes = await fetch(
                  `https://coverartarchive.org/release/${rel.id}/front-500`,
                  { method: 'HEAD', signal: AbortSignal.timeout(4000) }
                ).catch(() => null);
                const record: MetadataRecord = {
                  cacheKey: params.cacheKey,
                  title: params.title,
                  artist: rel['artist-credit']?.[0]?.name || artist || undefined,
                  album: rel.title || album || undefined,
                  year: rel.date ? rel.date.slice(0, 4) : effectiveYear,
                  posterUrl: caaRes?.ok
                    ? `https://coverartarchive.org/release/${rel.id}/front-500`
                    : undefined,
                  provider: 'MusicBrainz',
                  updatedAt: Date.now(),
                };
                if (record.posterUrl || record.artist) {
                  metadataCache.set(params.cacheKey, record);
                  scheduleSaveMetadataCache();
                  return record;
                }
              }
            }
          }
        }

        // 2. TV SHOWS METADATA (TVMaze + TMDB + AniList)
        if (lib === 'tv') {
          const seriesName = extractSeriesName(params.relativePath || '', cleanTitle);
          const tmdbPlugin = isPluginEnabled(config, 'tmdb-movies');
          if (tmdbPlugin?.apiKey) {
            const tmdbRes = await fetch(
              `https://api.themoviedb.org/3/search/tv?api_key=${encodeURIComponent(tmdbPlugin.apiKey)}&query=${encodeURIComponent(seriesName)}`,
              { signal: AbortSignal.timeout(5000) }
            );
            if (tmdbRes.ok) {
              const td = (await tmdbRes.json()) as {
                results?: Array<{
                  id?: number;
                  name?: string;
                  overview?: string;
                  poster_path?: string;
                  backdrop_path?: string;
                  first_air_date?: string;
                  vote_average?: number;
                }>;
              };
              const hit = td.results?.[0];
              if (hit) {
                let logoUrl: string | undefined;
                let genres: string[] | undefined;
                let cast: string[] | undefined;
                let tagline: string | undefined;
                let runtimeMin: number | undefined;
                let tvTrailerKey: string | undefined;
                let bestBackdrop = hit.backdrop_path
                  ? `https://image.tmdb.org/t/p/w1280${hit.backdrop_path}`
                  : undefined;

                if (hit.id) {
                  try {
                    const detRes = await fetch(
                      `https://api.themoviedb.org/3/tv/${hit.id}?api_key=${encodeURIComponent(tmdbPlugin.apiKey)}&append_to_response=images,credits,videos&include_image_language=en,null`,
                      { signal: AbortSignal.timeout(5000) }
                    );
                    if (detRes.ok) {
                      const det = (await detRes.json()) as {
                        tagline?: string;
                        episode_run_time?: number[];
                        genres?: Array<{ name?: string }>;
                        images?: {
                          logos?: Array<{ file_path?: string; iso_639_1?: string | null }>;
                          backdrops?: Array<{ file_path?: string }>;
                        };
                        credits?: { cast?: Array<{ name?: string }> };
                        videos?: {
                          results?: Array<{
                            site?: string;
                            type?: string;
                            key?: string;
                            official?: boolean;
                          }>;
                        };
                      };
                      const logos = det.images?.logos || [];
                      const bestLogo =
                        logos.find((l) => l.file_path?.endsWith('.png') && l.iso_639_1 === 'en') ||
                        logos.find((l) => l.file_path?.endsWith('.png')) ||
                        logos[0];
                      if (bestLogo?.file_path) {
                        logoUrl = `https://image.tmdb.org/t/p/w500${bestLogo.file_path}`;
                      }
                      if (!bestBackdrop && det.images?.backdrops?.[0]?.file_path) {
                        bestBackdrop = `https://image.tmdb.org/t/p/w1280${det.images.backdrops[0].file_path}`;
                      }
                      genres = det.genres?.map((g) => g.name || '').filter(Boolean);
                      cast = det.credits?.cast?.slice(0, 8).map((c) => c.name || '').filter(Boolean);
                      tagline = det.tagline || undefined;
                      runtimeMin = det.episode_run_time?.[0];
                      const ytVideos = (det.videos?.results || []).filter(
                        (v) => v.site === 'YouTube' && Boolean(v.key)
                      );
                      const bestTrailer =
                        ytVideos.find((v) => v.type === 'Trailer' && v.official) ||
                        ytVideos.find((v) => v.type === 'Trailer') ||
                        ytVideos.find((v) => v.type === 'Teaser') ||
                        ytVideos[0];
                      if (bestTrailer?.key) {
                        tvTrailerKey = bestTrailer.key;
                      }
                    }
                  } catch {
                    // Keep search hit data
                  }
                }

                if ((!logoUrl || !bestBackdrop) && hit.id) {
                  const fanart = await lookupFanartTv('tv', hit.id, config);
                  if (!logoUrl && fanart.logoUrl) logoUrl = fanart.logoUrl;
                  if (!bestBackdrop && fanart.backdropUrl) bestBackdrop = fanart.backdropUrl;
                }

                const resolvedTvTrailerKey = tvTrailerKey;
                const record: MetadataRecord = {
                  cacheKey: params.cacheKey,
                  title: hit.name || seriesName,
                  seriesName: hit.name || seriesName,
                  tmdbId: hit.id,
                  overview: hit.overview || undefined,
                  tagline,
                  runtimeMin,
                  cast,
                  genres,
                  year: hit.first_air_date ? hit.first_air_date.slice(0, 4) : effectiveYear,
                  rating: hit.vote_average ? hit.vote_average.toFixed(1) : undefined,
                  posterUrl: hit.poster_path
                    ? `https://image.tmdb.org/t/p/w500${hit.poster_path}`
                    : undefined,
                  backdropUrl: bestBackdrop,
                  logoUrl,
                  trailerKey: resolvedTvTrailerKey,
                  trailerUrl: resolvedTvTrailerKey
                    ? `https://www.youtube.com/watch?v=${resolvedTvTrailerKey}`
                    : undefined,
                  provider: 'TMDB TV',
                  updatedAt: Date.now(),
                };
                metadataCache.set(params.cacheKey, record);
                scheduleSaveMetadataCache();
                return record;
              }
            }
          }

          const tvmazePlugin = isPluginEnabled(config, 'tvmaze-shows');
          if (tvmazePlugin && seriesName.length >= 2) {
            const tvRes = await fetch(
              `https://api.tvmaze.com/singlesearch/shows?q=${encodeURIComponent(seriesName)}`,
              { signal: AbortSignal.timeout(5000) }
            );
            if (tvRes.ok) {
              const show = (await tvRes.json()) as {
                id?: number;
                name?: string;
                summary?: string;
                genres?: string[];
                premiered?: string;
                averageRuntime?: number;
                rating?: { average?: number | null };
                image?: { medium?: string; original?: string };
              };
              const poster = show.image?.original || show.image?.medium;
              let backdrop = poster;
              let logoUrl: string | undefined;

              if (show.id) {
                try {
                  const imgRes = await fetch(
                    `https://api.tvmaze.com/shows/${show.id}/images`,
                    { signal: AbortSignal.timeout(4000) }
                  );
                  if (imgRes.ok) {
                    const imgs = (await imgRes.json()) as Array<{
                      type?: string;
                      resolutions?: { original?: { url?: string } };
                    }>;
                    const bg = imgs.find((i) => i.type === 'background')?.resolutions?.original?.url;
                    const typ = imgs.find((i) => i.type === 'typography')?.resolutions?.original?.url;
                    if (bg) backdrop = bg;
                    if (typ) logoUrl = typ;
                  }
                } catch {
                  // Ignore image lookup failure
                }
              }

              if (poster || show.summary || show.name) {
                const record: MetadataRecord = {
                  cacheKey: params.cacheKey,
                  title: show.name || seriesName,
                  seriesName: show.name || seriesName,
                  tvmazeId: show.id,
                  overview: show.summary
                    ? show.summary.replace(/<[^>]+>/g, '').trim()
                    : undefined,
                  genres: show.genres,
                  runtimeMin: show.averageRuntime || undefined,
                  year: show.premiered ? show.premiered.slice(0, 4) : effectiveYear,
                  rating: show.rating?.average ? String(show.rating.average) : undefined,
                  posterUrl: poster,
                  backdropUrl: backdrop,
                  logoUrl,
                  provider: 'TVMaze',
                  updatedAt: Date.now(),
                };
                metadataCache.set(params.cacheKey, record);
                scheduleSaveMetadataCache();
                return record;
              }
            }
          }
        }

        // 3. BOOKS & COMICS METADATA (Open Library)
        if (lib === 'books' || lib === 'comics' || params.kind === 'book') {
          const openLibPlugin = isPluginEnabled(config, 'openlibrary-books');
          if (openLibPlugin && cleanTitle.length >= 2) {
            const olRes = await fetch(
              `https://openlibrary.org/search.json?title=${encodeURIComponent(cleanTitle)}&limit=5`,
              { signal: AbortSignal.timeout(5000) }
            );
            if (olRes.ok) {
              const olData = (await olRes.json()) as {
                docs?: Array<{
                  title?: string;
                  author_name?: string[];
                  first_publish_year?: number;
                  cover_i?: number;
                  subject?: string[];
                }>;
              };
              const doc = olData.docs?.find((d) => Boolean(d.cover_i)) || olData.docs?.[0];
              if (doc) {
                const record: MetadataRecord = {
                  cacheKey: params.cacheKey,
                  title: params.title,
                  artist: doc.author_name?.[0] || params.artist,
                  year: doc.first_publish_year ? String(doc.first_publish_year) : effectiveYear,
                  genres: doc.subject?.slice(0, 3),
                  posterUrl: doc.cover_i
                    ? `https://covers.openlibrary.org/b/id/${doc.cover_i}-L.jpg`
                    : undefined,
                  provider: 'Open Library',
                  updatedAt: Date.now(),
                };
                if (record.posterUrl || record.artist) {
                  metadataCache.set(params.cacheKey, record);
                  scheduleSaveMetadataCache();
                  return record;
                }
              }
            }
          }
        }

        // 4. MOVIES METADATA (TMDB -> OMDb -> iTunes Movie Search fallback)
        if (lib === 'movies' || params.kind === 'cinema') {
          // Skip scraping random youtube filenames unless explicitly triggered
          if (lib === 'youtube') return null;

          const tmdbPlugin = isPluginEnabled(config, 'tmdb-movies');
          if (tmdbPlugin?.apiKey && cleanTitle.length >= 2) {
            const yrParam = effectiveYear ? `&year=${encodeURIComponent(effectiveYear)}` : '';
            const tmdbRes = await fetch(
              `https://api.themoviedb.org/3/search/movie?api_key=${encodeURIComponent(tmdbPlugin.apiKey)}&query=${encodeURIComponent(cleanTitle)}${yrParam}`,
              { signal: AbortSignal.timeout(5000) }
            );
            if (tmdbRes.ok) {
              const td = (await tmdbRes.json()) as {
                results?: Array<{
                  id?: number;
                  title?: string;
                  overview?: string;
                  poster_path?: string;
                  backdrop_path?: string;
                  release_date?: string;
                  vote_average?: number;
                }>;
              };
              const hit = td.results?.[0];
              if (hit) {
                let logoUrl: string | undefined;
                let genres: string[] | undefined;
                let cast: string[] | undefined;
                let tagline: string | undefined;
                let runtimeMin: number | undefined;
                let bestBackdrop = hit.backdrop_path
                  ? `https://image.tmdb.org/t/p/w1280${hit.backdrop_path}`
                  : undefined;

                let movieCollectionName: string | undefined;
                let movieTrailerKey: string | undefined;
                if (hit.id) {
                  try {
                    const detRes = await fetch(
                      `https://api.themoviedb.org/3/movie/${hit.id}?api_key=${encodeURIComponent(tmdbPlugin.apiKey)}&append_to_response=images,credits,videos&include_image_language=en,null`,
                      { signal: AbortSignal.timeout(5000) }
                    );
                    if (detRes.ok) {
                      const det = (await detRes.json()) as {
                        tagline?: string;
                        runtime?: number;
                        belongs_to_collection?: { id?: number; name?: string } | null;
                        genres?: Array<{ name?: string }>;
                        images?: {
                          logos?: Array<{ file_path?: string; iso_639_1?: string | null }>;
                          backdrops?: Array<{ file_path?: string }>;
                        };
                        credits?: { cast?: Array<{ name?: string }> };
                        videos?: {
                          results?: Array<{
                            site?: string;
                            type?: string;
                            key?: string;
                            official?: boolean;
                          }>;
                        };
                      };
                      const logos = det.images?.logos || [];
                      const bestLogo =
                        logos.find((l) => l.file_path?.endsWith('.png') && l.iso_639_1 === 'en') ||
                        logos.find((l) => l.file_path?.endsWith('.png')) ||
                        logos[0];
                      if (bestLogo?.file_path) {
                        logoUrl = `https://image.tmdb.org/t/p/w500${bestLogo.file_path}`;
                      }
                      if (!bestBackdrop && det.images?.backdrops?.[0]?.file_path) {
                        bestBackdrop = `https://image.tmdb.org/t/p/w1280${det.images.backdrops[0].file_path}`;
                      }
                      genres = det.genres?.map((g) => g.name || '').filter(Boolean);
                      cast = det.credits?.cast?.slice(0, 8).map((c) => c.name || '').filter(Boolean);
                      tagline = det.tagline || undefined;
                      runtimeMin = det.runtime || undefined;
                      if (det.belongs_to_collection?.name) {
                        movieCollectionName = det.belongs_to_collection.name.trim();
                      }
                      const ytVideos = (det.videos?.results || []).filter(
                        (v) => v.site === 'YouTube' && Boolean(v.key)
                      );
                      const bestTrailer =
                        ytVideos.find((v) => v.type === 'Trailer' && v.official) ||
                        ytVideos.find((v) => v.type === 'Trailer') ||
                        ytVideos.find((v) => v.type === 'Teaser') ||
                        ytVideos[0];
                      if (bestTrailer?.key) {
                        movieTrailerKey = bestTrailer.key;
                      }
                    }
                  } catch {
                    // Keep search hit data
                  }
                }

                if ((!logoUrl || !bestBackdrop) && hit.id) {
                  const fanart = await lookupFanartTv('movies', hit.id, config);
                  if (!logoUrl && fanart.logoUrl) logoUrl = fanart.logoUrl;
                  if (!bestBackdrop && fanart.backdropUrl) bestBackdrop = fanart.backdropUrl;
                }

                const record: MetadataRecord = {
                  cacheKey: params.cacheKey,
                  title: hit.title || cleanTitle,
                  overview: hit.overview || undefined,
                  tagline,
                  runtimeMin,
                  cast,
                  genres,
                  year: hit.release_date ? hit.release_date.slice(0, 4) : effectiveYear,
                  rating: hit.vote_average ? hit.vote_average.toFixed(1) : undefined,
                  posterUrl: hit.poster_path
                    ? `https://image.tmdb.org/t/p/w500${hit.poster_path}`
                    : undefined,
                  backdropUrl: bestBackdrop,
                  logoUrl,
                  collectionName: movieCollectionName,
                  trailerKey: movieTrailerKey,
                  trailerUrl: movieTrailerKey
                    ? `https://www.youtube.com/watch?v=${movieTrailerKey}`
                    : undefined,
                  provider: 'TMDB',
                  updatedAt: Date.now(),
                };
                metadataCache.set(params.cacheKey, record);
                scheduleSaveMetadataCache();
                return record;
              }
            }
          }

          const omdbPlugin = isPluginEnabled(config, 'omdb-ratings');
          if (omdbPlugin?.apiKey && cleanTitle.length >= 2) {
            const yrParam = effectiveYear ? `&y=${encodeURIComponent(effectiveYear)}` : '';
            const omdbRes = await fetch(
              `https://www.omdbapi.com/?apikey=${encodeURIComponent(omdbPlugin.apiKey)}&t=${encodeURIComponent(cleanTitle)}${yrParam}`,
              { signal: AbortSignal.timeout(5000) }
            );
            if (omdbRes.ok) {
              const om = (await omdbRes.json()) as {
                Response?: string;
                Title?: string;
                Year?: string;
                Plot?: string;
                Genre?: string;
                Poster?: string;
                imdbRating?: string;
              };
              if (om.Response === 'True') {
                const record: MetadataRecord = {
                  cacheKey: params.cacheKey,
                  title: om.Title || cleanTitle,
                  overview: om.Plot && om.Plot !== 'N/A' ? om.Plot : undefined,
                  year: om.Year || effectiveYear,
                  genres: om.Genre && om.Genre !== 'N/A' ? om.Genre.split(',').map((g) => g.trim()) : undefined,
                  rating: om.imdbRating && om.imdbRating !== 'N/A' ? om.imdbRating : undefined,
                  posterUrl: om.Poster && om.Poster !== 'N/A' ? om.Poster : undefined,
                  provider: 'OMDb',
                  updatedAt: Date.now(),
                };
                metadataCache.set(params.cacheKey, record);
                scheduleSaveMetadataCache();
                return record;
              }
            }
          }

          const itunesPlugin = isPluginEnabled(config, 'itunes-media');
          if (itunesPlugin && cleanTitle.length >= 2) {
            const itRes = await fetch(
              `https://itunes.apple.com/search?term=${encodeURIComponent(cleanTitle)}&media=movie&limit=8`,
              { signal: AbortSignal.timeout(5000) }
            );
            if (itRes.ok) {
              const itData = (await itRes.json()) as {
                results?: Array<{
                  trackName?: string;
                  releaseDate?: string;
                  artworkUrl100?: string;
                  longDescription?: string;
                  shortDescription?: string;
                  primaryGenreName?: string;
                  artistName?: string;
                }>;
              };
              const candidates = itData.results || [];
              let best = candidates[0];
              if (effectiveYear && candidates.length > 1) {
                const yearMatchHit = candidates.find(
                  (c) => c.releaseDate && c.releaseDate.startsWith(effectiveYear)
                );
                if (yearMatchHit) best = yearMatchHit;
              }
              if (best?.artworkUrl100) {
                const poster = best.artworkUrl100.replace(/\/\d+x\d+bb\./, '/600x600bb.');
                const record: MetadataRecord = {
                  cacheKey: params.cacheKey,
                  title: best.trackName || cleanTitle,
                  overview: best.longDescription || best.shortDescription || undefined,
                  year: best.releaseDate ? best.releaseDate.slice(0, 4) : effectiveYear,
                  genres: best.primaryGenreName ? [best.primaryGenreName] : undefined,
                  artist: best.artistName || undefined,
                  posterUrl: poster,
                  backdropUrl: poster,
                  provider: 'Apple iTunes',
                  updatedAt: Date.now(),
                };
                metadataCache.set(params.cacheKey, record);
                scheduleSaveMetadataCache();
                return record;
              }
            }

            // Zero-key IMDb Suggestion + Wikipedia Extract fallback (catches classic & upcoming titles missing from iTunes)
            const slug = cleanTitle
              .toLowerCase()
              .replace(/[^a-z0-9]+/g, '_')
              .replace(/^_+|_+$/g, '');
            const firstChar = slug[0] || 'a';
            if (slug.length >= 2) {
              const [imdbRes, wikiRes] = await Promise.all([
                fetch(
                  `https://v3.sg.media-imdb.com/suggestion/${encodeURIComponent(firstChar)}/${encodeURIComponent(slug)}.json`,
                  { signal: AbortSignal.timeout(5000) }
                ).catch(() => null),
                fetch(
                  `https://en.wikipedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(`${cleanTitle} ${effectiveYear || ''} film`.trim())}&gsrlimit=2&prop=extracts&exintro=1&explaintext=1&exsentences=3&format=json`,
                  { signal: AbortSignal.timeout(5000) }
                ).catch(() => null),
              ]);

              let posterUrl: string | undefined;
              let matchedTitle = cleanTitle;
              let matchedYear = effectiveYear;
              let matchedCast: string | undefined;

              if (imdbRes?.ok) {
                const imdbData = (await imdbRes.json()) as {
                  d?: Array<{
                    l?: string;
                    y?: number;
                    qid?: string;
                    s?: string;
                    i?: { imageUrl?: string };
                  }>;
                };
                const items = (imdbData.d || []).filter((x) => Boolean(x.i?.imageUrl));
                const bestImdb =
                  (effectiveYear
                    ? items.find((x) => String(x.y || '') === String(effectiveYear))
                    : undefined) ||
                  items.find((x) => x.qid === 'movie' || x.qid === 'tvMovie' || x.qid === 'tvSeries') ||
                  items[0];
                if (bestImdb) {
                  posterUrl = bestImdb.i?.imageUrl;
                  matchedTitle = bestImdb.l || cleanTitle;
                  matchedYear = bestImdb.y ? String(bestImdb.y) : effectiveYear;
                  matchedCast = bestImdb.s;
                }
              }

              let overview: string | undefined;
              if (wikiRes?.ok) {
                const wikiData = (await wikiRes.json()) as {
                  query?: { pages?: Record<string, { title?: string; extract?: string }> };
                };
                const pages = Object.values(wikiData.query?.pages || {});
                const bestPage = pages.find((p) => Boolean(p.extract));
                if (bestPage?.extract) {
                  overview = bestPage.extract.trim();
                }
              }

              if (posterUrl || overview) {
                const record: MetadataRecord = {
                  cacheKey: params.cacheKey,
                  title: matchedTitle,
                  overview: overview || (matchedCast ? `Starring ${matchedCast}` : undefined),
                  year: matchedYear,
                  artist: matchedCast,
                  posterUrl,
                  backdropUrl: posterUrl,
                  provider: 'IMDb / Wikipedia',
                  updatedAt: Date.now(),
                };
                metadataCache.set(params.cacheKey, record);
                scheduleSaveMetadataCache();
                return record;
              }
            }
          }
        }
      } catch {
        // Ignore transient network errors
      }
      return null;
    })();

    pendingMetadataFetches.set(params.cacheKey, task);
    try {
      return await task;
    } finally {
      pendingMetadataFetches.delete(params.cacheKey);
    }
  }

  async function resolveTvEpisodeStill(
    seriesName: string,
    seriesCacheKey: string,
    seasonNumber: number,
    episodeNumber: number,
    config: ServerDirectoryConfig
  ): Promise<MetadataRecord | null> {
    const epKey = makeTvEpisodeCacheKey(seriesName, seasonNumber, episodeNumber);
    if (!epKey) return null;
    const existing = metadataCache.get(epKey);
    if (existing) return existing;

    const showMeta = metadataCache.get(seriesCacheKey);
    const tmdbPlugin = isPluginEnabled(config, 'tmdb-movies');
    if (tmdbPlugin?.apiKey && showMeta?.tmdbId) {
      try {
        const epRes = await fetch(
          `https://api.themoviedb.org/3/tv/${showMeta.tmdbId}/season/${seasonNumber}/episode/${episodeNumber}?api_key=${encodeURIComponent(tmdbPlugin.apiKey)}`,
          { signal: AbortSignal.timeout(4500) }
        );
        if (epRes.ok) {
          const ep = (await epRes.json()) as {
            name?: string;
            overview?: string;
            still_path?: string;
            runtime?: number;
          };
          const rec: MetadataRecord = {
            cacheKey: epKey,
            title: ep.name || `Episode ${episodeNumber}`,
            episodeTitle: ep.name || undefined,
            episodeOverview: ep.overview || undefined,
            episodeStillUrl: ep.still_path ? `https://image.tmdb.org/t/p/w780${ep.still_path}` : undefined,
            runtimeMin: ep.runtime || undefined,
            provider: 'TMDB Episode',
            updatedAt: Date.now(),
          };
          metadataCache.set(epKey, rec);
          scheduleSaveMetadataCache();
          return rec;
        }
      } catch {
        // Fallback to TVMaze
      }
    }

    const tvmazePlugin = isPluginEnabled(config, 'tvmaze-shows');
    if (tvmazePlugin && showMeta?.tvmazeId) {
      try {
        const epRes = await fetch(
          `https://api.tvmaze.com/shows/${showMeta.tvmazeId}/episodebynumber?season=${seasonNumber}&number=${episodeNumber}`,
          { signal: AbortSignal.timeout(4500) }
        );
        if (epRes.ok) {
          const ep = (await epRes.json()) as {
            name?: string;
            summary?: string;
            runtime?: number;
            image?: { medium?: string; original?: string };
          };
          const rec: MetadataRecord = {
            cacheKey: epKey,
            title: ep.name || `Episode ${episodeNumber}`,
            episodeTitle: ep.name || undefined,
            episodeOverview: ep.summary ? ep.summary.replace(/<[^>]+>/g, '').trim() : undefined,
            episodeStillUrl: ep.image?.original || ep.image?.medium || undefined,
            runtimeMin: ep.runtime || undefined,
            provider: 'TVMaze Episode',
            updatedAt: Date.now(),
          };
          metadataCache.set(epKey, rec);
          scheduleSaveMetadataCache();
          return rec;
        }
      } catch {
        // Ignore episode fetch error
      }
    }
    return null;
  }

  let metadataBgRunning = false;
  function triggerBackgroundMetadataEnrichment(
    items: Array<{
      cacheKey: string;
      kind: string;
      libraryKey: string;
      title: string;
      seriesName?: string;
      seasonNumber?: number;
      episodeNumber?: number;
      artist?: string;
      album?: string;
      year?: string | number;
      relativePath: string;
    }>,
    config: ServerDirectoryConfig
  ) {
    if (metadataBgRunning) return;
    const missing = items.filter((i) => i.libraryKey !== 'youtube' && !metadataCache.has(i.cacheKey));
    const missingEpStills = items.filter((i) => {
      if (i.libraryKey !== 'tv' || !i.seriesName || i.seasonNumber === undefined || i.episodeNumber === undefined) {
        return false;
      }
      const epKey = makeTvEpisodeCacheKey(i.seriesName, i.seasonNumber, i.episodeNumber);
      return epKey ? !metadataCache.has(epKey) : false;
    });
    if (missing.length === 0 && missingEpStills.length === 0) return;

    metadataBgRunning = true;
    (async () => {
      let enrichedCount = 0;
      // Balance across cinema/tv, music albums, and books so music isn't starved
      const uniqueByKind: {
        cinema: typeof missing;
        music: typeof missing;
        other: typeof missing;
      } = { cinema: [], music: [], other: [] };
      const seenKeys = new Set<string>();
      for (const item of missing) {
        if (seenKeys.has(item.cacheKey)) continue;
        seenKeys.add(item.cacheKey);
        if (item.kind === 'music') {
          if (uniqueByKind.music.length < 320) uniqueByKind.music.push(item);
        } else if (item.kind === 'cinema') {
          if (uniqueByKind.cinema.length < 400) uniqueByKind.cinema.push(item);
        } else {
          if (uniqueByKind.other.length < 120) uniqueByKind.other.push(item);
        }
      }
      const balancedQueue = [
        ...uniqueByKind.cinema,
        ...uniqueByKind.music,
        ...uniqueByKind.other,
      ];
      for (const item of balancedQueue) {
        const rec = await resolveOnlineMetadata(item, config, false);
        if (rec) enrichedCount++;
        await new Promise((r) => setTimeout(r, 90));
      }
      const seenEpKeys = new Set<string>();
      for (const ep of missingEpStills) {
        if (ep.seasonNumber === undefined || ep.episodeNumber === undefined || !ep.seriesName) continue;
        const epKey = makeTvEpisodeCacheKey(ep.seriesName, ep.seasonNumber, ep.episodeNumber);
        if (!epKey || seenEpKeys.has(epKey)) continue;
        seenEpKeys.add(epKey);
        if (seenEpKeys.size > 400) break;
        const rec = await resolveTvEpisodeStill(ep.seriesName, ep.cacheKey, ep.seasonNumber, ep.episodeNumber, config);
        if (rec) enrichedCount++;
        await new Promise((r) => setTimeout(r, 90));
      }
      metadataBgRunning = false;
      if (enrichedCount > 0) {
        await scanAllServerLibraries(loadServerConfig()).catch(() => {});
      }
    })().catch(() => {
      metadataBgRunning = false;
    });
  }

  // FFmpeg / FFprobe Cross-Platform Binary Detector
  function execFileAsync(bin: string, args: string[], timeoutMs = 6000): Promise<{ stdout: string; stderr: string }> {
    return new Promise((resolve, reject) => {
      execFile(bin, args, { timeout: timeoutMs }, (err, stdout, stderr) => {
        if (err) reject(err);
        else resolve({ stdout: String(stdout || ''), stderr: String(stderr || '') });
      });
    });
  }

  async function resolveBinaryPath(preferred: string, binaryName: 'ffmpeg' | 'ffprobe'): Promise<{ path: string | null; version: string | null }> {
    const ext = process.platform === 'win32' ? '.exe' : '';
    const candidates: string[] = [];
    if (preferred) candidates.push(preferred);
    candidates.push(binaryName + ext);
    if (process.platform === 'win32') {
      const localAppData = process.env.LOCALAPPDATA || '';
      const userProfile = process.env.USERPROFILE || '';
      candidates.push(
        `C:\\ffmpeg\\bin\\${binaryName}.exe`,
        `C:\\Program Files\\ffmpeg\\bin\\${binaryName}.exe`,
        `C:\\ProgramData\\chocolatey\\bin\\${binaryName}.exe`,
        ...(userProfile ? [`${userProfile}\\scoop\\shims\\${binaryName}.exe`] : []),
        ...(localAppData ? [`${localAppData}\\Microsoft\\WinGet\\Links\\${binaryName}.exe`] : [])
      );
    } else {
      candidates.push(
        `/usr/bin/${binaryName}`,
        `/usr/local/bin/${binaryName}`,
        `/snap/bin/${binaryName}`,
        `/opt/homebrew/bin/${binaryName}`
      );
    }

    for (const candidate of candidates) {
      if (!candidate) continue;
      if (path.isAbsolute(candidate) && !fs.existsSync(candidate)) continue;
      try {
        const { stdout } = await execFileAsync(candidate, ['-version'], 3000);
        const firstLine = stdout.split(/\r?\n/)[0]?.trim() || binaryName;
        return { path: candidate, version: firstLine };
      } catch {
        // Try next candidate
      }
    }
    return { path: null, version: null };
  }

  function detectDriRenderNodes(): Array<{ path: string; writable: boolean }> {
    if (process.platform !== 'linux') return [];
    const driDir = '/dev/dri';
    if (!fs.existsSync(driDir)) return [];
    try {
      return fs
        .readdirSync(driDir)
        .filter((name) => name.startsWith('renderD'))
        .map((name) => {
          const full = path.join(driDir, name);
          let writable = false;
          try {
            fs.accessSync(full, fs.constants.R_OK | fs.constants.W_OK);
            writable = true;
          } catch {
            writable = false;
          }
          return { path: full, writable };
        });
    } catch {
      return [];
    }
  }

  const VIDEO_EXTS = new Set(['.mp4', '.mkv', '.webm', '.mov', '.m4v', '.avi', '.wmv', '.flv', '.ts', '.mpg', '.mpeg']);
  const AUDIO_EXTS = new Set([
    '.mp3',
    '.flac',
    '.m4a',
    '.opus',
    '.ogg',
    '.oga',
    '.wav',
    '.aiff',
    '.aif',
    '.aac',
    '.wma',
    '.alac',
    '.mp2',
    '.wv',
    '.ape',
    '.m4r',
  ]);
  const COMIC_EXTS = new Set(['.cbz', '.cbr']);
  const BOOK_EXTS = new Set(['.epub', '.pdf', '.mobi', '.azw3', '.cbz', '.cbr']);
  const AUDIOBOOK_EXTS = new Set(['.m4b', '.mp3', '.m4a', '.opus', '.ogg']);
  const IMAGE_EXTS = ['.jpg', '.jpeg', '.png', '.webp'];
  const GALLERY_IMAGE_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif']);
  const GALLERY_EXTS = new Set([...VIDEO_EXTS, ...GALLERY_IMAGE_EXTS]);
  const SKIP_DIRS = new Set([
    'node_modules',
    '.git',
    '@eadir',
    '$recycle.bin',
    'system volume information',
  ]);

  function makeServerFileId(filePath: string, libraryKey: string): string {
    return (
      'srv_' +
      crypto
        .createHash('sha1')
        .update(`${libraryKey}::${filePath}`)
        .digest('hex')
        .slice(0, 16)
    );
  }

  function resolveSeriesParentDir(dirPath: string, libraryKey: string): string | null {
    if (libraryKey !== 'tv') return null;
    const base = path.basename(dirPath);
    if (/^(season|s\d+|specials|extras)/i.test(base)) {
      const parent = path.dirname(dirPath);
      return parent && parent !== dirPath ? parent : null;
    }
    return null;
  }

  function findEpisodeThumbSidecar(dirPath: string, baseName: string): string | undefined {
    const names = [`${baseName}-thumb`, `${baseName}.thumb`, baseName];
    for (const n of names) {
      for (const ext of IMAGE_EXTS) {
        const p = path.join(dirPath, `${n}${ext}`);
        if (fs.existsSync(p)) return p;
      }
    }
    return undefined;
  }

  function findExactSidecarArtwork(dirPath: string, baseName: string): string | undefined {
    for (const ext of IMAGE_EXTS) {
      const exact = path.join(dirPath, `${baseName}${ext}`);
      if (fs.existsSync(exact)) return exact;
    }
    return undefined;
  }

  function findSidecarArtwork(
    dirPath: string,
    baseName: string,
    libraryKey = '',
    allowGenericInCurrentDir = true
  ): string | undefined {
    const exact = findExactSidecarArtwork(dirPath, baseName);
    if (exact) return exact;

    const genericNames = ['cover', 'folder', 'poster', 'thumbnail', 'thumb', 'albumart'];
    const dirsToCheck: string[] = [];
    if (allowGenericInCurrentDir) dirsToCheck.push(dirPath);
    const parentSeriesDir = resolveSeriesParentDir(dirPath, libraryKey);
    if (parentSeriesDir) dirsToCheck.push(parentSeriesDir);

    for (const checkDir of dirsToCheck) {
      for (const g of genericNames) {
        for (const ext of IMAGE_EXTS) {
          const candidate = path.join(checkDir, `${g}${ext}`);
          if (fs.existsSync(candidate)) return candidate;
        }
      }
    }
    return undefined;
  }

  function findSidecarBackdrop(dirPath: string, baseName: string, libraryKey = ''): string | undefined {
    const names = [`${baseName}-fanart`, `${baseName}-backdrop`, 'fanart', 'backdrop', 'extrafanart'];
    const dirsToCheck = [dirPath];
    const parentSeriesDir = resolveSeriesParentDir(dirPath, libraryKey);
    if (parentSeriesDir) dirsToCheck.push(parentSeriesDir);

    for (const checkDir of dirsToCheck) {
      for (const n of names) {
        for (const ext of IMAGE_EXTS) {
          const p = path.join(checkDir, `${n}${ext}`);
          if (fs.existsSync(p)) return p;
        }
      }
    }
    return undefined;
  }

  function findSidecarLogo(dirPath: string, baseName: string, libraryKey = ''): string | undefined {
    const names = [`${baseName}-clearlogo`, `${baseName}-logo`, 'clearlogo', 'logo'];
    const dirsToCheck = [dirPath];
    const parentSeriesDir = resolveSeriesParentDir(dirPath, libraryKey);
    if (parentSeriesDir) dirsToCheck.push(parentSeriesDir);

    for (const checkDir of dirsToCheck) {
      for (const n of names) {
        for (const ext of ['.png', '.webp', '.jpg']) {
          const p = path.join(checkDir, `${n}${ext}`);
          if (fs.existsSync(p)) return p;
        }
      }
    }
    return undefined;
  }

  function findSidecarNfo(
    dirPath: string,
    baseName: string,
    libraryKey: string
  ): { title?: string; overview?: string; year?: string; rating?: string; genres?: string[] } | null {
    const parentSeriesDir = resolveSeriesParentDir(dirPath, libraryKey);
    const candidates = [
      path.join(dirPath, `${baseName}.nfo`),
      path.join(dirPath, libraryKey === 'tv' ? 'tvshow.nfo' : 'movie.nfo'),
      ...(parentSeriesDir ? [path.join(parentSeriesDir, 'tvshow.nfo')] : []),
    ];
    for (const nfoPath of candidates) {
      if (!fs.existsSync(nfoPath)) continue;
      try {
        const xml = fs.readFileSync(nfoPath, 'utf8');
        const tag = (name: string) =>
          decodeXmlEntities(
            xml.match(new RegExp(`<${name}[^>]*>([\\s\\S]*?)<\\/${name}>`, 'i'))?.[1]?.trim() || ''
          );
        const genres = [...xml.matchAll(/<genre[^>]*>([\s\S]*?)<\/genre>/gi)]
          .map((m) => decodeXmlEntities(m[1].trim()))
          .filter(Boolean);
        return {
          title: tag('title') || undefined,
          overview: tag('plot') || tag('outline') || undefined,
          year: tag('year') || undefined,
          rating: tag('rating') || undefined,
          genres: genres.length > 0 ? genres : undefined,
        };
      } catch {
        // Ignore broken NFO
      }
    }
    return null;
  }

  function findSidecarSubtitle(dirPath: string, baseName: string): string | undefined {
    const candidates = [
      `${baseName}.vtt`,
      `${baseName}.en.vtt`,
      `${baseName}.srt`,
      `${baseName}.en.srt`,
    ];
    for (const c of candidates) {
      const full = path.join(dirPath, c);
      if (fs.existsSync(full)) return full;
    }
    return undefined;
  }

  function findSidecarLyrics(dirPath: string, baseName: string): string | undefined {
    const full = path.join(dirPath, `${baseName}.lrc`);
    return fs.existsSync(full) ? full : undefined;
  }

  function inspectYtdlpInfoJson(
    dirPath: string,
    baseName: string
  ): {
    isShort: boolean;
    aspectRatio?: number;
    width?: number;
    height?: number;
    cleanTitle?: string;
    creatorName?: string;
    creatorHandle?: string;
    creatorChannelId?: string;
    creatorUrl?: string;
    creatorPlatform?: string;
  } | null {
    const infoPath = path.join(dirPath, `${baseName}.info.json`);
    if (!fs.existsSync(infoPath)) return null;
    try {
      const stat = fs.statSync(infoPath);
      if (stat.size > 2 * 1024 * 1024) return null;
      const raw = fs.readFileSync(infoPath, 'utf8');
      const parsed = JSON.parse(raw) as {
        webpage_url?: string;
        original_url?: string;
        extractor_key?: string;
        extractor?: string;
        width?: number;
        height?: number;
        aspect_ratio?: number;
        tags?: string[];
        title?: string;
        fulltitle?: string;
        uploader?: string;
        uploader_id?: string;
        uploader_url?: string;
        channel?: string;
        channel_id?: string;
        channel_url?: string;
      };
      const urlText = `${parsed.webpage_url || ''} ${parsed.original_url || ''}`.toLowerCase();
      const extractorText = `${parsed.extractor_key || ''} ${parsed.extractor || ''}`.toLowerCase();
      const tagText = Array.isArray(parsed.tags) ? parsed.tags.join(' ').toLowerCase() : '';
      const width = typeof parsed.width === 'number' && parsed.width > 0 ? parsed.width : undefined;
      const height = typeof parsed.height === 'number' && parsed.height > 0 ? parsed.height : undefined;
      let aspectRatio =
        width && height
          ? Number((width / height).toFixed(3))
          : typeof parsed.aspect_ratio === 'number' && parsed.aspect_ratio > 0
            ? Number(parsed.aspect_ratio.toFixed(3))
            : undefined;

      const isVertical = aspectRatio !== undefined && aspectRatio > 0 && aspectRatio < 0.88;
      const isShortSource =
        urlText.includes('/shorts/') ||
        urlText.includes('tiktok.com') ||
        urlText.includes('instagram.com/reel') ||
        urlText.includes('facebook.com/reel') ||
        urlText.includes('snapchat.com/spotlight') ||
        extractorText.includes('tiktok') ||
        extractorText.includes('instagram') ||
        tagText.includes('shorts');

      let creatorPlatform: string | undefined;
      if (extractorText.includes('tiktok') || urlText.includes('tiktok.com')) creatorPlatform = 'tiktok';
      else if (extractorText.includes('instagram') || urlText.includes('instagram.com')) creatorPlatform = 'instagram';
      else if (extractorText.includes('youtube') || urlText.includes('youtube.com') || urlText.includes('youtu.be')) {
        creatorPlatform = 'youtube';
      }

      const rawUploaderId = (parsed.uploader_id || '').trim();
      const creatorHandle = rawUploaderId
        ? rawUploaderId.startsWith('@')
          ? rawUploaderId
          : `@${rawUploaderId}`
        : parsed.uploader || parsed.channel
          ? `@${(parsed.uploader || parsed.channel || '').replace(/\s+/g, '')}`
          : undefined;

      return {
        isShort: Boolean(isVertical || isShortSource),
        aspectRatio,
        width,
        height,
        cleanTitle: (parsed.fulltitle || parsed.title || '').trim() || undefined,
        creatorName: (parsed.channel || parsed.uploader || '').trim() || undefined,
        creatorHandle,
        creatorChannelId: (parsed.channel_id || '').trim() || undefined,
        creatorUrl: (parsed.channel_url || parsed.uploader_url || '').trim() || undefined,
        creatorPlatform,
      };
    } catch {
      return null;
    }
  }

  async function probeVideoDimensions(
    ffprobePath: string,
    filePath: string
  ): Promise<{ width: number; height: number; aspectRatio: number; isShort: boolean } | null> {
    try {
      const { stdout } = await execFileAsync(
        ffprobePath,
        [
          '-v',
          'quiet',
          '-print_format',
          'json',
          '-select_streams',
          'v:0',
          '-show_entries',
          'stream=width,height',
          filePath,
        ],
        4500
      );
      const parsed = JSON.parse(stdout) as {
        streams?: Array<{ width?: number; height?: number }>;
      };
      const stream = parsed.streams?.[0];
      const width = typeof stream?.width === 'number' ? stream.width : 0;
      const height = typeof stream?.height === 'number' ? stream.height : 0;
      if (width <= 0 || height <= 0) return null;
      const aspectRatio = Number((width / height).toFixed(3));
      return {
        width,
        height,
        aspectRatio,
        isShort: aspectRatio < 0.88,
      };
    } catch {
      return null;
    }
  }

  let dimensionBgRunning = false;
  function triggerBackgroundDimensionProbe(
    candidates: Array<{ id: string; filePath: string; title: string }>,
    config: ServerDirectoryConfig
  ) {
    if (dimensionBgRunning) return;
    const uncached = candidates.filter((c) => !metadataCache.has(`dim::${c.id}`));
    if (uncached.length === 0) return;

    dimensionBgRunning = true;
    (async () => {
      const ffprobe = await resolveBinaryPath(config.transcoding?.ffprobePath || '', 'ffprobe');
      if (!ffprobe.path) {
        dimensionBgRunning = false;
        return;
      }
      for (const item of uncached.slice(0, 40)) {
        if (!fs.existsSync(item.filePath)) continue;
        const dims = await probeVideoDimensions(ffprobe.path, item.filePath);
        if (dims) {
          metadataCache.set(`dim::${item.id}`, {
            cacheKey: `dim::${item.id}`,
            title: item.title,
            width: dims.width,
            height: dims.height,
            aspectRatio: dims.aspectRatio,
            isShort: dims.isShort,
            provider: 'ffprobe-dim',
            updatedAt: Date.now(),
          });
          scheduleSaveMetadataCache();
        }
        await new Promise((r) => setTimeout(r, 40));
      }
      dimensionBgRunning = false;
    })().catch(() => {
      dimensionBgRunning = false;
    });
  }

  const MIXED_CUSTOM_EXTS = new Set([
    ...VIDEO_EXTS,
    ...AUDIO_EXTS,
    ...COMIC_EXTS,
    ...BOOK_EXTS,
    ...AUDIOBOOK_EXTS,
    ...GALLERY_IMAGE_EXTS,
  ]);

  function getScanConfigForCustomKind(kind: CustomLibraryKind): {
    allowedExts: Set<string>;
    scanKind: 'cinema' | 'music' | 'book' | 'audiobook' | 'mixed';
    parserMode: CustomLibraryKind;
  } {
    switch (kind) {
      case 'tv':
        return { allowedExts: VIDEO_EXTS, scanKind: 'cinema', parserMode: 'tv' };
      case 'youtube':
        return { allowedExts: VIDEO_EXTS, scanKind: 'cinema', parserMode: 'youtube' };
      case 'shorts':
        return { allowedExts: GALLERY_EXTS, scanKind: 'cinema', parserMode: 'shorts' };
      case 'music':
        return { allowedExts: AUDIO_EXTS, scanKind: 'music', parserMode: 'music' };
      case 'comics':
        return { allowedExts: COMIC_EXTS, scanKind: 'book', parserMode: 'comics' };
      case 'books':
        return { allowedExts: BOOK_EXTS, scanKind: 'book', parserMode: 'books' };
      case 'audiobooks':
        return { allowedExts: AUDIOBOOK_EXTS, scanKind: 'audiobook', parserMode: 'audiobooks' };
      case 'mixed':
        return { allowedExts: MIXED_CUSTOM_EXTS, scanKind: 'mixed', parserMode: 'mixed' };
      case 'movies':
      default:
        return { allowedExts: VIDEO_EXTS, scanKind: 'cinema', parserMode: 'movies' };
    }
  }

  async function scanDirectoryLibrary(
    rootDir: string,
    libraryKey: string,
    allowedExts: Set<string>,
    kind: 'cinema' | 'music' | 'book' | 'audiobook' | 'mixed',
    config: ServerDirectoryConfig,
    options?: {
      parserMode?: CustomLibraryKind | 'gallery';
      excludeDirs?: string[];
    }
  ) {
    const items: Array<{
      id: string;
      kind: 'cinema' | 'music' | 'book' | 'audiobook';
      sourceLibrary: string;
      filename: string;
      extension: string;
      relativePath: string;
      sizeBytes: number;
      modifiedAt: string;
      title: string;
      seriesName?: string;
      seasonNumber?: number;
      episodeNumber?: number;
      episodeTitle?: string;
      artist?: string;
      albumArtist?: string;
      album?: string;
      albumSort?: string;
      trackNumber?: number;
      trackTotal?: number;
      discNumber?: number;
      discTotal?: number;
      releaseType?: ServerMusicReleaseType;
      releaseTypesRaw?: string[];
      releaseStatus?: string;
      isCompilation?: boolean;
      releaseTypeSource?: 'tag' | 'inferred';
      durationSec?: number;
      year?: string | number;
      description?: string;
      tagline?: string;
      runtimeMin?: number;
      cast?: string[];
      genres?: string[];
      rating?: string;
      isShort?: boolean;
      aspectRatio?: number;
      mediaType?: 'video' | 'image';
      creatorHandle?: string;
      creatorChannelId?: string;
      creatorUrl?: string;
      creatorPlatform?: string;
      collectionName?: string;
      trailerKey?: string;
      trailerUrl?: string;
      streamUrl: string;
      downloadUrl: string;
      artworkUrl?: string;
      thumbUrl?: string;
      backdropUrl?: string;
      logoUrl?: string;
      subtitleUrl?: string;
      lyricsUrl?: string;
      chaptersUrl?: string;
      pagesUrl?: string;
      _cacheKey?: string;
      _fullPath?: string;
      _rootDir?: string;
    }> = [];

    if (!rootDir) return { items, error: undefined as string | undefined };

    const resolvedRoot = path.resolve(rootDir);
    if (!fs.existsSync(resolvedRoot)) {
      return { items, error: `Directory not found: ${resolvedRoot}` };
    }

    let statRoot: fs.Stats;
    try {
      statRoot = fs.statSync(resolvedRoot);
    } catch {
      return { items, error: `Cannot access directory: ${resolvedRoot}` };
    }
    if (!statRoot.isDirectory()) {
      return { items, error: `Not a directory: ${resolvedRoot}` };
    }

    const excludeSet = new Set(
      (options?.excludeDirs || [])
        .map((d) => d.trim())
        .filter(Boolean)
        .map((d) => path.resolve(d))
        .filter((d) => d !== resolvedRoot)
    );
    const effectiveMode = options?.parserMode || (libraryKey as CustomLibraryKind | 'gallery');
    const useEmbeddedTags = Boolean(isPluginEnabled(config, 'embedded-tags'));
    const rootFolderName = path.basename(resolvedRoot) || libraryKey;
    const queue: string[] = [resolvedRoot];
    const MAX_ITEMS = kind === 'music' || kind === 'audiobook' ? 100000 : 25000;

    interface CollectedScanEntry {
      entryName: string;
      fullPath: string;
      currentDir: string;
      ext: string;
      fileStat: fs.Stats;
      itemKind: 'cinema' | 'music' | 'book' | 'audiobook';
      baseName: string;
      relFromRoot: string;
      relativePath: string;
      relParts: string[];
      parentFolder?: string;
      grandparentFolder?: string;
      isYtMode: boolean;
      tagCacheKey: string;
      parsedTag?: CachedAudioTag;
    }

    const collected: CollectedScanEntry[] = [];

    while (queue.length > 0 && collected.length < MAX_ITEMS) {
      const currentDir = queue.shift()!;
      if (excludeSet.has(path.resolve(currentDir))) continue;

      let entries: fs.Dirent[] = [];
      try {
        entries = fs.readdirSync(currentDir, { withFileTypes: true });
      } catch {
        continue;
      }

      for (const entry of entries) {
        if (collected.length >= MAX_ITEMS) break;
        if (entry.name.startsWith('.')) continue;

        const fullPath = path.join(currentDir, entry.name);
        if (entry.isDirectory()) {
          if (excludeSet.has(path.resolve(fullPath))) continue;
          if (!SKIP_DIRS.has(entry.name.toLowerCase())) {
            queue.push(fullPath);
          }
          continue;
        }

        if (!entry.isFile()) continue;
        const ext = path.extname(entry.name).toLowerCase();
        if (!allowedExts.has(ext)) continue;

        let fileStat: fs.Stats;
        try {
          fileStat = fs.statSync(fullPath);
        } catch {
          continue;
        }

        let itemKind: 'cinema' | 'music' | 'book' | 'audiobook';
        if (kind === 'mixed') {
          if (AUDIO_EXTS.has(ext)) itemKind = 'music';
          else if (ext === '.m4b') itemKind = 'audiobook';
          else if (COMIC_EXTS.has(ext) || BOOK_EXTS.has(ext)) itemKind = 'book';
          else itemKind = 'cinema';
        } else {
          itemKind = kind;
        }

        const baseName = entry.name.slice(0, entry.name.length - ext.length);
        const relFromRoot = path.relative(resolvedRoot, fullPath).replace(/\\/g, '/');
        const isYtMode = effectiveMode === 'youtube' || effectiveMode === 'gallery' || effectiveMode === 'shorts';
        const relativePath = isYtMode ? `${rootFolderName}/${relFromRoot}` : relFromRoot;
        const relParts = relFromRoot.split('/').filter(Boolean);
        const parentFolder = relParts.length > 1 ? relParts[relParts.length - 2] : undefined;
        const grandparentFolder = relParts.length > 2 ? relParts[relParts.length - 3] : undefined;

        // Guard TV Scans against picking up nested YouTube/yt-dlp downloads inside shared folders
        if (effectiveMode === 'tv') {
          const pathLowerCheck = relFromRoot.toLowerCase();
          const hasYtTag =
            /\[[A-Za-z0-9_-]{11}\]/.test(baseName) ||
            pathLowerCheck.includes('/youtube/') ||
            pathLowerCheck.includes('yt-dlp') ||
            fs.existsSync(path.join(currentDir, `${baseName}.info.json`));
          const isYearDateSocial =
            Boolean(parentFolder && /^(19\d{2}|20\d{2})$/.test(parentFolder)) &&
            /^(19\d{2}|20\d{2})(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])[\s._-]/.test(baseName);
          if (hasYtTag || isYearDateSocial) {
            continue;
          }
        }

        const tagCacheKey = `${fullPath}::${fileStat.size}::${Math.trunc(fileStat.mtimeMs)}`;
        const rawCachedTag =
          useEmbeddedTags && (itemKind === 'music' || itemKind === 'audiobook')
            ? audioTagCache.get(tagCacheKey)
            : undefined;
        const cachedTag =
          rawCachedTag && rawCachedTag.tagSchemaVersion === AUDIO_TAG_SCHEMA_VERSION
            ? rawCachedTag
            : undefined;

        collected.push({
          entryName: entry.name,
          fullPath,
          currentDir,
          ext,
          fileStat,
          itemKind,
          baseName,
          relFromRoot,
          relativePath,
          relParts,
          parentFolder,
          grandparentFolder,
          isYtMode,
          tagCacheKey,
          parsedTag: cachedTag,
        });
      }
    }

    // Parse uncached audio metadata in bounded concurrent batches so multi-thousand track libraries scan quickly
    if (useEmbeddedTags) {
      const uncachedAudio = collected.filter(
        (c) => (c.itemKind === 'music' || c.itemKind === 'audiobook') && !c.parsedTag
      );
      if (uncachedAudio.length > 0) {
        let cursor = 0;
        let audioCacheDirty = false;
        const CONCURRENCY = 10;
        const workers = Array.from(
          { length: Math.min(CONCURRENCY, uncachedAudio.length) },
          async () => {
            while (cursor < uncachedAudio.length) {
              const idx = cursor++;
              const rec = uncachedAudio[idx];
              if (!rec) break;
              try {
                const skipCovers = rec.fileStat.size > 512 * 1024 * 1024;
                const meta = await parseFile(rec.fullPath, { skipCovers, duration: true });
                const resolvedArtist =
                  meta.common.artist?.trim() ||
                  meta.common.artists?.filter(Boolean).join(', ') ||
                  meta.common.albumArtist?.trim() ||
                  meta.common.albumArtists?.filter(Boolean).join(', ') ||
                  undefined;
                const resolvedAlbumArtist =
                  meta.common.albumArtist?.trim() ||
                  meta.common.albumArtists?.filter(Boolean).join(', ') ||
                  undefined;
                let parsedYear: string | number | undefined;
                if (meta.common.year) {
                  parsedYear = meta.common.year;
                } else if (meta.common.originalYear) {
                  parsedYear = meta.common.originalYear;
                } else if (meta.common.date || meta.common.releaseDate) {
                  const yrMatch = String(meta.common.date || meta.common.releaseDate).match(
                    /\b(19\d{2}|20\d{2})\b/
                  );
                  if (yrMatch) parsedYear = Number(yrMatch[1]);
                }
                const validPics = (meta.common.picture || []).filter(
                  (p) => p && p.data && p.data.length > 0
                );
                const relTags = extractServerReleaseTags(meta);
                const parsed: CachedAudioTag = {
                  tagSchemaVersion: AUDIO_TAG_SCHEMA_VERSION,
                  title: meta.common.title?.trim() || undefined,
                  artist: resolvedArtist,
                  albumArtist: resolvedAlbumArtist,
                  album: meta.common.album?.trim() || undefined,
                  albumSort: meta.common.albumSort?.trim() || undefined,
                  trackNumber:
                    typeof meta.common.trackNumber === 'number' && meta.common.trackNumber > 0
                      ? meta.common.trackNumber
                      : undefined,
                  trackTotal:
                    typeof meta.common.trackTotal === 'number' && meta.common.trackTotal > 0
                      ? meta.common.trackTotal
                      : undefined,
                  discNumber:
                    typeof meta.common.discNumber === 'number' && meta.common.discNumber > 0
                      ? meta.common.discNumber
                      : undefined,
                  discTotal:
                    typeof meta.common.discTotal === 'number' && meta.common.discTotal > 0
                      ? meta.common.discTotal
                      : undefined,
                  releaseType: relTags.releaseType,
                  releaseTypesRaw: relTags.releaseTypesRaw,
                  releaseStatus: relTags.releaseStatus,
                  isCompilation: relTags.isCompilation,
                  releaseTypeSource: relTags.releaseTypeSource,
                  durationSec:
                    typeof meta.format.duration === 'number' && meta.format.duration > 0
                      ? Math.round(meta.format.duration)
                      : undefined,
                  year: parsedYear,
                  genres: meta.common.genres?.length ? meta.common.genres : undefined,
                  hasEmbeddedCover: skipCovers ? undefined : validPics.length > 0,
                };
                rec.parsedTag = parsed;
                audioTagCache.set(rec.tagCacheKey, parsed);
                audioCacheDirty = true;
              } catch {
                const emptyTag: CachedAudioTag = { tagSchemaVersion: AUDIO_TAG_SCHEMA_VERSION };
                rec.parsedTag = emptyTag;
                audioTagCache.set(rec.tagCacheKey, emptyTag);
                audioCacheDirty = true;
              }
            }
          }
        );
        await Promise.all(workers);
        if (audioCacheDirty) {
          scheduleSaveAudioTagCache();
        }
      }
    }

    for (const c of collected) {
      const {
        entryName,
        fullPath,
        currentDir,
        ext,
        fileStat,
        itemKind,
        baseName,
        relativePath,
        relParts,
        parentFolder,
        grandparentFolder,
        isYtMode,
        parsedTag,
      } = c;

      const id = makeServerFileId(fullPath, libraryKey);
      const isGalleryImage =
        (effectiveMode === 'gallery' || effectiveMode === 'shorts' || effectiveMode === 'mixed') &&
        GALLERY_IMAGE_EXTS.has(ext);
      const mediaType: 'video' | 'image' | undefined =
        effectiveMode === 'gallery' || effectiveMode === 'shorts' || isGalleryImage
          ? isGalleryImage
            ? 'image'
            : 'video'
          : undefined;
      const artworkLibHint =
        effectiveMode === 'tv' ? 'tv' : effectiveMode === 'youtube' ? 'youtube' : libraryKey;
      const isLooseRootAudio =
        (itemKind === 'music' || itemKind === 'audiobook') && path.resolve(currentDir) === resolvedRoot;
      const exactArtworkPath = isGalleryImage
        ? fullPath
        : findExactSidecarArtwork(currentDir, baseName);
      const artworkPath = isGalleryImage
        ? fullPath
        : findSidecarArtwork(currentDir, baseName, artworkLibHint, !isLooseRootAudio);
      const thumbPath =
        effectiveMode === 'tv' && !isGalleryImage
          ? findEpisodeThumbSidecar(currentDir, baseName)
          : undefined;
      const backdropPath =
        itemKind === 'cinema' && !isGalleryImage
          ? findSidecarBackdrop(currentDir, baseName, artworkLibHint)
          : undefined;
      const logoPath =
        itemKind === 'cinema' && !isGalleryImage
          ? findSidecarLogo(currentDir, baseName, artworkLibHint)
          : undefined;
      const subtitlePath =
        itemKind === 'cinema' && !isGalleryImage
          ? findSidecarSubtitle(currentDir, baseName)
          : undefined;
      const lyricsPath = itemKind === 'music' ? findSidecarLyrics(currentDir, baseName) : undefined;

      let title = baseName;
      let seriesName: string | undefined;
      let seasonNumber: number | undefined;
      let episodeNumber: number | undefined;
      let episodeTitle: string | undefined;
      let artist: string | undefined;
      let albumArtist: string | undefined;
      let album: string | undefined;
      let albumSort: string | undefined;
      let trackNumber: number | undefined;
      let trackTotal: number | undefined;
      let discNumber: number | undefined;
      let discTotal: number | undefined;
      let releaseType: ServerMusicReleaseType | undefined;
      let releaseTypesRaw: string[] | undefined;
      let releaseStatus: string | undefined;
      let isCompilation: boolean | undefined;
      let releaseTypeSource: 'tag' | 'inferred' | undefined;
      let durationSec: number | undefined;
      let year: string | number | undefined;
      let overview: string | undefined;
      let tagline: string | undefined;
      let runtimeMin: number | undefined;
      let cast: string[] | undefined;
      let genres: string[] | undefined;
      let rating: string | undefined;
      let hasEmbeddedCover: boolean | undefined = undefined;

      if (itemKind === 'music' || itemKind === 'audiobook') {
        const isDiscDir = Boolean(
          parentFolder && /^(?:cd|disc|disk|vol|volume)\s*0*\d+$/i.test(parentFolder)
        );
        const effectiveAlbumFolder = isDiscDir && grandparentFolder ? grandparentFolder : parentFolder;
        const folderSplit = effectiveAlbumFolder?.includes(' - ')
          ? effectiveAlbumFolder.split(' - ').map((s) => s.trim())
          : null;
        artist =
          (isDiscDir ? relParts[relParts.length - 4] : grandparentFolder) ||
          (folderSplit && folderSplit[0]) ||
          undefined;
        album = (folderSplit && folderSplit.slice(1).join(' - ')) || effectiveAlbumFolder || 'Single';

        if (parsedTag) {
          if (parsedTag.title) title = parsedTag.title;
          if (parsedTag.artist) artist = parsedTag.artist;
          else if (parsedTag.albumArtist) artist = parsedTag.albumArtist;
          if (parsedTag.albumArtist) albumArtist = parsedTag.albumArtist;
          if (parsedTag.album) album = parsedTag.album;
          if (parsedTag.albumSort) albumSort = parsedTag.albumSort;
          if (typeof parsedTag.trackNumber === 'number' && parsedTag.trackNumber > 0) {
            trackNumber = parsedTag.trackNumber;
          }
          if (typeof parsedTag.trackTotal === 'number' && parsedTag.trackTotal > 0) {
            trackTotal = parsedTag.trackTotal;
          }
          if (typeof parsedTag.discNumber === 'number' && parsedTag.discNumber > 0) {
            discNumber = parsedTag.discNumber;
          }
          if (typeof parsedTag.discTotal === 'number' && parsedTag.discTotal > 0) {
            discTotal = parsedTag.discTotal;
          }
          if (parsedTag.releaseType) releaseType = parsedTag.releaseType;
          if (parsedTag.releaseTypesRaw?.length) releaseTypesRaw = parsedTag.releaseTypesRaw;
          if (parsedTag.releaseStatus) releaseStatus = parsedTag.releaseStatus;
          if (parsedTag.isCompilation) isCompilation = parsedTag.isCompilation;
          if (parsedTag.releaseTypeSource) releaseTypeSource = parsedTag.releaseTypeSource;
          if (parsedTag.year) year = parsedTag.year;
          if (parsedTag.genres?.length) genres = parsedTag.genres;
          if (typeof parsedTag.durationSec === 'number' && parsedTag.durationSec > 0) {
            durationSec = parsedTag.durationSec;
            runtimeMin = Math.max(1, Math.round(parsedTag.durationSec / 60));
          }
          if (typeof parsedTag.hasEmbeddedCover === 'boolean') {
            hasEmbeddedCover = parsedTag.hasEmbeddedCover;
          }
        }

        if (!artist) {
          const parsedTrack = normalizeArtistTrackString(baseName);
          if (parsedTrack.artist) {
            artist = parsedTrack.artist;
            if (title === baseName) title = parsedTrack.trackTitle;
          }
        }
        if (!albumArtist && artist) albumArtist = artist;
        if (!releaseType) {
          const inferredType = inferServerReleaseType({
            album,
            albumArtist,
            relativePath,
            trackNumber,
            trackTotal,
            discTotal,
            isCompilation,
          });
          if (inferredType) {
            releaseType = inferredType;
            releaseTypeSource = 'inferred';
          }
        }
      } else if (isYtMode) {
        artist = parentFolder;
        title = baseName.replace(/\s*\[[A-Za-z0-9_-]{11}\]\s*$/g, '').trim() || baseName;
      } else if (itemKind === 'cinema') {
        const parsed = parseTitleAndYear(baseName);
        year = parsed.year;
        if (effectiveMode === 'tv') {
          const tvParsed = parseTvEpisodeServer(relativePath, baseName);
          seriesName = tvParsed.seriesName;
          seasonNumber = tvParsed.seasonNumber;
          episodeNumber = tvParsed.episodeNumber;
          episodeTitle = tvParsed.episodeTitle;
          title = tvParsed.cleanDisplayTitle;
        } else {
          title = parsed.cleanTitle || baseName;
        }
        if (useEmbeddedTags) {
          const nfo = findSidecarNfo(currentDir, baseName, artworkLibHint);
          if (nfo) {
            if (effectiveMode === 'tv') {
              if (nfo.title && episodeTitle === seriesName) episodeTitle = nfo.title;
            } else if (nfo.title) {
              title = nfo.title;
            }
            if (nfo.overview) overview = nfo.overview;
            if (nfo.year) year = nfo.year;
            if (nfo.rating) rating = nfo.rating;
            if (nfo.genres) genres = nfo.genres;
          }
        }
      }

      const cacheKey = makeMetadataCacheKey({
        kind: itemKind,
        libraryKey: effectiveMode === 'tv' ? 'tv' : artworkLibHint,
        title,
        artist,
        albumArtist,
        album,
        year,
        relativePath,
      });
      const idOverride = metadataCache.get(`id::${id}`);
      const cachedMeta = idOverride || metadataCache.get(cacheKey);
      const epCacheKey =
        effectiveMode === 'tv' && seriesName
          ? makeTvEpisodeCacheKey(seriesName, seasonNumber, episodeNumber)
          : null;
      const cachedEpMeta = epCacheKey ? metadataCache.get(epCacheKey) : undefined;

      if (idOverride) {
        if (idOverride.title) title = idOverride.title;
        if (idOverride.seriesName) seriesName = idOverride.seriesName;
        if (idOverride.artist !== undefined) artist = idOverride.artist || undefined;
        if (idOverride.album !== undefined) album = idOverride.album || undefined;
        if (idOverride.year !== undefined) year = idOverride.year || undefined;
        if (idOverride.overview !== undefined) overview = idOverride.overview || undefined;
        if (idOverride.tagline !== undefined) tagline = idOverride.tagline || undefined;
        if (idOverride.runtimeMin !== undefined) runtimeMin = idOverride.runtimeMin;
        if (idOverride.cast !== undefined) cast = idOverride.cast;
        if (idOverride.genres !== undefined) genres = idOverride.genres;
        if (idOverride.rating !== undefined) rating = idOverride.rating || undefined;
      } else if (cachedMeta) {
        if (effectiveMode === 'movies' && cachedMeta.title) {
          title = cachedMeta.title;
        }
        if (effectiveMode === 'tv' && cachedMeta.seriesName) {
          seriesName = cachedMeta.seriesName;
        }
        if (!artist && cachedMeta.artist) artist = cachedMeta.artist;
        if ((!album || album === 'Single') && cachedMeta.album) album = cachedMeta.album;
        if (!year && cachedMeta.year) year = cachedMeta.year;
        if (!overview && cachedMeta.overview) overview = cachedMeta.overview;
        if (!tagline && cachedMeta.tagline) tagline = cachedMeta.tagline;
        if (!runtimeMin && cachedMeta.runtimeMin) runtimeMin = cachedMeta.runtimeMin;
        if (!cast && cachedMeta.cast) cast = cachedMeta.cast;
        if (!genres && cachedMeta.genres) genres = cachedMeta.genres;
        if (!rating && cachedMeta.rating) rating = cachedMeta.rating;
      }

      if (effectiveMode === 'tv' && cachedEpMeta) {
        if (cachedEpMeta.episodeTitle) {
          episodeTitle = cachedEpMeta.episodeTitle;
          const code =
            seasonNumber !== undefined && episodeNumber !== undefined
              ? `S${String(seasonNumber).padStart(2, '0')}E${String(episodeNumber).padStart(2, '0')}`
              : '';
          title = code ? `${code} · ${episodeTitle}` : episodeTitle;
        }
        if (cachedEpMeta.episodeOverview) overview = cachedEpMeta.episodeOverview;
        if (!runtimeMin && cachedEpMeta.runtimeMin) runtimeMin = cachedEpMeta.runtimeMin;
      }

      const posterUrl = cachedMeta?.posterUrl;
      const episodeStillUrl = cachedEpMeta?.episodeStillUrl;
      const backdropUrl = cachedMeta?.backdropUrl;
      const logoUrl = cachedMeta?.logoUrl;
      const manualPoster = Boolean(idOverride?.posterUrl);
      const manualBackdrop = Boolean(idOverride?.backdropUrl);
      const manualLogo = Boolean(idOverride?.logoUrl);

      const hayLower = `${title} ${entryName} ${relativePath}`.toLowerCase();
      const dimRecord = isYtMode ? metadataCache.get(`dim::${id}`) : undefined;
      const infoMeta =
        isYtMode && !isGalleryImage ? inspectYtdlpInfoJson(currentDir, baseName) : null;
      if (infoMeta?.cleanTitle && !idOverride) {
        title = infoMeta.cleanTitle;
      }
      if (infoMeta?.creatorName) {
        artist = infoMeta.creatorName;
      }
      const creatorHandle = infoMeta?.creatorHandle;
      const creatorChannelId = infoMeta?.creatorChannelId;
      const creatorUrl = infoMeta?.creatorUrl;
      const creatorPlatform = infoMeta?.creatorPlatform;
      const collectionName = cachedMeta?.collectionName;
      const trailerKey = cachedMeta?.trailerKey;
      const trailerUrl = cachedMeta?.trailerUrl;

      const aspectRatio = dimRecord?.aspectRatio ?? infoMeta?.aspectRatio;
      const isShort =
        ((effectiveMode === 'gallery' || effectiveMode === 'shorts') && !isGalleryImage) ||
        Boolean(dimRecord?.isShort) ||
        Boolean(infoMeta?.isShort) ||
        (typeof aspectRatio === 'number' && aspectRatio > 0 && aspectRatio < 0.88) ||
        hayLower.includes('#short') ||
        hayLower.includes('/shorts/') ||
        hayLower.includes('/tiktok/') ||
        hayLower.includes('tiktok') ||
        hayLower.includes('reels');

      serverFileIndex.set(id, {
        id,
        filePath: fullPath,
        libraryKey,
        kind: itemKind,
        title,
        seriesName,
        seasonNumber,
        episodeNumber,
        episodeTitle,
        artist,
        albumArtist,
        album,
        albumSort,
        trackNumber,
        trackTotal,
        discNumber,
        discTotal,
        releaseType,
        releaseTypesRaw,
        releaseStatus,
        isCompilation,
        releaseTypeSource,
        durationSec,
        year,
        overview,
        tagline,
        runtimeMin,
        cast,
        genres,
        rating,
        artworkPath,
        exactArtworkPath,
        thumbPath,
        backdropPath,
        logoPath,
        posterUrl,
        episodeStillUrl,
        backdropUrl,
        logoUrl,
        manualPoster,
        manualBackdrop,
        manualLogo,
        subtitlePath,
        lyricsPath,
        extension: ext,
        isShort,
        aspectRatio,
        mediaType,
        creatorHandle,
        creatorChannelId,
        creatorUrl,
        creatorPlatform,
        collectionName,
        trailerKey,
        trailerUrl,
        hasEmbeddedCover,
        mtimeMs: Math.trunc(fileStat.mtimeMs),
        sizeBytes: fileStat.size,
      });

      const artVersion =
        cachedMeta?.updatedAt ||
        (itemKind === 'music' || itemKind === 'audiobook' ? Math.trunc(fileStat.mtimeMs) : '');
      const stamp = artVersion ? `&v=${artVersion}` : '';
      const hasVideoThumbCapability = itemKind === 'cinema' && !isGalleryImage && VIDEO_EXTS.has(ext);
      const resolvedArtworkUrl =
        artworkPath ||
        exactArtworkPath ||
        hasEmbeddedCover ||
        posterUrl ||
        hasVideoThumbCapability ||
        itemKind === 'music' ||
        itemKind === 'audiobook'
          ? `/api/server/artwork?id=${encodeURIComponent(id)}${stamp}`
          : undefined;
      const resolvedThumbUrl = hasVideoThumbCapability
        ? `/api/server/artwork?id=${encodeURIComponent(id)}&variant=thumb${stamp}`
        : resolvedArtworkUrl;
      const resolvedBackdropUrl =
        backdropPath || backdropUrl || hasVideoThumbCapability
          ? `/api/server/artwork?id=${encodeURIComponent(id)}&variant=backdrop${stamp}`
          : undefined;
      const resolvedLogoUrl =
        logoPath || logoUrl
          ? `/api/server/artwork?id=${encodeURIComponent(id)}&variant=logo${stamp}`
          : undefined;

      items.push({
        id,
        kind: itemKind,
        sourceLibrary: libraryKey,
        filename: entryName,
        extension: ext,
        relativePath,
        sizeBytes: fileStat.size,
        modifiedAt: fileStat.mtime.toISOString(),
        title,
        seriesName,
        seasonNumber,
        episodeNumber,
        episodeTitle,
        artist: artist || (itemKind === 'music' ? 'Unknown Artist' : undefined),
        albumArtist: albumArtist || (itemKind === 'music' ? artist || 'Unknown Artist' : undefined),
        album: itemKind === 'music' ? album || 'Single' : undefined,
        albumSort,
        trackNumber,
        trackTotal,
        discNumber,
        discTotal,
        releaseType,
        releaseTypesRaw,
        releaseStatus,
        isCompilation,
        releaseTypeSource,
        durationSec,
        year,
        description: overview,
        tagline,
        runtimeMin,
        cast,
        genres,
        rating,
        isShort,
        aspectRatio,
        mediaType,
        creatorHandle,
        creatorChannelId,
        creatorUrl,
        creatorPlatform,
        collectionName,
        trailerKey,
        trailerUrl,
        streamUrl: `/api/server/stream?id=${encodeURIComponent(id)}`,
        downloadUrl: `/api/server/stream?id=${encodeURIComponent(id)}&download=1`,
        artworkUrl: resolvedArtworkUrl,
        thumbUrl: resolvedThumbUrl,
        backdropUrl: resolvedBackdropUrl,
        logoUrl: resolvedLogoUrl,
        subtitleUrl: subtitlePath
          ? `/api/server/subtitle?id=${encodeURIComponent(id)}`
          : undefined,
        lyricsUrl:
          itemKind === 'music' || lyricsPath
            ? `/api/server/lyrics?id=${encodeURIComponent(id)}`
            : undefined,
        chaptersUrl:
          ext === '.epub' ? `/api/server/epub/chapters?id=${encodeURIComponent(id)}` : undefined,
        pagesUrl:
          ext === '.cbz' ? `/api/server/cbz/pages?id=${encodeURIComponent(id)}` : undefined,
        _cacheKey: cacheKey,
        _fullPath: fullPath,
        _rootDir: resolvedRoot,
      });
    }

    const sortMusicByMetadata = (
      a: {
        albumArtist?: string;
        artist?: string;
        albumSort?: string;
        album?: string;
        discNumber?: number;
        trackNumber?: number;
        title: string;
      },
      b: {
        albumArtist?: string;
        artist?: string;
        albumSort?: string;
        album?: string;
        discNumber?: number;
        trackNumber?: number;
        title: string;
      }
    ) => {
      const artCmp = (a.albumArtist || a.artist || '').localeCompare(
        b.albumArtist || b.artist || '',
        undefined,
        { sensitivity: 'base' }
      );
      if (artCmp !== 0) return artCmp;
      const albCmp = (a.albumSort || a.album || '').localeCompare(
        b.albumSort || b.album || '',
        undefined,
        { numeric: true, sensitivity: 'base' }
      );
      if (albCmp !== 0) return albCmp;
      const discA = a.discNumber && a.discNumber > 0 ? a.discNumber : 1;
      const discB = b.discNumber && b.discNumber > 0 ? b.discNumber : 1;
      if (discA !== discB) return discA - discB;
      const hasTrackA = typeof a.trackNumber === 'number' && a.trackNumber > 0;
      const hasTrackB = typeof b.trackNumber === 'number' && b.trackNumber > 0;
      if (hasTrackA && hasTrackB && a.trackNumber !== b.trackNumber) {
        return a.trackNumber! - b.trackNumber!;
      }
      if (hasTrackA !== hasTrackB) return hasTrackA ? -1 : 1;
      return a.title.localeCompare(b.title, undefined, { numeric: true, sensitivity: 'base' });
    };

    if (kind === 'music' || kind === 'audiobook') {
      items.sort(sortMusicByMetadata);
    } else {
      items.sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt));
    }
    return { items, error: undefined as string | undefined };
  }

  async function scanMultipleDirectoriesLibrary(
    dirs: string[],
    libraryKey: string,
    allowedExts: Set<string>,
    kind: 'cinema' | 'music' | 'book' | 'audiobook' | 'mixed',
    config: ServerDirectoryConfig,
    options?: {
      parserMode?: CustomLibraryKind | 'gallery';
      excludeDirs?: string[];
    }
  ) {
    if (!dirs || dirs.length === 0) {
      return { items: [], error: undefined as string | undefined };
    }
    const results = await Promise.all(
      dirs.map((d) => scanDirectoryLibrary(d, libraryKey, allowedExts, kind, config, options))
    );
    const deduped = new Map<string, (typeof results)[number]['items'][number]>();
    const errs: string[] = [];
    for (const r of results) {
      if (r.error) errs.push(r.error);
      for (const item of r.items) {
        if (!deduped.has(item.id)) deduped.set(item.id, item);
      }
    }
    const items = Array.from(deduped.values()).sort((a, b) => {
      if (kind === 'music' || kind === 'audiobook') {
        const artCmp = (a.albumArtist || a.artist || '').localeCompare(
          b.albumArtist || b.artist || '',
          undefined,
          { sensitivity: 'base' }
        );
        if (artCmp !== 0) return artCmp;
        const albCmp = (a.albumSort || a.album || '').localeCompare(
          b.albumSort || b.album || '',
          undefined,
          { numeric: true, sensitivity: 'base' }
        );
        if (albCmp !== 0) return albCmp;
        const discA = a.discNumber && a.discNumber > 0 ? a.discNumber : 1;
        const discB = b.discNumber && b.discNumber > 0 ? b.discNumber : 1;
        if (discA !== discB) return discA - discB;
        const hasTrackA = typeof a.trackNumber === 'number' && a.trackNumber > 0;
        const hasTrackB = typeof b.trackNumber === 'number' && b.trackNumber > 0;
        if (hasTrackA && hasTrackB && a.trackNumber !== b.trackNumber) {
          return a.trackNumber! - b.trackNumber!;
        }
        if (hasTrackA !== hasTrackB) return hasTrackA ? -1 : 1;
        return a.title.localeCompare(b.title, undefined, { numeric: true, sensitivity: 'base' });
      }
      return b.modifiedAt.localeCompare(a.modifiedAt);
    });
    return {
      items,
      error: errs.length > 0 ? errs.join(' · ') : undefined,
    };
  }

  let activeCatalogScanPromise: Promise<any> | null = null;

  async function scanAllServerLibraries(config: ServerDirectoryConfig) {
    if (activeCatalogScanPromise) {
      return activeCatalogScanPromise;
    }
    const runScan = async () => {
      serverFileIndex.clear();
      siblingCoverDirCache.clear();
      musicDirSiblingsIndex.clear();
      musicAlbumSiblingsIndex.clear();
    const getDirs = (
      single: string,
      multi?: string[]
    ) => (multi && multi.length > 0 ? multi : normalizeDirList(single));

    const ytDirs = getDirs(config.youtubeDir, config.youtubeDirs);
    const galleryDirs = getDirs(config.galleryDir || '', config.galleryDirs);
    const ytAndGalleryExclude = [...ytDirs, ...galleryDirs];

    const customLibs = config.customLibraries || [];

    const [moviesRes, tvRes, ytRes, galleryRes, musicRes, comicsRes, booksRes, audioRes, ...customScanResults] =
      await Promise.all([
        scanMultipleDirectoriesLibrary(getDirs(config.moviesDir, config.moviesDirs), 'movies', VIDEO_EXTS, 'cinema', config, { excludeDirs: ytAndGalleryExclude }),
        scanMultipleDirectoriesLibrary(getDirs(config.tvDir, config.tvDirs), 'tv', VIDEO_EXTS, 'cinema', config, { excludeDirs: ytAndGalleryExclude }),
        scanMultipleDirectoriesLibrary(ytDirs, 'youtube', VIDEO_EXTS, 'cinema', config),
        scanMultipleDirectoriesLibrary(galleryDirs, 'gallery', GALLERY_EXTS, 'cinema', config),
        scanMultipleDirectoriesLibrary(getDirs(config.musicDir, config.musicDirs), 'music', AUDIO_EXTS, 'music', config),
        scanMultipleDirectoriesLibrary(getDirs(config.comicsDir, config.comicsDirs), 'comics', COMIC_EXTS, 'book', config),
        scanMultipleDirectoriesLibrary(getDirs(config.booksDir, config.booksDirs), 'books', BOOK_EXTS, 'book', config),
        scanMultipleDirectoriesLibrary(getDirs(config.audiobooksDir, config.audiobooksDirs), 'audiobooks', AUDIOBOOK_EXTS, 'audiobook', config),
        ...customLibs.map((lib) => {
          const cfg = getScanConfigForCustomKind(lib.kind);
          return scanMultipleDirectoriesLibrary(lib.dirs || [], lib.id, cfg.allowedExts, cfg.scanKind, config, {
            parserMode: cfg.parserMode,
          });
        }),
      ]);

    // Pre-index audio directory & album sibling lists for O(1) artwork fallback lookup
    for (const entry of serverFileIndex.values()) {
      if (entry.kind !== 'music' && entry.kind !== 'audiobook') continue;
      const dirKey = path.dirname(entry.filePath);
      const dirList = musicDirSiblingsIndex.get(dirKey);
      if (dirList) dirList.push(entry);
      else musicDirSiblingsIndex.set(dirKey, [entry]);

      const normAlb = normalizeAlbumTitleServer(entry.album).toLowerCase();
      if (normAlb && normAlb !== 'single' && normAlb !== 'singles' && normAlb !== 'unknown album') {
        const albKey = `${entry.kind}::${normAlb}`;
        const albList = musicAlbumSiblingsIndex.get(albKey);
        if (albList) albList.push(entry);
        else musicAlbumSiblingsIndex.set(albKey, [entry]);
      }
    }

    const errors: Record<string, string> = {};
    if (moviesRes.error) errors.moviesDir = moviesRes.error;
    if (tvRes.error) errors.tvDir = tvRes.error;
    if (ytRes.error) errors.youtubeDir = ytRes.error;
    if (galleryRes.error) errors.galleryDir = galleryRes.error;
    if (musicRes.error) errors.musicDir = musicRes.error;
    if (comicsRes.error) errors.comicsDir = comicsRes.error;
    if (booksRes.error) errors.booksDir = booksRes.error;
    if (audioRes.error) errors.audiobooksDir = audioRes.error;

    const customRawItems: typeof moviesRes.items = [];
    customLibs.forEach((lib, idx) => {
      const r = customScanResults[idx];
      if (!r) return;
      if (r.error) errors[`custom_${lib.id}`] = r.error;
      if (lib.kind !== 'youtube' && lib.kind !== 'shorts') {
        customRawItems.push(...r.items);
      }
    });

    // Kick off non-blocking online metadata enrichment for items not yet cached
    const bgCandidates = [
      ...moviesRes.items,
      ...tvRes.items,
      ...musicRes.items,
      ...comicsRes.items,
      ...booksRes.items,
      ...audioRes.items,
      ...customRawItems,
    ]
      .filter((i) => Boolean(i._cacheKey))
      .map((i) => ({
        cacheKey: i._cacheKey!,
        kind: i.kind,
        libraryKey: i.sourceLibrary,
        title: i.title,
        seriesName: i.seriesName,
        seasonNumber: i.seasonNumber,
        episodeNumber: i.episodeNumber,
        artist: i.artist,
        album: i.album,
        year: i.year,
        relativePath: i.relativePath,
      }));
    triggerBackgroundMetadataEnrichment(bgCandidates, config);

    const dimCandidates = [...ytRes.items, ...galleryRes.items]
      .filter((i) => i.mediaType !== 'image' && Boolean(i._fullPath) && !metadataCache.has(`dim::${i.id}`))
      .map((i) => ({ id: i.id, filePath: i._fullPath!, title: i.title }));
    if (dimCandidates.length > 0) {
      triggerBackgroundDimensionProbe(dimCandidates, config);
    }

    const stripInternal = <T extends { _cacheKey?: string; _fullPath?: string; _rootDir?: string }>(arr: T[]) =>
      arr.map(({ _cacheKey: _unused, _fullPath: _fp, _rootDir: _rd, ...rest }) => rest);

    const customLibrariesPayload: Record<string, ReturnType<typeof stripInternal>> = {};
    const customCounts: Record<string, number> = {};
    customLibs.forEach((lib, idx) => {
      const r = customScanResults[idx];
      const stripped = r ? stripInternal(r.items) : [];
      customLibrariesPayload[lib.id] = stripped;
      customCounts[lib.id] = stripped.length;
    });

    const catalogResult = {
      releaseTypeSchemaVersion: AUDIO_TAG_SCHEMA_VERSION,
      generatedAt: new Date().toISOString(),
      movies: stripInternal(moviesRes.items),
      tvShows: stripInternal(tvRes.items),
      youtube: stripInternal(ytRes.items),
      gallery: stripInternal(galleryRes.items),
      music: stripInternal(musicRes.items),
      comics: stripInternal(comicsRes.items),
      books: stripInternal(booksRes.items),
      audiobooks: stripInternal(audioRes.items),
      customLibraries: customLibrariesPayload,
      customCounts,
      counts: {
        movies: moviesRes.items.length,
        tvShows: tvRes.items.length,
        youtube: ytRes.items.length,
        gallery: galleryRes.items.length,
        music: musicRes.items.length,
        comics: comicsRes.items.length,
        books: booksRes.items.length,
        audiobooks: audioRes.items.length,
      },
      errors,
    };
      persistServerMediaSnapshot(catalogResult);
      return catalogResult;
    };

    activeCatalogScanPromise = runScan().finally(() => {
      activeCatalogScanPromise = null;
    });
    return activeCatalogScanPromise;
  }

  async function ensureServerIndexPopulated() {
    if (serverFileIndex.size === 0) {
      await scanAllServerLibraries(loadServerConfig());
    }
  }

  function getMimeType(ext: string): string {
    switch (ext.toLowerCase()) {
      case '.mp4':
      case '.m4v':
        return 'video/mp4';
      case '.webm':
        return 'video/webm';
      case '.mkv':
        return 'video/x-matroska';
      case '.mov':
        return 'video/quicktime';
      case '.avi':
        return 'video/x-msvideo';
      case '.wmv':
        return 'video/x-ms-wmv';
      case '.flv':
        return 'video/x-flv';
      case '.ts':
      case '.m2ts':
        return 'video/mp2t';
      case '.mpg':
      case '.mpeg':
        return 'video/mpeg';
      case '.vob':
        return 'video/dvd';
      case '.mp3':
        return 'audio/mpeg';
      case '.flac':
        return 'audio/flac';
      case '.m4a':
      case '.m4b':
      case '.aac':
        return 'audio/mp4';
      case '.opus':
      case '.ogg':
        return 'audio/ogg';
      case '.wav':
        return 'audio/wav';
      case '.pdf':
        return 'application/pdf';
      case '.jpg':
      case '.jpeg':
        return 'image/jpeg';
      case '.png':
        return 'image/png';
      case '.webp':
        return 'image/webp';
      default:
        return 'application/octet-stream';
    }
  }

  // Streaming MediaGrabber Bridge Media Proxy (handles HTTP 206 Range seeking, Auth Bearer, & remote LAN/Tailscale hosts)
  app.get('/api/bridge/media', async (req: Request, res: Response) => {
    const rawPathOrUrl = String(req.query.path || req.query.url || '').trim();
    if (!rawPathOrUrl) {
      res.status(400).json({ error: 'path query parameter required.' });
      return;
    }

    const config = loadServerConfig();
    const baseBridge = (String(req.query.server || '') || config.bridgeUrl || '').trim().replace(/\/+$/, '');
    let targetUrl = rawPathOrUrl;
    if (!isValidHttpUrl(targetUrl)) {
      if (!baseBridge || !isValidHttpUrl(baseBridge)) {
        res.status(400).json({ error: 'MediaGrabber upstream server URL is not configured on server.' });
        return;
      }
      targetUrl = rawPathOrUrl.startsWith('/') ? `${baseBridge}${rawPathOrUrl}` : `${baseBridge}/${rawPathOrUrl}`;
    }

    const sessionId = `br_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const controller = new AbortController();
    activeStreamSessions.set(sessionId, {
      id: sessionId,
      title: path.basename(targetUrl.split('?')[0]) || 'Bridge Media Stream',
      mode: 'Bridge Proxy',
      quality: 'Direct Proxy',
      clientIp: req.ip || 'client',
      startedAt: Date.now(),
      kill: () => controller.abort(),
    });
    req.on('close', () => {
      activeStreamSessions.delete(sessionId);
      controller.abort();
    });

    try {
      const headers: Record<string, string> = {};
      if (config.bridgeToken) {
        headers.Authorization = `Bearer ${config.bridgeToken}`;
      }
      if (req.headers.range) {
        headers.Range = String(req.headers.range);
      }

      const upstreamRes = await fetch(targetUrl, {
        headers,
        signal: controller.signal,
      });

      res.status(upstreamRes.status);
      for (const h of ['content-type', 'content-length', 'content-range', 'accept-ranges', 'content-disposition', 'cache-control']) {
        const val = upstreamRes.headers.get(h);
        if (val) res.setHeader(h, val);
      }

      if (!upstreamRes.body) {
        res.end();
        activeStreamSessions.delete(sessionId);
        return;
      }

      const nodeStream = Readable.fromWeb(upstreamRes.body as unknown as import('stream/web').ReadableStream);
      nodeStream.on('error', () => {
        activeStreamSessions.delete(sessionId);
        if (!res.headersSent) res.status(502).end();
      });
      nodeStream.on('end', () => {
        activeStreamSessions.delete(sessionId);
      });
      nodeStream.pipe(res);
    } catch {
      activeStreamSessions.delete(sessionId);
      if (!res.headersSent) res.status(502).json({ error: 'Unable to stream from upstream MediaGrabber.' });
    }
  });

  // MediaGrabber Gallery Bridge Endpoint (fetches Gallery photos/videos/Shorts/TikToks from MediaGrabber)
  app.get('/api/bridge/gallery', async (req: Request, res: Response) => {
    const config = loadServerConfig();
    const baseBridge = (
      String(req.query.server || '') ||
      config.bridgeUrl ||
      ''
    )
      .trim()
      .replace(/\/+$/, '');
    const token = (String(req.query.token || '') || config.bridgeToken || '').trim();

    if (!baseBridge || !isValidHttpUrl(baseBridge)) {
      res.json({ items: [] });
      return;
    }

    const headers: Record<string, string> = {};
    if (token) headers.Authorization = `Bearer ${token}`;

    const candidatePaths = [
      '/api/omnigrid/gallery',
      '/api/omnigrid/catalog?library=gallery&limit=250',
      '/api/gallery',
    ];

    for (const p of candidatePaths) {
      try {
        const upstream = await fetch(`${baseBridge}${p}`, {
          headers,
          signal: AbortSignal.timeout(5000),
        });
        if (!upstream.ok) continue;
        const data = (await upstream.json()) as {
          items?: Array<Record<string, unknown>>;
          gallery?: Array<Record<string, unknown>>;
          cinema?: Array<Record<string, unknown>>;
          files?: Array<Record<string, unknown>>;
        };
        const rawList = data.items || data.gallery || data.cinema || data.files || [];
        if (!Array.isArray(rawList) || rawList.length === 0) continue;

        const normalized = rawList.map((raw, idx) => {
          const filename = String(raw.filename || raw.name || `gallery_${idx}`);
          const ext = (
            String(raw.extension || path.extname(filename) || '.mp4')
          ).toLowerCase();
          const isImg = GALLERY_IMAGE_EXTS.has(ext) || raw.mediaType === 'image';
          const streamPath = String(raw.streamUrl || raw.url || raw.path || '');
          const artworkPath = raw.artworkUrl
            ? String(raw.artworkUrl)
            : isImg
              ? streamPath
              : undefined;
          return {
            id: String(raw.id || `mg_gal_${idx}_${filename}`),
            kind: 'cinema' as const,
            sourceLibrary: 'gallery',
            filename,
            extension: ext,
            relativePath: String(raw.relativePath || `Gallery/${filename}`),
            sizeBytes: Number(raw.sizeBytes || raw.size || 0),
            modifiedAt: String(raw.modifiedAt || new Date().toISOString()),
            title: String(raw.title || filename.replace(/\.[^/.]+$/, '')),
            artist: raw.artist ? String(raw.artist) : 'MediaGrabber Gallery',
            streamUrl: streamPath,
            downloadUrl: raw.downloadUrl ? String(raw.downloadUrl) : streamPath,
            artworkUrl: artworkPath,
            isShort: !isImg,
            mediaType: isImg ? ('image' as const) : ('video' as const),
          };
        });
        res.json({ items: normalized });
        return;
      } catch {
        // Try next candidate path
      }
    }

    res.json({ items: [] });
  });

  app.get('/api/server/config', (_req: Request, res: Response) => {
    const full = loadServerConfig();
    res.json({
      config: sanitizeServerConfigResponse(full),
      bridgeConfigured: Boolean(full.bridgeUrl && full.bridgeToken),
      hasBridgeToken: Boolean(full.bridgeToken),
      platform: process.platform,
      homedir: os.homedir(),
      cwd: process.cwd(),
      dataDir: DATA_DIR,
      configPath: CONFIG_FILE_PATH,
    });
  });

  app.post('/api/server/config', async (req: Request, res: Response) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const patch: Partial<ServerDirectoryConfig> & { clearBridgeToken?: boolean } = {};
    const stringKeys: Array<
      | 'moviesDir'
      | 'tvDir'
      | 'youtubeDir'
      | 'galleryDir'
      | 'musicDir'
      | 'comicsDir'
      | 'booksDir'
      | 'audiobooksDir'
      | 'liveTvM3uUrl'
      | 'liveTvEpgUrl'
      | 'bridgeUrl'
      | 'bridgeToken'
    > = [
      'moviesDir',
      'tvDir',
      'youtubeDir',
      'galleryDir',
      'musicDir',
      'comicsDir',
      'booksDir',
      'audiobooksDir',
      'liveTvM3uUrl',
      'liveTvEpgUrl',
      'bridgeUrl',
      'bridgeToken',
    ];
    for (const key of stringKeys) {
      if (typeof body[key] === 'string') {
        patch[key] = body[key] as string;
      }
    }
    if (body.clearBridgeToken === true) {
      patch.clearBridgeToken = true;
    }
    if (body.bridgeSettings && typeof body.bridgeSettings === 'object' && !Array.isArray(body.bridgeSettings)) {
      patch.bridgeSettings = body.bridgeSettings as ServerDirectoryConfig['bridgeSettings'];
    }
    if (body.clientPreferences && typeof body.clientPreferences === 'object' && !Array.isArray(body.clientPreferences)) {
      patch.clientPreferences = body.clientPreferences as ServerDirectoryConfig['clientPreferences'];
    }
    if (
      body.ytFolderChannelOverrides &&
      typeof body.ytFolderChannelOverrides === 'object' &&
      !Array.isArray(body.ytFolderChannelOverrides)
    ) {
      patch.ytFolderChannelOverrides = body.ytFolderChannelOverrides as Record<string, string>;
    }
    if (
      body.ytVideoChannelOverrides &&
      typeof body.ytVideoChannelOverrides === 'object' &&
      !Array.isArray(body.ytVideoChannelOverrides)
    ) {
      patch.ytVideoChannelOverrides = body.ytVideoChannelOverrides as Record<string, string>;
    }
    const arrayKeys: Array<
      | 'moviesDirs'
      | 'tvDirs'
      | 'youtubeDirs'
      | 'galleryDirs'
      | 'musicDirs'
      | 'comicsDirs'
      | 'booksDirs'
      | 'audiobooksDirs'
    > = [
      'moviesDirs',
      'tvDirs',
      'youtubeDirs',
      'galleryDirs',
      'musicDirs',
      'comicsDirs',
      'booksDirs',
      'audiobooksDirs',
    ];
    for (const key of arrayKeys) {
      if (Array.isArray(body[key])) {
        patch[key] = (body[key] as unknown[]).filter((v): v is string => typeof v === 'string');
      }
    }
    if (body.libraryStates !== undefined) {
      patch.libraryStates = normalizeLibraryStates(body.libraryStates);
    }
    if (body.customLibraries !== undefined) {
      patch.customLibraries = normalizeCustomLibraries(body.customLibraries);
    }
    const saved = saveServerConfig(patch);
    const skipScan = body.skipScan === true;
    const catalog = skipScan ? null : await scanAllServerLibraries(saved);
    res.json({
      ok: true,
      config: sanitizeServerConfigResponse(saved),
      configPath: CONFIG_FILE_PATH,
      catalog,
    });
  });

  app.post('/api/server/libraries/discover', (req: Request, res: Response) => {
    const rawRoot = String((req.body as { rootDir?: string } | undefined)?.rootDir || '').trim();
    const config = loadServerConfig();

    const existingPaths = new Set<string>();
    const pushExisting = (arr?: string[]) => {
      for (const p of arr || []) {
        if (p.trim()) existingPaths.add(path.resolve(p.trim()));
      }
    };
    pushExisting(config.moviesDirs);
    pushExisting(config.tvDirs);
    pushExisting(config.youtubeDirs);
    pushExisting(config.galleryDirs);
    pushExisting(config.musicDirs);
    pushExisting(config.comicsDirs);
    pushExisting(config.booksDirs);
    pushExisting(config.audiobooksDirs);
    for (const cl of config.customLibraries || []) {
      pushExisting(cl.dirs);
    }

    const home = os.homedir();
    const scanRoots: string[] = [];
    if (rawRoot) {
      const resolved = path.resolve(rawRoot);
      if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
        res.status(400).json({ error: `Directory not found: ${resolved}`, scannedRoots: [], candidates: [] });
        return;
      }
      scanRoots.push(resolved);
    } else {
      const defaultRoots = [
        home,
        path.join(home, 'Downloads'),
        path.join(home, 'Media'),
        path.join(home, 'MediaGrabber'),
        '/media',
        '/mnt',
        '/srv',
        '/Volumes',
      ];
      if (process.platform === 'win32') {
        for (const letter of ['C', 'D', 'E', 'F', 'G', 'H', 'M', 'S', 'V']) {
          defaultRoots.push(`${letter}:\\`);
          defaultRoots.push(`${letter}:\\Media`);
        }
      }
      for (const r of defaultRoots) {
        try {
          if (fs.existsSync(r) && fs.statSync(r).isDirectory()) {
            const abs = path.resolve(r);
            if (!scanRoots.includes(abs)) scanRoots.push(abs);
          }
        } catch {
          // ignore inaccessible mounts
        }
      }
    }

    const quickInspectMediaDir = (dirPath: string) => {
      const counts = { video: 0, audio: 0, comic: 0, book: 0, audiobook: 0, image: 0 };
      const q: Array<{ dir: string; depth: number }> = [{ dir: dirPath, depth: 0 }];
      let visited = 0;
      let totalMatched = 0;
      while (q.length > 0 && visited < 120 && totalMatched < 400) {
        const cur = q.shift()!;
        visited++;
        let entries: fs.Dirent[] = [];
        try {
          entries = fs.readdirSync(cur.dir, { withFileTypes: true });
        } catch {
          continue;
        }
        for (const e of entries) {
          if (e.name.startsWith('.')) continue;
          const full = path.join(cur.dir, e.name);
          if (e.isDirectory()) {
            if (cur.depth < 3 && !SKIP_DIRS.has(e.name.toLowerCase())) {
              q.push({ dir: full, depth: cur.depth + 1 });
            }
          } else if (e.isFile()) {
            const ext = path.extname(e.name).toLowerCase();
            if (VIDEO_EXTS.has(ext)) {
              counts.video++;
              totalMatched++;
            } else if (ext === '.m4b') {
              counts.audiobook++;
              totalMatched++;
            } else if (AUDIO_EXTS.has(ext)) {
              counts.audio++;
              totalMatched++;
            } else if (COMIC_EXTS.has(ext)) {
              counts.comic++;
              totalMatched++;
            } else if (BOOK_EXTS.has(ext)) {
              counts.book++;
              totalMatched++;
            } else if (GALLERY_IMAGE_EXTS.has(ext)) {
              counts.image++;
            }
          }
        }
      }
      return { counts, totalMatched: totalMatched + (counts.image > 3 ? counts.image : 0) };
    };

    const classifyFolderCandidate = (folderName: string, counts: ReturnType<typeof quickInspectMediaDir>['counts']) => {
      const lower = folderName.toLowerCase().trim();
      if (/^(movies?|films?|cinema|4k movies|uhd movies)$/i.test(lower)) {
        return {
          suggestedName: 'Movies',
          suggestedKind: 'movies' as const,
          builtInField: lower === 'movies' || lower === 'movie' || lower === 'films' ? ('moviesDir' as const) : undefined,
        };
      }
      if (/^(tv|tv shows?|shows?|series|television)$/i.test(lower)) {
        return { suggestedName: 'TV Shows', suggestedKind: 'tv' as const, builtInField: 'tvDir' as const };
      }
      if (/^(youtube|yt-dlp|yt)$/i.test(lower)) {
        return { suggestedName: 'YouTube', suggestedKind: 'youtube' as const, builtInField: 'youtubeDir' as const };
      }
      if (/^(shorts|tiktok|reels|gallery)$/i.test(lower)) {
        return { suggestedName: 'Shorts & Gallery', suggestedKind: 'shorts' as const, builtInField: 'galleryDir' as const };
      }
      if (/^(music|songs?|mp3|flac|audio|albums?)$/i.test(lower)) {
        return { suggestedName: 'Music', suggestedKind: 'music' as const, builtInField: 'musicDir' as const };
      }
      if (/^(comics?|comic books?)$/i.test(lower)) {
        return { suggestedName: 'Comics', suggestedKind: 'comics' as const, builtInField: 'comicsDir' as const };
      }
      if (/^(books?|ebooks?|e-books?|library|pdfs?)$/i.test(lower)) {
        return { suggestedName: 'Books', suggestedKind: 'books' as const, builtInField: 'booksDir' as const };
      }
      if (/^(audiobooks?|audio books?)$/i.test(lower)) {
        return { suggestedName: 'Audiobooks', suggestedKind: 'audiobooks' as const, builtInField: 'audiobooksDir' as const };
      }
      // Custom named libraries! (e.g. Anime, Documentaries, Concerts, Manga, Workout, etc.)
      let suggestedKind: CustomLibraryKind = 'movies';
      if (/anime|cartoons|sitcom|kdrama|drama/i.test(lower)) suggestedKind = 'tv';
      else if (/manga/i.test(lower)) suggestedKind = 'comics';
      else if (/podcast|soundtrack|ost|mixes|dj/i.test(lower)) suggestedKind = 'music';
      else if (counts.audio > counts.video && counts.audio >= counts.book) suggestedKind = 'music';
      else if (counts.audiobook > 0 && counts.audiobook >= counts.audio) suggestedKind = 'audiobooks';
      else if (counts.comic > 0 && counts.comic >= counts.video) suggestedKind = 'comics';
      else if (counts.book > 0 && counts.book >= counts.video) suggestedKind = 'books';
      else if (counts.image > 5 && counts.video > 0) suggestedKind = 'shorts';

      return { suggestedName: folderName, suggestedKind, builtInField: undefined };
    };

    const candidatesMap = new Map<
      string,
      {
        id: string;
        suggestedName: string;
        suggestedKind: CustomLibraryKind;
        builtInField?: string;
        path: string;
        fileCount: number;
        alreadyConfigured: boolean;
      }
    >();

    const checkDirCandidate = (dirPath: string) => {
      const resolved = path.resolve(dirPath);
      if (candidatesMap.has(resolved)) return;
      const folderName = path.basename(resolved);
      if (!folderName || folderName.startsWith('.') || SKIP_DIRS.has(folderName.toLowerCase())) return;
      // Ignore system/non-media directories when scanning home dir
      if (
        ['appdata', 'library', 'node_modules', '.cache', '.config', '.local', 'desktop', 'documents'].includes(
          folderName.toLowerCase()
        ) &&
        !rawRoot
      ) {
        return;
      }

      const { counts, totalMatched } = quickInspectMediaDir(resolved);
      if (totalMatched === 0) return;

      const classified = classifyFolderCandidate(folderName, counts);
      const id = `disc_${crypto.createHash('sha1').update(resolved).digest('hex').slice(0, 10)}`;
      candidatesMap.set(resolved, {
        id,
        suggestedName: classified.suggestedName,
        suggestedKind: classified.suggestedKind,
        builtInField: classified.builtInField,
        path: resolved,
        fileCount: totalMatched,
        alreadyConfigured: existingPaths.has(resolved),
      });
    };

    for (const root of scanRoots) {
      let entries: fs.Dirent[] = [];
      try {
        entries = fs.readdirSync(root, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const e of entries) {
        if (!e.isDirectory() || e.name.startsWith('.') || SKIP_DIRS.has(e.name.toLowerCase())) continue;
        const subPath = path.join(root, e.name);
        checkDirCandidate(subPath);
        // If scanning an explicit rootDir (or container mount like /media, /mnt, MediaGrabber), inspect 1 level deeper too
        if (
          rawRoot ||
          ['media', 'mediagrabber', 'videos', 'mnt', 'storage', 'data'].includes(e.name.toLowerCase())
        ) {
          try {
            const subEntries = fs.readdirSync(subPath, { withFileTypes: true });
            for (const sub of subEntries) {
              if (!sub.isDirectory() || sub.name.startsWith('.') || SKIP_DIRS.has(sub.name.toLowerCase())) continue;
              checkDirCandidate(path.join(subPath, sub.name));
            }
          } catch {
            // ignore permission errors
          }
        }
      }
    }

    const candidates = Array.from(candidatesMap.values()).sort((a, b) => {
      if (a.alreadyConfigured !== b.alreadyConfigured) return a.alreadyConfigured ? 1 : -1;
      return b.fileCount - a.fileCount;
    });
    res.json({ scannedRoots: scanRoots, candidates });
  });

  app.get('/api/server/browse', (req: Request, res: Response) => {
    const rawDir = String(req.query.dir || '').trim();
    const startDir = rawDir ? path.resolve(rawDir) : os.homedir();

    const roots: Array<{ label: string; path: string }> = [
      { label: 'Home', path: os.homedir() },
      { label: 'App Dir', path: process.cwd() },
    ];
    if (process.platform === 'win32') {
      for (const letter of ['C', 'D', 'E', 'F', 'G']) {
        const drive = `${letter}:\\`;
        if (fs.existsSync(drive)) {
          roots.push({ label: `${letter}:`, path: drive });
        }
      }
    } else {
      roots.push({ label: '/', path: '/' });
    }

    try {
      if (!fs.existsSync(startDir) || !fs.statSync(startDir).isDirectory()) {
        res.status(400).json({ error: `Directory not found: ${startDir}`, roots });
        return;
      }
      const entries = fs.readdirSync(startDir, { withFileTypes: true });
      const directories = entries
        .filter((e) => e.isDirectory() && !e.name.startsWith('.'))
        .map((e) => ({
          name: e.name,
          path: path.join(startDir, e.name),
        }))
        .sort((a, b) => a.name.localeCompare(b.name));

      const parentDir = path.dirname(startDir);
      res.json({
        currentDir: startDir,
        parentDir: parentDir !== startDir ? parentDir : null,
        directories,
        roots,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Unable to read directory.',
        roots,
      });
    }
  });

  app.get('/api/server/catalog', async (req: Request, res: Response) => {
    const forceRefresh = req.query.refresh === '1' || req.query.force === '1';
    if (!forceRefresh && cachedServerCatalog) {
      res.json({ ...cachedServerCatalog, fromCache: true });
      return;
    }
    const config = loadServerConfig();
    const catalog = await scanAllServerLibraries(config);
    res.json({ ...catalog, fromCache: false });
  });

  app.post('/api/server/catalog/save', async (_req: Request, res: Response) => {
    const config = loadServerConfig();
    const catalog = cachedServerCatalog || (await scanAllServerLibraries(config));
    persistServerMediaSnapshot(catalog);
    const c = catalog.counts || {};
    const customTotal = Object.values((catalog.customCounts || {}) as Record<string, number>).reduce(
      (sum, v) => sum + Number(v || 0),
      0
    );
    const totalItems =
      Number(c.movies || 0) +
      Number(c.tvShows || 0) +
      Number(c.youtube || 0) +
      Number(c.gallery || 0) +
      Number(c.music || 0) +
      Number(c.comics || 0) +
      Number(c.books || 0) +
      Number(c.audiobooks || 0) +
      customTotal;
    res.json({
      ok: true,
      savedAt: new Date().toISOString(),
      totalItems,
      counts: c,
    });
  });

  function moveFileCrossDeviceSafe(srcPath: string, destPath: string): void {
    try {
      fs.renameSync(srcPath, destPath);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code === 'EXDEV') {
        fs.copyFileSync(srcPath, destPath);
        fs.unlinkSync(srcPath);
      } else {
        throw err;
      }
    }
  }

  function resolveUniqueDestBase(destDir: string, baseName: string, ext: string): string {
    const cleanBase = baseName.trim() || 'short_clip';
    if (!fs.existsSync(path.join(destDir, `${cleanBase}${ext}`))) {
      return cleanBase;
    }
    let counter = 2;
    while (counter < 1000) {
      const candidate = `${cleanBase} (${counter})`;
      if (!fs.existsSync(path.join(destDir, `${candidate}${ext}`))) {
        return candidate;
      }
      counter++;
    }
    return `${cleanBase}_${Date.now()}`;
  }

  async function runOrganizeShorts(config: ServerDirectoryConfig) {
    const getDirs = (single: string, multi?: string[]) =>
      multi && multi.length > 0 ? multi : normalizeDirList(single);

    const youtubeDirs = getDirs(config.youtubeDir, config.youtubeDirs);
    const galleryDirs = getDirs(config.galleryDir || '', config.galleryDirs);

    if (galleryDirs.length === 0) {
      throw new Error('No Gallery / Shorts folder is configured. Set one in Settings first.');
    }

    const resolvedGalleryRoot = path.resolve(galleryDirs[0]);
    fs.mkdirSync(resolvedGalleryRoot, { recursive: true });
    if (!fs.statSync(resolvedGalleryRoot).isDirectory()) {
      throw new Error(`Gallery path is not a directory: ${resolvedGalleryRoot}`);
    }

    if (youtubeDirs.length === 0) {
      const catalog = await scanAllServerLibraries(config);
      return {
        ok: true,
        movedCount: 0,
        skippedCount: 0,
        movedFiles: [],
        errors: [],
        targetDir: path.join(resolvedGalleryRoot, 'Shorts'),
        catalog,
      };
    }

    const targetShortsRoot = path.join(resolvedGalleryRoot, 'Shorts');
    fs.mkdirSync(targetShortsRoot, { recursive: true });

    const ytScan = await scanMultipleDirectoriesLibrary(
      youtubeDirs,
      'youtube',
      VIDEO_EXTS,
      'cinema',
      config
    );

    const ffprobe = await resolveBinaryPath(config.transcoding?.ffprobePath || '', 'ffprobe');
    const resolvedYoutubeRoots = youtubeDirs.map((d) => path.resolve(d));

    const movedFiles: Array<{ from: string; to: string; title: string }> = [];
    const errors: string[] = [];
    let skippedCount = 0;

    for (const item of ytScan.items) {
      const srcPath = item._fullPath ? path.resolve(item._fullPath) : '';
      const srcRoot = item._rootDir ? path.resolve(item._rootDir) : '';
      if (
        !srcPath ||
        !srcRoot ||
        !resolvedYoutubeRoots.some((r) => srcPath.startsWith(r + path.sep)) ||
        !fs.existsSync(srcPath)
      ) {
        skippedCount++;
        continue;
      }

      let isShortVideo = Boolean(item.isShort);
      if (!isShortVideo && !metadataCache.has(`dim::${item.id}`) && ffprobe.path) {
        const dims = await probeVideoDimensions(ffprobe.path, srcPath);
        if (dims) {
          metadataCache.set(`dim::${item.id}`, {
            cacheKey: `dim::${item.id}`,
            title: item.title,
            width: dims.width,
            height: dims.height,
            aspectRatio: dims.aspectRatio,
            isShort: dims.isShort,
            provider: 'ffprobe-dim',
            updatedAt: Date.now(),
          });
          scheduleSaveMetadataCache();
          isShortVideo = dims.isShort;
        }
      }

      if (!isShortVideo) {
        skippedCount++;
        continue;
      }

      try {
        const relInsideRoot = path.relative(srcRoot, srcPath);
        const relDir = path.dirname(relInsideRoot);
        const cleanSubdir =
          relDir && relDir !== '.' && relDir.toLowerCase() !== 'shorts'
            ? relDir
            : '';
        const destDir = cleanSubdir
          ? path.resolve(targetShortsRoot, cleanSubdir)
          : targetShortsRoot;

        if (
          destDir !== resolvedGalleryRoot &&
          !destDir.startsWith(resolvedGalleryRoot + path.sep)
        ) {
          errors.push(`Skipped unsafe destination for ${item.filename}`);
          continue;
        }

        fs.mkdirSync(destDir, { recursive: true });
        const ext = path.extname(srcPath);
        const srcDir = path.dirname(srcPath);
        const baseName = path.basename(srcPath, ext);
        const destBase = resolveUniqueDestBase(destDir, baseName, ext);
        const destPath = path.join(destDir, `${destBase}${ext}`);

        if (!destPath.startsWith(resolvedGalleryRoot + path.sep)) {
          errors.push(`Skipped unsafe target file path for ${item.filename}`);
          continue;
        }

        moveFileCrossDeviceSafe(srcPath, destPath);

        const sidecarSuffixes = [
          '.info.json',
          '.description',
          '.nfo',
          '.jpg',
          '.jpeg',
          '.png',
          '.webp',
          '.vtt',
          '.en.vtt',
          '.srt',
          '.en.srt',
        ];
        for (const suffix of sidecarSuffixes) {
          const sidecarSrc = path.join(srcDir, `${baseName}${suffix}`);
          if (fs.existsSync(sidecarSrc) && fs.statSync(sidecarSrc).isFile()) {
            const sidecarDest = path.join(destDir, `${destBase}${suffix}`);
            if (!fs.existsSync(sidecarDest)) {
              try {
                moveFileCrossDeviceSafe(sidecarSrc, sidecarDest);
              } catch {
                // Non-fatal
              }
            }
          }
        }

        const newId = makeServerFileId(destPath, 'gallery');
        const oldOverride = metadataCache.get(`id::${item.id}`);
        if (oldOverride) {
          metadataCache.set(`id::${newId}`, { ...oldOverride, cacheKey: `id::${newId}` });
          metadataCache.delete(`id::${item.id}`);
        }
        const oldDim = metadataCache.get(`dim::${item.id}`);
        if (oldDim) {
          metadataCache.set(`dim::${newId}`, { ...oldDim, cacheKey: `dim::${newId}` });
          metadataCache.delete(`dim::${item.id}`);
        }
        scheduleSaveMetadataCache();

        movedFiles.push({ from: srcPath, to: destPath, title: item.title });
      } catch (err) {
        errors.push(
          `${item.filename}: ${err instanceof Error ? err.message : 'Failed to move file'}`
        );
      }
    }

    const catalog = await scanAllServerLibraries(config);
    return {
      ok: true,
      movedCount: movedFiles.length,
      skippedCount,
      movedFiles,
      errors,
      targetDir: targetShortsRoot,
      catalog,
    };
  }

  app.post('/api/server/organize-shorts', async (_req: Request, res: Response) => {
    try {
      const result = await runOrganizeShorts(loadServerConfig());
      res.json(result);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to organize Shorts into Gallery.',
      });
    }
  });

  app.get('/api/server/stream', async (req: Request, res: Response) => {
    await ensureServerIndexPopulated();
    const id = String(req.query.id || '').trim();
    const isDownload = String(req.query.download || '') === '1';
    const entry = serverFileIndex.get(id);
    if (!entry || !fs.existsSync(entry.filePath)) {
      res.status(404).json({ error: 'File not found in server library.' });
      return;
    }

    const stat = fs.statSync(entry.filePath);
    const total = stat.size;
    const mime = getMimeType(entry.extension);

    const sessionId = `dir_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    activeStreamSessions.set(sessionId, {
      id: sessionId,
      title: entry.title || path.basename(entry.filePath),
      mode: 'Direct Play',
      quality: 'Original',
      clientIp: req.ip || 'client',
      startedAt: Date.now(),
    });
    const cleanup = () => activeStreamSessions.delete(sessionId);
    req.on('close', cleanup);
    res.on('finish', cleanup);

    if (isDownload) {
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${path.basename(entry.filePath).replace(/"/g, '')}"`
      );
    }

    const range = req.headers.range;
    if (range) {
      const match = range.match(/bytes=(\d+)-(\d*)/);
      if (!match) {
        cleanup();
        res.status(416).setHeader('Content-Range', `bytes */${total}`).end();
        return;
      }
      const start = parseInt(match[1], 10);
      const end = match[2] ? Math.min(parseInt(match[2], 10), total - 1) : total - 1;
      if (start >= total || end >= total || start > end) {
        cleanup();
        res.status(416).setHeader('Content-Range', `bytes */${total}`).end();
        return;
      }

      res.status(206);
      res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`);
      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader('Content-Length', end - start + 1);
      res.setHeader('Content-Type', mime);
      const rs = fs.createReadStream(entry.filePath, { start, end });
      rs.on('error', () => {
        cleanup();
        if (!res.headersSent) res.status(500).end();
        else res.end();
      });
      rs.pipe(res);
      return;
    }

    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Content-Length', total);
    res.setHeader('Content-Type', mime);
    const rs = fs.createReadStream(entry.filePath);
    rs.on('error', () => {
      cleanup();
      if (!res.headersSent) res.status(500).end();
      else res.end();
    });
    rs.pipe(res);
  });

  // FFprobe Inspector (detect codecs, pixel format, chapters/intro markers, and remux vs transcode compatibility)
  app.get('/api/server/probe', async (req: Request, res: Response) => {
    await ensureServerIndexPopulated();
    const id = String(req.query.id || '').trim();
    const bridgePath = String(req.query.bridgePath || '').trim();
    const config = loadServerConfig();
    const ffprobe = await resolveBinaryPath(config.transcoding?.ffprobePath || '', 'ffprobe');
    if (!ffprobe.path) {
      res.json({ available: false, durationSec: 0, needsTranscode: false });
      return;
    }

    let inputTarget = '';
    let inputExt = '';
    let headersArgs: string[] = [];
    if (id) {
      const entry = serverFileIndex.get(id);
      if (!entry || !fs.existsSync(entry.filePath)) {
        res.status(404).json({ error: 'File not found.' });
        return;
      }
      inputTarget = entry.filePath;
      inputExt = entry.extension.toLowerCase();
    } else if (bridgePath && config.bridgeUrl) {
      inputTarget = isValidHttpUrl(bridgePath)
        ? bridgePath
        : `${config.bridgeUrl.replace(/\/+$/, '')}${bridgePath.startsWith('/') ? bridgePath : `/${bridgePath}`}`;
      inputExt = path.extname(inputTarget.split('?')[0]).toLowerCase();
      if (config.bridgeToken) {
        headersArgs = ['-headers', `Authorization: Bearer ${config.bridgeToken}\r\n`];
      }
    } else {
      res.status(400).json({ error: 'id or bridgePath required.' });
      return;
    }

    try {
      const { stdout } = await execFileAsync(
        ffprobe.path,
        [
          ...headersArgs,
          '-v',
          'quiet',
          '-print_format',
          'json',
          '-show_format',
          '-show_streams',
          '-show_chapters',
          inputTarget,
        ],
        8000
      );
      const parsed = JSON.parse(stdout) as {
        format?: { duration?: string; bit_rate?: string; format_name?: string };
        streams?: Array<{
          index?: number;
          codec_type?: string;
          codec_name?: string;
          pix_fmt?: string;
          profile?: string;
          channels?: number;
          width?: number;
          height?: number;
          avg_frame_rate?: string;
          r_frame_rate?: string;
          disposition?: { default?: number };
          tags?: { language?: string; title?: string };
        }>;
        chapters?: Array<{
          start_time?: string;
          end_time?: string;
          tags?: { title?: string };
        }>;
      };
      const vStream = parsed.streams?.find((s) => s.codec_type === 'video');
      const aStream = parsed.streams?.find((s) => s.codec_type === 'audio');
      const vCodec = (vStream?.codec_name || '').toLowerCase();
      const aCodec = (aStream?.codec_name || '').toLowerCase();
      const pixFmt = (vStream?.pix_fmt || '').toLowerCase();
      const vProfile = (vStream?.profile || '').toLowerCase();
      const audioChannels = aStream?.channels ?? null;
      const parseFps = (raw?: string): number | null => {
        if (!raw) return null;
        const parts = raw.split('/').map(Number);
        if (parts.length === 2 && parts[1] > 0 && Number.isFinite(parts[0])) {
          const val = parts[0] / parts[1];
          return val > 0 && val < 240 ? Math.round(val * 100) / 100 : null;
        }
        const n = Number(raw);
        return Number.isFinite(n) && n > 0 && n < 240 ? Math.round(n * 100) / 100 : null;
      };
      const fps = parseFps(vStream?.avg_frame_rate) || parseFps(vStream?.r_frame_rate) || null;

      const audioTracks = (parsed.streams || [])
        .filter((s) => s.codec_type === 'audio')
        .map((s, idx) => ({
          index: idx,
          streamIndex: s.index ?? idx,
          codec: (s.codec_name || 'unknown').toLowerCase(),
          language: s.tags?.language || 'und',
          title: s.tags?.title || undefined,
          channels: s.channels || 2,
          isDefault: Boolean(s.disposition?.default),
        }));

      const subtitleTracks = (parsed.streams || [])
        .filter((s) => s.codec_type === 'subtitle')
        .map((s, idx) => {
          const codec = (s.codec_name || '').toLowerCase();
          const textBased = ['subrip', 'srt', 'ass', 'ssa', 'webvtt', 'mov_text', 'text'].includes(
            codec
          );
          return {
            index: idx,
            streamIndex: s.index ?? idx,
            codec: codec || 'unknown',
            language: s.tags?.language || 'und',
            title: s.tags?.title || undefined,
            textBased,
          };
        });

      const is10Bit = /10|12|16/.test(pixFmt) || vProfile.includes('10');
      const videoCompatible = Boolean(
        !vCodec || (['h264', 'vp8', 'vp9', 'av1'].includes(vCodec) && !is10Bit)
      );
      const audioCompatible = Boolean(
        !aCodec ||
          (['aac', 'mp3', 'opus', 'vorbis', 'flac', 'pcm_s16le'].includes(aCodec) &&
            (!audioChannels || audioChannels <= 2 || aCodec === 'aac'))
      );
      const containerCompatible = !['.mkv', '.avi', '.wmv', '.flv', '.ts', '.m2ts', '.mpg', '.mpeg', '.vob'].includes(inputExt);
      const canDirectStreamRemux = Boolean(vCodec === 'h264' && !is10Bit);
      const needsTranscode = !videoCompatible || !audioCompatible || !containerCompatible;
      const remuxOnly = needsTranscode && canDirectStreamRemux;

      const chapters = (parsed.chapters || [])
        .map((c, idx) => ({
          title: c.tags?.title?.trim() || `Chapter ${idx + 1}`,
          startSec: Number(c.start_time || 0),
          endSec: Number(c.end_time || 0),
        }))
        .filter((c) => Number.isFinite(c.startSec) && c.endSec > c.startSec);

      const introChapter =
        chapters.find(
          (c) =>
            /\b(intro|opening|op|recap|theme|title\s*sequence|teaser)\b/i.test(c.title) &&
            !/\b(ending|ed|credits|outro)\b/i.test(c.title)
        ) ||
        chapters.find(
          (c) =>
            c.startSec < 300 &&
            c.endSec - c.startSec >= 20 &&
            c.endSec - c.startSec <= 165 &&
            !/^(chapter|part|scene)/i.test(c.title)
        ) ||
        null;

      const creditsChapter =
        chapters.find((c) => /\b(outro|ending|ed|credits|next\s*episode)\b/i.test(c.title)) || null;

      res.json({
        available: true,
        durationSec: Number(parsed.format?.duration || 0),
        bitrateKbps: parsed.format?.bit_rate ? Math.round(Number(parsed.format.bit_rate) / 1000) : 0,
        container: parsed.format?.format_name || '',
        videoCodec: vCodec || null,
        audioCodec: aCodec || null,
        pixelFormat: pixFmt || null,
        audioChannels,
        width: vStream?.width || null,
        height: vStream?.height || null,
        fps,
        videoCompatible,
        audioCompatible,
        containerCompatible,
        canDirectStreamRemux,
        remuxOnly,
        needsTranscode,
        chapters,
        introChapter,
        creditsChapter,
        audioTracks,
        subtitleTracks,
      });
    } catch {
      res.json({ available: true, durationSec: 0, needsTranscode: false });
    }
  });

  // Real-time FFmpeg Transcoder (supports Direct Stream Remux, CPU + GPU hwaccel, & seeking via ?t=seconds)
  app.get('/api/server/transcode', async (req: Request, res: Response) => {
    await ensureServerIndexPopulated();
    const id = String(req.query.id || '').trim();
    const bridgePath = String(req.query.bridgePath || '').trim();
    const kind = String(req.query.kind || 'video') === 'audio' ? 'audio' : 'video';
    const quality = String(req.query.quality || '720p');
    const seekSec = Math.max(0, Number(req.query.t || 0) || 0);
    const rawAudioStream = req.query.audioStream !== undefined ? Number(req.query.audioStream) : NaN;
    const audioMapArg =
      Number.isInteger(rawAudioStream) && rawAudioStream >= 0 ? `0:${rawAudioStream}` : '0:a:0?';

    const config = loadServerConfig();
    const tc = config.transcoding || DEFAULT_TRANSCODING_CONFIG;
    const ffmpeg = await resolveBinaryPath(tc.ffmpegPath || '', 'ffmpeg');
    if (!ffmpeg.path) {
      res.status(503).json({ error: 'FFmpeg binary is not installed or configured on the server.' });
      return;
    }

    let inputTarget = '';
    let title = 'Transcoded Stream';
    const headerArgs: string[] = [];

    if (id) {
      const entry = serverFileIndex.get(id);
      if (!entry || !fs.existsSync(entry.filePath)) {
        res.status(404).json({ error: 'File not found in server library.' });
        return;
      }
      inputTarget = entry.filePath;
      title = entry.title;
    } else if (bridgePath && config.bridgeUrl) {
      inputTarget = isValidHttpUrl(bridgePath)
        ? bridgePath
        : `${config.bridgeUrl.replace(/\/+$/, '')}${bridgePath.startsWith('/') ? bridgePath : `/${bridgePath}`}`;
      title = path.basename(inputTarget.split('?')[0]) || 'Bridge Transcode';
      if (config.bridgeToken) {
        headerArgs.push('-headers', `Authorization: Bearer ${config.bridgeToken}\r\n`);
      }
    } else {
      res.status(400).json({ error: 'id or bridgePath is required.' });
      return;
    }

    const args: string[] = [
      '-hide_banner',
      '-loglevel',
      'error',
      '-fflags',
      '+genpts',
      '-analyzeduration',
      '10M',
      '-probesize',
      '10M',
      ...headerArgs,
    ];
    if (seekSec > 0) {
      args.push('-ss', String(seekSec));
    }
    args.push('-i', inputTarget);

    if (kind === 'audio') {
      args.push('-vn', '-c:a', 'libmp3lame', '-b:a', tc.audioBitrate || '192k', '-f', 'mp3', 'pipe:1');
      res.setHeader('Content-Type', 'audio/mpeg');
    } else {
      args.push('-map', '0:v:0', '-map', audioMapArg, '-sn', '-max_muxing_queue_size', '2048');
      const maxHeight =
        quality === '1080p'
          ? 1080
          : quality === '720p'
          ? 720
          : quality === '480p'
          ? 480
          : quality === '360p'
          ? 360
          : 0;
      const videoBitrate =
        quality === '1080p'
          ? '8000k'
          : quality === '480p'
          ? '2000k'
          : quality === '360p'
          ? '700k'
          : '4000k';

      if (quality === 'remux') {
        args.push('-c:v', 'copy');
      } else if (tc.hwAccel === 'nvenc') {
        args.push('-c:v', 'h264_nvenc', '-preset', 'p4', '-pix_fmt', 'yuv420p');
        if (maxHeight) args.push('-vf', `scale=-2:'min(${maxHeight},ih)'`);
      } else if (tc.hwAccel === 'amf') {
        args.push('-c:v', 'h264_amf', '-quality', 'balanced', '-pix_fmt', 'yuv420p');
        if (maxHeight) args.push('-vf', `scale=-2:'min(${maxHeight},ih)'`);
      } else if (tc.hwAccel === 'qsv') {
        args.push('-c:v', 'h264_qsv', '-preset', 'veryfast');
        if (maxHeight) args.push('-vf', `scale=-2:'min(${maxHeight},ih)'`);
      } else if (tc.hwAccel === 'vaapi') {
        const driNodes = detectDriRenderNodes();
        const driDevice = driNodes.find((n) => n.writable)?.path || driNodes[0]?.path || '/dev/dri/renderD128';
        args.push('-vaapi_device', driDevice);
        args.push(
          '-vf',
          maxHeight
            ? `format=nv12,hwupload,scale_vaapi=-2:'min(${maxHeight},ih)'`
            : 'format=nv12,hwupload',
          '-c:v',
          'h264_vaapi'
        );
      } else if (tc.hwAccel === 'videotoolbox') {
        args.push('-c:v', 'h264_videotoolbox');
        if (maxHeight) args.push('-vf', `scale=-2:'min(${maxHeight},ih)'`);
      } else {
        args.push('-c:v', 'libx264', '-preset', tc.preset || 'veryfast', '-crf', '22', '-pix_fmt', 'yuv420p');
        if (maxHeight) args.push('-vf', `scale=-2:'min(${maxHeight},ih)'`);
      }

      if (quality !== 'original' && quality !== 'remux') {
        args.push('-b:v', videoBitrate, '-maxrate', videoBitrate, '-bufsize', videoBitrate);
      }

      args.push(
        '-c:a',
        'aac',
        '-ac',
        '2',
        '-b:a',
        tc.audioBitrate || '192k',
        '-movflags',
        'frag_keyframe+empty_moov+default_base_moof',
        '-f',
        'mp4',
        'pipe:1'
      );
      res.setHeader('Content-Type', 'video/mp4');
    }

    res.setHeader('Cache-Control', 'no-store');
    const proc = spawn(ffmpeg.path, args, { shell: false });

    const sessionId = `tc_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    activeStreamSessions.set(sessionId, {
      id: sessionId,
      title,
      mode: quality === 'remux' ? 'Direct Stream' : 'Transcode',
      quality: `${kind === 'audio' ? 'MP3 ' + (tc.audioBitrate || '192k') : quality} (${quality === 'remux' ? 'Copy+AAC' : tc.hwAccel === 'none' ? 'CPU' : tc.hwAccel.toUpperCase()})`,
      clientIp: req.ip || 'client',
      startedAt: Date.now(),
      kill: () => {
        try {
          proc.kill('SIGKILL');
        } catch {
          // Ignore already exited
        }
      },
    });

    const cleanup = () => {
      activeStreamSessions.delete(sessionId);
      try {
        if (!proc.killed) proc.kill('SIGKILL');
      } catch {
        // Ignore
      }
    };

    req.on('close', cleanup);
    proc.on('close', () => activeStreamSessions.delete(sessionId));
    proc.on('error', () => {
      cleanup();
      if (!res.headersSent) res.status(500).end();
    });

    proc.stdout.pipe(res);
  });

  // HLS Transcoding Engine (Works natively on iOS/iPadOS Safari AND desktop Chrome/Firefox/Edge via hls.js)
  const HLS_ROOT_DIR = path.join(os.tmpdir(), 'omnigrid-hls');
  const hlsJobs = new Map<
    string,
    {
      dir: string;
      proc?: ReturnType<typeof spawn>;
      lastAccess: number;
      readyPromise?: Promise<boolean>;
      sessionId: string;
    }
  >();

  function buildHlsEncoderArgs(
    hwAccel: TranscodingConfig['hwAccel'],
    preset: string,
    maxHeight: number,
    videoBitrate: string,
    quality: string
  ): string[] {
    if (quality === 'remux') {
      return ['-c:v', 'copy'];
    }
    const out: string[] = [];
    if (hwAccel === 'nvenc') {
      out.push('-c:v', 'h264_nvenc', '-preset', 'p4', '-pix_fmt', 'yuv420p');
      if (maxHeight) out.push('-vf', `scale=-2:'min(${maxHeight},ih)'`);
    } else if (hwAccel === 'amf') {
      out.push('-c:v', 'h264_amf', '-quality', 'balanced', '-pix_fmt', 'yuv420p');
      if (maxHeight) out.push('-vf', `scale=-2:'min(${maxHeight},ih)'`);
    } else if (hwAccel === 'qsv') {
      out.push('-c:v', 'h264_qsv', '-preset', 'veryfast');
      if (maxHeight) out.push('-vf', `scale=-2:'min(${maxHeight},ih)'`);
    } else if (hwAccel === 'vaapi') {
      const driNodes = detectDriRenderNodes();
      const driDevice = driNodes.find((n) => n.writable)?.path || driNodes[0]?.path || '/dev/dri/renderD128';
      out.push('-vaapi_device', driDevice);
      out.push(
        '-vf',
        maxHeight
          ? `format=nv12,hwupload,scale_vaapi=-2:'min(${maxHeight},ih)'`
          : 'format=nv12,hwupload',
        '-c:v',
        'h264_vaapi'
      );
    } else if (hwAccel === 'videotoolbox') {
      out.push('-c:v', 'h264_videotoolbox');
      if (maxHeight) out.push('-vf', `scale=-2:'min(${maxHeight},ih)'`);
    } else {
      out.push('-c:v', 'libx264', '-preset', preset || 'veryfast', '-crf', '22', '-pix_fmt', 'yuv420p');
      if (maxHeight) out.push('-vf', `scale=-2:'min(${maxHeight},ih)'`);
    }
    if (quality !== 'original') {
      out.push('-b:v', videoBitrate, '-maxrate', videoBitrate, '-bufsize', videoBitrate);
    }
    return out;
  }

  function cleanupHlsJob(sessionKey: string) {
    const job = hlsJobs.get(sessionKey);
    if (!job) return;
    hlsJobs.delete(sessionKey);
    activeStreamSessions.delete(job.sessionId);
    try {
      if (job.proc && !job.proc.killed) job.proc.kill('SIGKILL');
    } catch {
      // Ignore
    }
    try {
      fs.rmSync(job.dir, { recursive: true, force: true });
    } catch {
      // Ignore
    }
  }

  // Sweep stale HLS jobs every 2 minutes
  setInterval(() => {
    const now = Date.now();
    for (const [key, job] of hlsJobs.entries()) {
      if (now - job.lastAccess > 10 * 60 * 1000) {
        cleanupHlsJob(key);
      }
    }
  }, 120 * 1000).unref();

  app.get('/api/server/hls/playlist.m3u8', async (req: Request, res: Response) => {
    await ensureServerIndexPopulated();
    const id = String(req.query.id || '').trim();
    const bridgePath = String(req.query.bridgePath || '').trim();
    const quality = String(req.query.quality || '720p');
    const seekSec = Math.max(0, Number(req.query.t || 0) || 0);
    const rawAudioStream = req.query.audioStream !== undefined ? Number(req.query.audioStream) : NaN;
    const audioMapArg =
      Number.isInteger(rawAudioStream) && rawAudioStream >= 0 ? `0:${rawAudioStream}` : '0:a:0?';

    const config = loadServerConfig();
    const tc = config.transcoding || DEFAULT_TRANSCODING_CONFIG;
    const ffmpeg = await resolveBinaryPath(tc.ffmpegPath || '', 'ffmpeg');
    if (!ffmpeg.path) {
      res.status(503).json({ error: 'FFmpeg binary is not installed or configured on the server.' });
      return;
    }

    let inputTarget = '';
    let title = 'HLS Transcode';
    const headerArgs: string[] = [];

    if (id) {
      const entry = serverFileIndex.get(id);
      if (!entry || !fs.existsSync(entry.filePath)) {
        res.status(404).json({ error: 'File not found in server library.' });
        return;
      }
      inputTarget = entry.filePath;
      title = entry.title;
    } else if (bridgePath && config.bridgeUrl) {
      inputTarget = isValidHttpUrl(bridgePath)
        ? bridgePath
        : `${config.bridgeUrl.replace(/\/+$/, '')}${bridgePath.startsWith('/') ? bridgePath : `/${bridgePath}`}`;
      title = path.basename(inputTarget.split('?')[0]) || 'Bridge HLS Transcode';
      if (config.bridgeToken) {
        headerArgs.push('-headers', `Authorization: Bearer ${config.bridgeToken}\r\n`);
      }
    } else {
      res.status(400).json({ error: 'id or bridgePath is required.' });
      return;
    }

    const sessionKey = crypto
      .createHash('sha1')
      .update(`${id || bridgePath}::${quality}::${seekSec}::${tc.hwAccel}::${audioMapArg}`)
      .digest('hex')
      .slice(0, 16);

    let job = hlsJobs.get(sessionKey);
    const playlistPath = path.join(HLS_ROOT_DIR, sessionKey, 'index.m3u8');

    if (!job) {
      const jobDir = path.join(HLS_ROOT_DIR, sessionKey);
      fs.mkdirSync(jobDir, { recursive: true });
      const segPattern = path.join(jobDir, 'seg_%04d.ts');
      const maxHeight =
        quality === '1080p'
          ? 1080
          : quality === '720p'
          ? 720
          : quality === '480p'
          ? 480
          : quality === '360p'
          ? 360
          : 0;
      const videoBitrate =
        quality === '1080p'
          ? '8000k'
          : quality === '480p'
          ? '2000k'
          : quality === '360p'
          ? '700k'
          : '4000k';
      const sessionId = `hls_${sessionKey}`;

      const launchFfmpeg = (hwMode: TranscodingConfig['hwAccel'], effectiveQuality: string) => {
        const args: string[] = [
          '-hide_banner',
          '-loglevel',
          'error',
          '-fflags',
          '+genpts',
          '-analyzeduration',
          '10M',
          '-probesize',
          '10M',
          ...headerArgs,
        ];
        if (seekSec > 0) args.push('-ss', String(seekSec));
        args.push('-i', inputTarget);
        args.push('-map', '0:v:0', '-map', audioMapArg, '-sn', '-max_muxing_queue_size', '2048');
        args.push(
          ...buildHlsEncoderArgs(hwMode, tc.preset || 'veryfast', maxHeight, videoBitrate, effectiveQuality)
        );
        args.push('-c:a', 'aac', '-ac', '2', '-b:a', tc.audioBitrate || '192k');
        if (effectiveQuality !== 'remux') {
          args.push('-force_key_frames', 'expr:gte(t,n_forced*2)');
        }
        args.push(
          '-f',
          'hls',
          '-hls_time',
          '2',
          '-hls_list_size',
          '0',
          '-hls_playlist_type',
          'event',
          '-hls_segment_filename',
          segPattern,
          playlistPath
        );
        return spawn(ffmpeg.path!, args, { shell: false });
      };

      const startJob = (hwMode: TranscodingConfig['hwAccel']) => {
        const proc = launchFfmpeg(hwMode, quality);
        const currentJob = {
          dir: jobDir,
          proc,
          lastAccess: Date.now(),
          sessionId,
          readyPromise: undefined as Promise<boolean> | undefined,
        };

        activeStreamSessions.set(sessionId, {
          id: sessionId,
          title,
          mode: quality === 'remux' ? 'Direct Stream' : 'Transcode',
          quality:
            quality === 'remux'
              ? 'HLS Remux (Copy+AAC)'
              : `HLS ${quality} (${hwMode === 'none' ? 'CPU' : hwMode.toUpperCase()})`,
          clientIp: req.ip || 'client',
          startedAt: Date.now(),
          kill: () => cleanupHlsJob(sessionKey),
        });

        currentJob.readyPromise = new Promise<boolean>((resolve) => {
          let settled = false;
          let retriedCpu = false;
          let cpuPoll: ReturnType<typeof setInterval> | null = null;
          let cpuTimeout: ReturnType<typeof setTimeout> | null = null;

          const hasPlayableSegment = () => {
            if (!fs.existsSync(playlistPath)) return false;
            try {
              const txt = fs.readFileSync(playlistPath, 'utf8');
              return txt.includes('.ts');
            } catch {
              return false;
            }
          };

          const finish = (ok: boolean) => {
            if (settled) return;
            settled = true;
            clearInterval(poll);
            clearTimeout(timeout);
            if (cpuPoll) clearInterval(cpuPoll);
            if (cpuTimeout) clearTimeout(cpuTimeout);
            resolve(ok);
          };

          const triggerCpuFallback = () => {
            if (settled || retriedCpu) return;
            retriedCpu = true;
            clearInterval(poll);
            clearTimeout(timeout);
            // Auto-fallback to CPU libx264 if hardware encoder or copy remux failed
            const fallbackQuality = quality === 'remux' ? '720p' : quality;
            const cpuProc = launchFfmpeg('none', fallbackQuality);
            currentJob.proc = cpuProc;
            cpuPoll = setInterval(() => {
              if (hasPlayableSegment()) finish(true);
            }, 150);
            cpuTimeout = setTimeout(() => {
              finish(hasPlayableSegment());
            }, 12000);
            cpuProc.on('error', () => {
              finish(hasPlayableSegment());
            });
            cpuProc.on('exit', (c) => {
              if (c !== 0 && !hasPlayableSegment()) {
                finish(false);
              } else if (hasPlayableSegment()) {
                finish(true);
              }
            });
          };

          const poll = setInterval(() => {
            if (hasPlayableSegment()) finish(true);
          }, 150);

          const timeout = setTimeout(() => {
            finish(hasPlayableSegment());
          }, 12000);

          proc.on('error', () => {
            if ((hwMode !== 'none' || quality === 'remux') && !retriedCpu) {
              triggerCpuFallback();
            } else {
              finish(hasPlayableSegment());
            }
          });

          proc.on('exit', (code) => {
            if (settled) return;
            if (code !== 0 && (hwMode !== 'none' || quality === 'remux') && !retriedCpu) {
              triggerCpuFallback();
            } else if (!hasPlayableSegment()) {
              finish(false);
            } else {
              finish(true);
            }
          });
        });

        hlsJobs.set(sessionKey, currentJob);
        return currentJob;
      };

      job = startJob(tc.hwAccel);
    }

    job.lastAccess = Date.now();
    const ready = await job.readyPromise;

    if (!ready || !fs.existsSync(playlistPath)) {
      cleanupHlsJob(sessionKey);
      res.status(500).json({ error: 'FFmpeg failed to start HLS transcode.' });
      return;
    }

    const rawM3u8 = fs.readFileSync(playlistPath, 'utf8');
    if (!rawM3u8.includes('.ts')) {
      res.status(503).json({ error: 'HLS segments still preparing — retrying.' });
      return;
    }
    const rewritten = rawM3u8.replace(
      /^(seg_\d+\.ts)$/gm,
      `/api/server/hls/${sessionKey}/$1`
    );
    res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
    res.setHeader('Cache-Control', 'no-store');
    res.send(rewritten);
  });

  app.get('/api/server/hls/:sessionKey/:segment', (req: Request, res: Response) => {
    const sessionKey = String(req.params.sessionKey || '');
    const segment = String(req.params.segment || '');
    if (!/^[a-f0-9]{16}$/.test(sessionKey) || !/^seg_\d{4}\.ts$/.test(segment)) {
      res.status(400).end();
      return;
    }
    const job = hlsJobs.get(sessionKey);
    if (job) job.lastAccess = Date.now();

    const segPath = path.join(HLS_ROOT_DIR, sessionKey, segment);
    if (!fs.existsSync(segPath)) {
      res.status(404).end();
      return;
    }

    const stat = fs.statSync(segPath);
    const total = stat.size;
    const range = req.headers.range;
    if (range) {
      const m = range.match(/bytes=(\d+)-(\d*)/);
      if (!m) {
        res.status(416).setHeader('Content-Range', `bytes */${total}`).end();
        return;
      }
      const start = parseInt(m[1], 10);
      const end = m[2] ? Math.min(parseInt(m[2], 10), total - 1) : total - 1;
      if (start >= total || end >= total || start > end) {
        res.status(416).setHeader('Content-Range', `bytes */${total}`).end();
        return;
      }
      res.status(206);
      res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`);
      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader('Content-Length', end - start + 1);
      res.setHeader('Content-Type', 'video/mp2t');
      const segStream = fs.createReadStream(segPath, { start, end });
      segStream.on('error', () => {
        if (!res.headersSent) res.status(500).end();
        else res.end();
      });
      segStream.pipe(res);
      return;
    }
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Content-Length', total);
    res.setHeader('Content-Type', 'video/mp2t');
    const segStream = fs.createReadStream(segPath);
    segStream.on('error', () => {
      if (!res.headersSent) res.status(500).end();
      else res.end();
    });
    segStream.pipe(res);
  });

  // Live TV FFmpeg HLS Relay (handles raw MPEG-TS, AC3 audio, iPadOS Safari & tricky IPTV feeds)
  app.get('/api/livetv/hls/playlist.m3u8', async (req: Request, res: Response) => {
    const targetUrl = String(req.query.url || '').trim();
    if (!targetUrl || !isValidHttpUrl(targetUrl)) {
      res.status(400).json({ error: 'Valid stream url is required.' });
      return;
    }

    const config = loadServerConfig();
    const tc = config.transcoding || DEFAULT_TRANSCODING_CONFIG;
    const ffmpeg = await resolveBinaryPath(tc.ffmpegPath || '', 'ffmpeg');
    if (!ffmpeg.path) {
      res.status(503).json({ error: 'FFmpeg binary is not installed or configured.' });
      return;
    }

    const sessionKey = crypto
      .createHash('sha1')
      .update(`livetv::${targetUrl}`)
      .digest('hex')
      .slice(0, 16);
    const jobKey = `ltv_${sessionKey}`;
    const jobDir = path.join(HLS_ROOT_DIR, jobKey);
    const playlistPath = path.join(jobDir, 'index.m3u8');

    let job = hlsJobs.get(jobKey);
    if (!job) {
      fs.mkdirSync(jobDir, { recursive: true });
      const segPattern = path.join(jobDir, 'seg_%04d.ts');
      const sessionId = `hls_${jobKey}`;

      const launchLive = (copyVideo: boolean) => {
        const args: string[] = [
          '-hide_banner',
          '-loglevel',
          'error',
          '-user_agent',
          LIVE_TV_HEADERS['User-Agent'],
          '-reconnect',
          '1',
          '-reconnect_delay_max',
          '5',
          '-fflags',
          '+genpts+discardcorrupt',
          '-analyzeduration',
          '8M',
          '-probesize',
          '8M',
          '-i',
          targetUrl,
          '-map',
          '0:v:0?',
          '-map',
          '0:a:0?',
          '-sn',
          '-max_muxing_queue_size',
          '2048',
        ];
        if (copyVideo) {
          args.push('-c:v', 'copy');
        } else {
          args.push(
            '-c:v',
            'libx264',
            '-preset',
            'ultrafast',
            '-tune',
            'zerolatency',
            '-pix_fmt',
            'yuv420p',
            '-g',
            '48',
            '-sc_threshold',
            '0'
          );
        }
        args.push(
          '-c:a',
          'aac',
          '-ac',
          '2',
          '-b:a',
          '192k',
          '-f',
          'hls',
          '-hls_time',
          '2',
          '-hls_list_size',
          '8',
          '-hls_flags',
          'temp_file+delete_segments',
          '-hls_segment_filename',
          segPattern,
          playlistPath
        );
        return spawn(ffmpeg.path!, args, { shell: false });
      };

      const proc = launchLive(true);
      const currentJob = {
        dir: jobDir,
        proc,
        lastAccess: Date.now(),
        sessionId,
        readyPromise: undefined as Promise<boolean> | undefined,
      };

      activeStreamSessions.set(sessionId, {
        id: sessionId,
        title: `Live TV (${new URL(targetUrl).hostname})`,
        mode: 'Transcode',
        quality: 'Live HLS Relay',
        clientIp: req.ip || 'client',
        startedAt: Date.now(),
        kill: () => cleanupHlsJob(jobKey),
      });

      currentJob.readyPromise = new Promise<boolean>((resolve) => {
        let settled = false;
        let retriedTranscode = false;

        const poll = setInterval(() => {
          if (settled) return;
          if (fs.existsSync(playlistPath) && fs.readFileSync(playlistPath, 'utf8').includes('.ts')) {
            settled = true;
            clearInterval(poll);
            resolve(true);
          }
        }, 200);

        let timer = setTimeout(() => {
          clearInterval(poll);
          if (!settled) {
            settled = true;
            resolve(fs.existsSync(playlistPath));
          }
        }, 14000);

        proc.on('exit', (code) => {
          if (!settled && code !== 0 && !retriedTranscode) {
            retriedTranscode = true;
            clearTimeout(timer);
            const fallbackProc = launchLive(false);
            currentJob.proc = fallbackProc;
            timer = setTimeout(() => {
              clearInterval(poll);
              if (!settled) {
                settled = true;
                resolve(fs.existsSync(playlistPath));
              }
            }, 15000);
            fallbackProc.on('exit', () => {
              if (!settled && !fs.existsSync(playlistPath)) {
                settled = true;
                clearInterval(poll);
                clearTimeout(timer);
                resolve(false);
              }
            });
          }
        });
      });

      hlsJobs.set(jobKey, currentJob);
      job = currentJob;
    }

    job.lastAccess = Date.now();
    await job.readyPromise;

    if (!fs.existsSync(playlistPath)) {
      cleanupHlsJob(jobKey);
      res.status(502).json({ error: 'FFmpeg failed to start Live TV HLS relay.' });
      return;
    }

    const rawM3u8 = fs.readFileSync(playlistPath, 'utf8');
    const rewritten = rawM3u8.replace(
      /^(seg_\d+\.ts)$/gm,
      `/api/livetv/hls/${sessionKey}/$1`
    );
    res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
    res.setHeader('Cache-Control', 'no-store');
    res.send(rewritten);
  });

  app.get('/api/livetv/hls/:sessionKey/:segment', (req: Request, res: Response) => {
    const sessionKey = String(req.params.sessionKey || '');
    const segment = String(req.params.segment || '');
    if (!/^[a-f0-9]{16}$/.test(sessionKey) || !/^seg_\d{4}\.ts$/.test(segment)) {
      res.status(400).end();
      return;
    }
    const jobKey = `ltv_${sessionKey}`;
    const job = hlsJobs.get(jobKey);
    if (job) job.lastAccess = Date.now();

    const segPath = path.join(HLS_ROOT_DIR, jobKey, segment);
    if (!fs.existsSync(segPath)) {
      res.status(404).end();
      return;
    }

    const stat = fs.statSync(segPath);
    const total = stat.size;
    const range = req.headers.range;
    res.setHeader('Cache-Control', 'no-store');
    if (range) {
      const m = range.match(/bytes=(\d+)-(\d*)/);
      if (m) {
        const start = parseInt(m[1], 10);
        const end = m[2] ? Math.min(parseInt(m[2], 10), total - 1) : total - 1;
        res.status(206);
        res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`);
        res.setHeader('Accept-Ranges', 'bytes');
        res.setHeader('Content-Length', end - start + 1);
        res.setHeader('Content-Type', 'video/mp2t');
        fs.createReadStream(segPath, { start, end }).pipe(res);
        return;
      }
    }
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Content-Length', total);
    res.setHeader('Content-Type', 'video/mp2t');
    fs.createReadStream(segPath).pipe(res);
  });

  function sendDataUriImage(dataUri: string, res: Response): boolean {
    const m = dataUri.match(/^data:(image\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/=]+)$/i);
    if (!m) return false;
    try {
      const buf = Buffer.from(m[2], 'base64');
      res.setHeader('Content-Type', m[1]);
      res.setHeader('Cache-Control', 'no-cache');
      res.send(buf);
      return true;
    } catch {
      return false;
    }
  }

  async function sendRemoteOrDataImage(url: string | undefined, res: Response): Promise<boolean> {
    if (!url) return false;
    if (url.startsWith('data:image/')) {
      return sendDataUriImage(url, res);
    }
    if (isValidHttpUrl(url)) {
      try {
        const upstream = await fetch(url, { signal: AbortSignal.timeout(5000) });
        if (upstream.ok) {
          res.setHeader('Content-Type', upstream.headers.get('content-type') || 'image/jpeg');
          res.setHeader('Cache-Control', 'public, max-age=86400');
          res.send(Buffer.from(await upstream.arrayBuffer()));
          return true;
        }
      } catch {
        // Ignore upstream artwork error
      }
    }
    return false;
  }

  const activeThumbTasks = new Map<string, Promise<string | null>>();
  let thumbQueueActive = 0;
  const thumbQueueWaiters: Array<() => void> = [];

  async function acquireThumbSlot(): Promise<void> {
    if (thumbQueueActive < 2) {
      thumbQueueActive++;
      return;
    }
    await new Promise<void>((resolve) => thumbQueueWaiters.push(resolve));
    thumbQueueActive++;
  }

  function releaseThumbSlot(): void {
    thumbQueueActive = Math.max(0, thumbQueueActive - 1);
    const next = thumbQueueWaiters.shift();
    if (next) next();
  }

  async function ensureVideoFrameThumb(entry: IndexedServerFile): Promise<string | null> {
    if (!fs.existsSync(entry.filePath) || !VIDEO_EXTS.has(entry.extension.toLowerCase())) {
      return null;
    }
    const outPath = path.join(THUMBS_DIR, `${entry.id}.jpg`);
    if (fs.existsSync(outPath)) return outPath;

    const inflight = activeThumbTasks.get(entry.id);
    if (inflight) return inflight;

    const task = (async (): Promise<string | null> => {
      await acquireThumbSlot();
      try {
        if (fs.existsSync(outPath)) return outPath;
        const cfg = loadServerConfig();
        const ffmpeg = await resolveBinaryPath(cfg.transcoding?.ffmpegPath || '', 'ffmpeg');
        if (!ffmpeg.path) return null;
        fs.mkdirSync(THUMBS_DIR, { recursive: true });
        const tmpOut = `${outPath}.tmp.${process.pid}.jpg`;
        const seekSec = entry.isShort || (entry.durationSec && entry.durationSec < 45) ? '2' : '25';
        try {
          await execFileAsync(
            ffmpeg.path,
            [
              '-y',
              '-ss',
              seekSec,
              '-i',
              entry.filePath,
              '-frames:v',
              '1',
              '-vf',
              'scale=640:-2',
              '-q:v',
              '4',
              tmpOut,
            ],
            9000
          );
        } catch {
          // Retry at 1s for very short clips
          await execFileAsync(
            ffmpeg.path,
            [
              '-y',
              '-ss',
              '1',
              '-i',
              entry.filePath,
              '-frames:v',
              '1',
              '-vf',
              'scale=640:-2',
              '-q:v',
              '4',
              tmpOut,
            ],
            8000
          ).catch(() => null);
        }
        if (fs.existsSync(tmpOut) && fs.statSync(tmpOut).size > 256) {
          fs.renameSync(tmpOut, outPath);
          return outPath;
        }
        try {
          if (fs.existsSync(tmpOut)) fs.unlinkSync(tmpOut);
        } catch {}
        return null;
      } finally {
        releaseThumbSlot();
        activeThumbTasks.delete(entry.id);
      }
    })();

    activeThumbTasks.set(entry.id, task);
    return task;
  }

  function detectImageMimeAndExt(buf: Buffer, declaredFormat?: string): { mime: string; ext: string } {
    if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
      return { mime: 'image/jpeg', ext: '.jpg' };
    }
    if (buf.length >= 4 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
      return { mime: 'image/png', ext: '.png' };
    }
    if (
      buf.length >= 12 &&
      buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buf.subarray(8, 12).toString('ascii') === 'WEBP'
    ) {
      return { mime: 'image/webp', ext: '.webp' };
    }
    if (buf.length >= 4 && buf.subarray(0, 4).toString('ascii') === 'GIF8') {
      return { mime: 'image/gif', ext: '.gif' };
    }
    if (buf.length >= 2 && buf[0] === 0x42 && buf[1] === 0x4d) {
      return { mime: 'image/bmp', ext: '.bmp' };
    }
    const fmt = (declaredFormat || '').toLowerCase().trim();
    if (fmt.includes('png')) return { mime: 'image/png', ext: '.png' };
    if (fmt.includes('webp')) return { mime: 'image/webp', ext: '.webp' };
    if (fmt.includes('gif')) return { mime: 'image/gif', ext: '.gif' };
    return { mime: 'image/jpeg', ext: '.jpg' };
  }

  const inflightCoverExtractions = new Map<string, Promise<{ data: Buffer; mime: string } | { externalUrl: string } | null>>();
  let coverQueueActive = 0;
  const coverQueueWaiters: Array<() => void> = [];
  const MAX_COVER_CONCURRENCY = 4;

  async function acquireCoverSlot(): Promise<void> {
    if (coverQueueActive < MAX_COVER_CONCURRENCY) {
      coverQueueActive++;
      return;
    }
    await new Promise<void>((resolve) => coverQueueWaiters.push(resolve));
    coverQueueActive++;
  }

  function releaseCoverSlot(): void {
    coverQueueActive = Math.max(0, coverQueueActive - 1);
    const next = coverQueueWaiters.shift();
    if (next) next();
  }

  async function extractEmbeddedAudioCover(
    filePath: string,
    cacheId?: string,
    mtimeMs?: number,
    sizeBytes?: number,
    allowFfmpegFallback = true
  ): Promise<{ data: Buffer; mime: string } | { externalUrl: string } | null> {
    if (!filePath || !fs.existsSync(filePath)) return null;

    let effMtime = mtimeMs;
    let effSize = sizeBytes;
    if (effMtime === undefined || effSize === undefined) {
      try {
        const st = fs.statSync(filePath);
        effMtime = Math.trunc(st.mtimeMs);
        effSize = st.size;
      } catch {
        return null;
      }
    }

    const baseKey = cacheId || crypto.createHash('sha1').update(filePath).digest('hex').slice(0, 16);
    const cacheStem = `${baseKey}_${effSize}_${effMtime}`;

    // Check persistent disk cache first (no concurrency lock needed for fast disk reads)
    for (const [ext, mime] of [
      ['.jpg', 'image/jpeg'],
      ['.png', 'image/png'],
      ['.webp', 'image/webp'],
      ['.gif', 'image/gif'],
    ] as const) {
      const cachedPath = path.join(COVERS_DIR, `${cacheStem}${ext}`);
      if (fs.existsSync(cachedPath)) {
        try {
          const data = fs.readFileSync(cachedPath);
          if (data.length > 0) return { data, mime };
        } catch {
          // Ignore corrupt cache file and re-extract
        }
      }
    }

    const inflight = inflightCoverExtractions.get(cacheStem);
    if (inflight) return inflight;

    const task = (async (): Promise<{ data: Buffer; mime: string } | { externalUrl: string } | null> => {
      await acquireCoverSlot();
      try {
        const persistCover = (buf: Buffer, ext: string) => {
          try {
            fs.mkdirSync(COVERS_DIR, { recursive: true });
            const outPath = path.join(COVERS_DIR, `${cacheStem}${ext}`);
            const tmpPath = `${outPath}.tmp.${process.pid}`;
            fs.writeFileSync(tmpPath, buf);
            fs.renameSync(tmpPath, outPath);
          } catch {
            // Non-fatal if disk cache write fails
          }
        };

        // 1. Parse embedded metadata pictures using music-metadata (selectCover prefers Front Cover)
        try {
          const meta = await parseFile(filePath, { skipCovers: false });
          const pictures = meta.common.picture || [];
          const preferred = selectCover(pictures);
          const candidates = preferred
            ? [preferred, ...pictures.filter((p) => p !== preferred)]
            : pictures;

          for (const pic of candidates) {
            if (!pic) continue;
            if (pic.format === '-->' && pic.data?.length) {
              const urlText = Buffer.from(pic.data).toString('utf8').trim();
              if (isValidHttpUrl(urlText)) {
                return { externalUrl: urlText };
              }
              continue;
            }
            if (pic.data && pic.data.length > 32) {
              const buf = Buffer.from(pic.data);
              const { mime, ext } = detectImageMimeAndExt(buf, pic.format);
              persistCover(buf, ext);
              return { data: buf, mime };
            }
          }
        } catch {
          // Fall through to ffmpeg attached-pic fallback
        }

        // 2. Fallback: extract attached cover artwork stream via ffmpeg (only when enabled)
        if (allowFfmpegFallback) {
          try {
            const cfg = loadServerConfig();
            const ffmpeg = await resolveBinaryPath(cfg.transcoding?.ffmpegPath || '', 'ffmpeg');
            if (ffmpeg.path) {
              fs.mkdirSync(COVERS_DIR, { recursive: true });
              const tmpOut = path.join(COVERS_DIR, `${cacheStem}.fftmp.${process.pid}.jpg`);
              await execFileAsync(
                ffmpeg.path,
                ['-y', '-v', 'error', '-i', filePath, '-an', '-frames:v', '1', '-f', 'mjpeg', tmpOut],
                6000
              );
              if (fs.existsSync(tmpOut)) {
                const buf = fs.readFileSync(tmpOut);
                try {
                  fs.unlinkSync(tmpOut);
                } catch {}
                if (buf.length > 64) {
                  const { mime, ext } = detectImageMimeAndExt(buf, 'image/jpeg');
                  persistCover(buf, ext);
                  return { data: buf, mime };
                }
              }
            }
          } catch {
            // No attached video/cover stream in audio file
          }
        }

        return null;
      } finally {
        releaseCoverSlot();
      }
    })();

    inflightCoverExtractions.set(cacheStem, task);
    try {
      return await task;
    } finally {
      inflightCoverExtractions.delete(cacheStem);
    }
  }

  async function sendExtractedCover(
    extracted: { data: Buffer; mime: string } | { externalUrl: string } | null,
    res: Response
  ): Promise<boolean> {
    if (!extracted) return false;
    if ('externalUrl' in extracted) {
      return await sendRemoteOrDataImage(extracted.externalUrl, res);
    }
    res.setHeader('Content-Type', extracted.mime || 'image/jpeg');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.send(extracted.data);
    return true;
  }

  app.get('/api/server/artwork', async (req: Request, res: Response) => {
    await ensureServerIndexPopulated();
    const id = String(req.query.id || '').trim();
    const variant = String(req.query.variant || 'poster').trim();
    const entry = serverFileIndex.get(id);
    if (!entry) {
      res.status(404).end();
      return;
    }

    if (variant === 'logo') {
      if (entry.manualLogo && (await sendRemoteOrDataImage(entry.logoUrl, res))) return;
      if (entry.logoPath && fs.existsSync(entry.logoPath)) {
        res.setHeader('Content-Type', getMimeType(path.extname(entry.logoPath)));
        res.setHeader('Cache-Control', 'public, max-age=3600');
        fs.createReadStream(entry.logoPath).pipe(res);
        return;
      }
      if (await sendRemoteOrDataImage(entry.logoUrl, res)) return;
      res.status(404).end();
      return;
    }

    if (variant === 'thumb') {
      if (entry.thumbPath && fs.existsSync(entry.thumbPath)) {
        res.setHeader('Content-Type', getMimeType(path.extname(entry.thumbPath)));
        res.setHeader('Cache-Control', 'public, max-age=3600');
        fs.createReadStream(entry.thumbPath).pipe(res);
        return;
      }
      if (await sendRemoteOrDataImage(entry.episodeStillUrl, res)) return;
      if (entry.kind === 'cinema' && VIDEO_EXTS.has(entry.extension.toLowerCase())) {
        const thumbFile = await ensureVideoFrameThumb(entry);
        if (thumbFile && fs.existsSync(thumbFile)) {
          res.setHeader('Content-Type', 'image/jpeg');
          res.setHeader('Cache-Control', 'public, max-age=86400');
          fs.createReadStream(thumbFile).pipe(res);
          return;
        }
      }
      if (entry.backdropPath && fs.existsSync(entry.backdropPath)) {
        res.setHeader('Content-Type', getMimeType(path.extname(entry.backdropPath)));
        res.setHeader('Cache-Control', 'public, max-age=3600');
        fs.createReadStream(entry.backdropPath).pipe(res);
        return;
      }
      if (await sendRemoteOrDataImage(entry.backdropUrl || entry.posterUrl, res)) return;
      if (entry.artworkPath && fs.existsSync(entry.artworkPath)) {
        res.setHeader('Content-Type', getMimeType(path.extname(entry.artworkPath)));
        res.setHeader('Cache-Control', 'public, max-age=3600');
        fs.createReadStream(entry.artworkPath).pipe(res);
        return;
      }
      res.status(404).end();
      return;
    }

    if (variant === 'backdrop') {
      if (entry.manualBackdrop && (await sendRemoteOrDataImage(entry.backdropUrl, res))) return;
      if (entry.backdropPath && fs.existsSync(entry.backdropPath)) {
        res.setHeader('Content-Type', getMimeType(path.extname(entry.backdropPath)));
        res.setHeader('Cache-Control', 'public, max-age=3600');
        fs.createReadStream(entry.backdropPath).pipe(res);
        return;
      }
      if (await sendRemoteOrDataImage(entry.backdropUrl || entry.posterUrl, res)) return;
      if (entry.kind === 'cinema' && VIDEO_EXTS.has(entry.extension.toLowerCase())) {
        const thumbFile = await ensureVideoFrameThumb(entry);
        if (thumbFile && fs.existsSync(thumbFile)) {
          res.setHeader('Content-Type', 'image/jpeg');
          res.setHeader('Cache-Control', 'public, max-age=86400');
          fs.createReadStream(thumbFile).pipe(res);
          return;
        }
      }
      res.status(404).end();
      return;
    }

    if (entry.manualPoster && (await sendRemoteOrDataImage(entry.posterUrl, res))) return;

    // For music & audiobooks: ALWAYS prefer embedded cover artwork from the file's own metadata FIRST
    if (entry.kind === 'music' || entry.kind === 'audiobook') {
      // 1. Embedded cover artwork inside the audio file itself (skip if scan verified none embedded)
      if (entry.hasEmbeddedCover !== false) {
        const ownCover = await extractEmbeddedAudioCover(
          entry.filePath,
          entry.id,
          entry.mtimeMs,
          entry.sizeBytes,
          entry.hasEmbeddedCover === undefined
        );
        if (await sendExtractedCover(ownCover, res)) return;
      }

      // 2. Exact track-basename sidecar image (e.g. TrackName.jpg next to TrackName.mp3)
      if (entry.exactArtworkPath && fs.existsSync(entry.exactArtworkPath)) {
        res.setHeader('Content-Type', getMimeType(path.extname(entry.exactArtworkPath)));
        res.setHeader('Cache-Control', 'public, max-age=3600');
        fs.createReadStream(entry.exactArtworkPath).pipe(res);
        return;
      }

      // 3. Album folder sidecar image (cover.jpg, folder.jpg, albumart.jpg, etc.)
      if (entry.artworkPath && fs.existsSync(entry.artworkPath)) {
        res.setHeader('Content-Type', getMimeType(path.extname(entry.artworkPath)));
        res.setHeader('Cache-Control', 'public, max-age=3600');
        fs.createReadStream(entry.artworkPath).pipe(res);
        return;
      }

      // 4. Sibling track embedded cover or sidecar in the same folder or album (O(1) indexed lookup, no ffmpeg storm)
      const entryDir = path.dirname(entry.filePath);
      const cachedDirHint = siblingCoverDirCache.get(entryDir);
      if (cachedDirHint && cachedDirHint.path && fs.existsSync(cachedDirHint.path)) {
        const hintExt = path.extname(cachedDirHint.path).toLowerCase();
        if (['.jpg', '.jpeg', '.png', '.webp', '.gif'].includes(hintExt)) {
          res.setHeader('Content-Type', getMimeType(hintExt));
          res.setHeader('Cache-Control', 'public, max-age=3600');
          fs.createReadStream(cachedDirHint.path).pipe(res);
          return;
        }
        const cachedSibCover = await extractEmbeddedAudioCover(cachedDirHint.path, undefined, undefined, undefined, false);
        if (await sendExtractedCover(cachedSibCover, res)) return;
      }

      const skipNegativeCache =
        cachedDirHint && cachedDirHint.path === null && Date.now() - cachedDirHint.checkedAt < 60_000;

      if (!skipNegativeCache) {
        const normAlbum = normalizeAlbumTitleServer(entry.album).toLowerCase();
        const isGenericAlbum = !normAlbum || normAlbum === 'single' || normAlbum === 'singles' || normAlbum === 'unknown album';
        const dirSiblings = musicDirSiblingsIndex.get(entryDir) || [];
        const albumSiblings = !isGenericAlbum ? musicAlbumSiblingsIndex.get(`${entry.kind}::${normAlbum}`) || [] : [];
        const seenIds = new Set<string>([entry.id]);
        const siblings: IndexedServerFile[] = [];
        for (const cand of dirSiblings) {
          if (!seenIds.has(cand.id) && cand.kind === entry.kind) {
            seenIds.add(cand.id);
            siblings.push(cand);
          }
        }
        for (const cand of albumSiblings) {
          if (!seenIds.has(cand.id) && cand.kind === entry.kind) {
            seenIds.add(cand.id);
            siblings.push(cand);
          }
        }

        // First pass: check any sibling with a fast sidecar artwork file on disk (0 CPU cost)
        for (const sib of siblings) {
          const sibSidecar = sib.exactArtworkPath || sib.artworkPath;
          if (sibSidecar && fs.existsSync(sibSidecar)) {
            if (path.dirname(sib.filePath) === entryDir) {
              siblingCoverDirCache.set(entryDir, { path: sibSidecar, checkedAt: Date.now() });
            }
            res.setHeader('Content-Type', getMimeType(path.extname(sibSidecar)));
            res.setHeader('Cache-Control', 'public, max-age=3600');
            fs.createReadStream(sibSidecar).pipe(res);
            return;
          }
        }

        // Second pass: check at most 2 sibling tracks that might carry embedded art (never spawn ffmpeg on siblings)
        const embeddedCandidates = siblings
          .filter((s) => s.hasEmbeddedCover !== false)
          .sort((a, b) => (a.hasEmbeddedCover === true ? 0 : 1) - (b.hasEmbeddedCover === true ? 0 : 1))
          .slice(0, 2);

        for (const sib of embeddedCandidates) {
          const sibCover = await extractEmbeddedAudioCover(
            sib.filePath,
            sib.id,
            sib.mtimeMs,
            sib.sizeBytes,
            false
          );
          if (sibCover) {
            if (path.dirname(sib.filePath) === entryDir) {
              siblingCoverDirCache.set(entryDir, { path: sib.filePath, checkedAt: Date.now() });
            }
            if (await sendExtractedCover(sibCover, res)) return;
          }
        }
        siblingCoverDirCache.set(entryDir, { path: null, checkedAt: Date.now() });
      }

      // 5. Online metadata poster (only when file metadata & local album tracks have no artwork)
      if (await sendRemoteOrDataImage(entry.posterUrl, res)) return;

      res.status(404).end();
      return;
    }

    // Non-audio libraries (Cinema, TV, Books, Comics, Gallery): Sidecar image file on disk first
    if (entry.artworkPath && fs.existsSync(entry.artworkPath)) {
      res.setHeader('Content-Type', getMimeType(path.extname(entry.artworkPath)));
      res.setHeader('Cache-Control', 'public, max-age=3600');
      fs.createReadStream(entry.artworkPath).pipe(res);
      return;
    }

    // Cached/fetched Jellyfin-style online poster (proxy via server so remote CORS/referrers never fail)
    if (await sendRemoteOrDataImage(entry.posterUrl, res)) return;

    // Episode still / Video frame thumbnail fallback so videos never show blank icon boxes
    if (entry.episodeStillUrl && (await sendRemoteOrDataImage(entry.episodeStillUrl, res))) return;
    if (entry.kind === 'cinema' && VIDEO_EXTS.has(entry.extension.toLowerCase())) {
      const thumbFile = await ensureVideoFrameThumb(entry);
      if (thumbFile && fs.existsSync(thumbFile)) {
        res.setHeader('Content-Type', 'image/jpeg');
        res.setHeader('Cache-Control', 'public, max-age=86400');
        fs.createReadStream(thumbFile).pipe(res);
        return;
      }
    }

    res.status(404).end();
  });

  app.get('/api/server/subtitle', async (req: Request, res: Response) => {
    await ensureServerIndexPopulated();
    const id = String(req.query.id || '').trim();
    const entry = serverFileIndex.get(id);
    if (!entry?.subtitlePath || !fs.existsSync(entry.subtitlePath)) {
      res.status(404).end();
      return;
    }
    const raw = fs.readFileSync(entry.subtitlePath, 'utf8');
    res.setHeader('Content-Type', 'text/vtt; charset=utf-8');
    if (entry.subtitlePath.toLowerCase().endsWith('.srt')) {
      const vtt =
        'WEBVTT\n\n' +
        raw.replace(/\r\n/g, '\n').replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2');
      res.send(vtt);
      return;
    }
    res.send(raw);
  });

  interface CachedLyricsEntry {
    text: string;
    source: string;
    updatedAt: number;
  }
  const lyricsDiskCache = new Map<string, CachedLyricsEntry>();
  try {
    if (fs.existsSync(LYRICS_CACHE_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(LYRICS_CACHE_PATH, 'utf8')) as Record<
        string,
        CachedLyricsEntry
      >;
      for (const [k, v] of Object.entries(parsed)) {
        if (v && typeof v.text === 'string') lyricsDiskCache.set(k, v);
      }
    }
  } catch {
    // Ignore corrupt lyrics cache
  }

  function persistLyricsCache() {
    try {
      const obj: Record<string, CachedLyricsEntry> = {};
      for (const [k, v] of lyricsDiskCache.entries()) obj[k] = v;
      writeJsonAtomic(LYRICS_CACHE_PATH, obj);
    } catch {
      // Ignore write error
    }
  }

  function cleanTrackSearchTitle(raw: string): string {
    return raw
      .replace(/^\d{1,3}[\s._-]+/, '')
      .replace(/\((feat|ft|with|prod|official|audio|lyric|lyrics|remaster|remastered)[^)]*\)/gi, '')
      .replace(/\[(feat|ft|official|audio|lyric|lyrics|remaster|remastered)[^\]]*\]/gi, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  async function lookupLyricsFromLrclib(
    title: string,
    artist?: string,
    album?: string,
    durationSec?: number,
    config?: ServerDirectoryConfig
  ): Promise<{ text: string; source: string } | null> {
    const activeCfg = config || loadServerConfig();
    const plugin = isPluginEnabled(activeCfg, 'lrclib-lyrics');
    if (!plugin) return null;

    const baseUrl = (plugin.endpointUrl || 'https://lrclib.net/api').replace(/\/+$/, '');
    const cleanTitle = cleanTrackSearchTitle(title);
    const cleanArtist = (artist || '').replace(/Unknown Artist/i, '').trim();
    const cleanAlbum =
      album && !/^(single|singles|library root)$/i.test(album.trim()) ? album.trim() : '';

    if (!cleanTitle) return null;
    const cacheKey = `${cleanArtist.toLowerCase()}::${cleanTitle.toLowerCase()}::${cleanAlbum.toLowerCase()}`;
    const cached = lyricsDiskCache.get(cacheKey);
    if (cached && cached.text) {
      return { text: cached.text, source: cached.source };
    }

    const headers: Record<string, string> = {
      'User-Agent': 'OmniGrid/3.0 (https://github.com/ai-mayhemyt/omnigrid)',
    };
    if (plugin.apiKey) headers.Authorization = `Bearer ${plugin.apiKey}`;

    const tryRecord = (hit?: { syncedLyrics?: string | null; plainLyrics?: string | null }) => {
      if (hit?.syncedLyrics?.trim()) {
        const res = { text: hit.syncedLyrics.trim(), source: 'LRCLIB Synced' };
        lyricsDiskCache.set(cacheKey, { ...res, updatedAt: Date.now() });
        persistLyricsCache();
        return res;
      }
      if (hit?.plainLyrics?.trim()) {
        const res = { text: hit.plainLyrics.trim(), source: 'LRCLIB Plain' };
        lyricsDiskCache.set(cacheKey, { ...res, updatedAt: Date.now() });
        persistLyricsCache();
        return res;
      }
      return null;
    };

    try {
      if (cleanArtist) {
        const params = new URLSearchParams({
          track_name: cleanTitle,
          artist_name: cleanArtist,
        });
        if (cleanAlbum) params.set('album_name', cleanAlbum);
        if (durationSec && durationSec > 0) params.set('duration', String(Math.round(durationSec)));
        const getRes = await fetch(`${baseUrl}/get?${params.toString()}`, {
          headers,
          signal: AbortSignal.timeout(5500),
        });
        if (getRes.ok) {
          const hit = (await getRes.json()) as {
            syncedLyrics?: string | null;
            plainLyrics?: string | null;
          };
          const out = tryRecord(hit);
          if (out) return out;
        }
      }

      const searchParams = new URLSearchParams();
      if (cleanArtist) {
        searchParams.set('track_name', cleanTitle);
        searchParams.set('artist_name', cleanArtist);
      } else {
        searchParams.set('q', cleanTitle);
      }
      const searchRes = await fetch(`${baseUrl}/search?${searchParams.toString()}`, {
        headers,
        signal: AbortSignal.timeout(5500),
      });
      if (searchRes.ok) {
        const hits = (await searchRes.json()) as Array<{
          syncedLyrics?: string | null;
          plainLyrics?: string | null;
        }>;
        const bestSynced = hits.find((h) => Boolean(h.syncedLyrics?.trim()));
        const out = tryRecord(bestSynced || hits[0]);
        if (out) return out;
      }
    } catch {
      // Ignore upstream LRCLIB network failures
    }

    return null;
  }

  app.get('/api/server/music/release-metadata', async (req: Request, res: Response) => {
    await ensureServerIndexPopulated();
    const id = String(req.query.id || '').trim();
    const entry = serverFileIndex.get(id);
    if (!entry || !fs.existsSync(entry.filePath)) {
      res.status(404).json({ ok: false, error: 'Track file not found on server.' });
      return;
    }

    try {
      const fileStat = fs.statSync(entry.filePath);
      const meta = await parseFile(entry.filePath, { skipCovers: true, duration: true });
      const relTags = extractServerReleaseTags(meta);
      const trackNumber =
        typeof meta.common.trackNumber === 'number' && meta.common.trackNumber > 0
          ? meta.common.trackNumber
          : entry.trackNumber;
      const trackTotal =
        typeof meta.common.trackTotal === 'number' && meta.common.trackTotal > 0
          ? meta.common.trackTotal
          : entry.trackTotal;
      const discNumber =
        typeof meta.common.discNumber === 'number' && meta.common.discNumber > 0
          ? meta.common.discNumber
          : entry.discNumber;
      const discTotal =
        typeof meta.common.discTotal === 'number' && meta.common.discTotal > 0
          ? meta.common.discTotal
          : entry.discTotal;
      const inferredType =
        relTags.releaseType ||
        inferServerReleaseType({
          album: meta.common.album?.trim() || entry.album,
          albumArtist: meta.common.albumArtist?.trim() || entry.albumArtist || entry.artist,
          relativePath: entry.filePath,
          trackNumber,
          trackTotal,
          discTotal,
          isCompilation: relTags.isCompilation,
        });
      const releaseType = relTags.releaseType || inferredType || 'album';
      const releaseTypeSource: 'tag' | 'inferred' = relTags.releaseTypeSource || 'inferred';

      entry.trackNumber = trackNumber;
      entry.trackTotal = trackTotal;
      entry.discNumber = discNumber;
      entry.discTotal = discTotal;
      entry.releaseType = releaseType;
      entry.releaseTypesRaw = relTags.releaseTypesRaw;
      entry.releaseStatus = relTags.releaseStatus;
      entry.isCompilation = relTags.isCompilation;
      entry.releaseTypeSource = releaseTypeSource;

      const tagCacheKey = `${entry.filePath}::${fileStat.size}::${Math.trunc(fileStat.mtimeMs)}`;
      const prevCache = audioTagCache.get(tagCacheKey) || {};
      audioTagCache.set(tagCacheKey, {
        ...prevCache,
        tagSchemaVersion: AUDIO_TAG_SCHEMA_VERSION,
        trackNumber,
        trackTotal,
        discNumber,
        discTotal,
        releaseType,
        releaseTypesRaw: relTags.releaseTypesRaw,
        releaseStatus: relTags.releaseStatus,
        isCompilation: relTags.isCompilation,
        releaseTypeSource: relTags.releaseTypeSource,
      });
      scheduleSaveAudioTagCache();

      res.json({
        ok: true,
        id: entry.id,
        title: meta.common.title?.trim() || entry.title,
        artist: meta.common.artist?.trim() || entry.artist,
        albumArtist: meta.common.albumArtist?.trim() || entry.albumArtist,
        album: meta.common.album?.trim() || entry.album,
        year: meta.common.year || entry.year,
        trackNumber,
        trackTotal,
        discNumber,
        discTotal,
        releaseType,
        releaseTypesRaw: relTags.releaseTypesRaw || [],
        releaseStatus: relTags.releaseStatus,
        isCompilation: Boolean(relTags.isCompilation),
        releaseTypeSource,
        container: meta.format.container,
        codec: meta.format.codec,
        tagTypes: meta.format.tagTypes || [],
        nativeReleaseTags: relTags.nativeReleaseTags,
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to parse audio file tags.',
      });
    }
  });

  app.get('/api/server/lyrics', async (req: Request, res: Response) => {
    await ensureServerIndexPopulated();
    const id = String(req.query.id || '').trim();
    const entry = serverFileIndex.get(id);
    if (!entry) {
      res.status(404).end();
      return;
    }

    // 1. Local .lrc sidecar file
    if (entry.lyricsPath && fs.existsSync(entry.lyricsPath)) {
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.setHeader('X-Lyrics-Source', 'Sidecar .lrc');
      res.send(fs.readFileSync(entry.lyricsPath, 'utf8'));
      return;
    }

    // 2. Embedded lyrics inside MP3 / FLAC / M4A tags
    let durationSec: number | undefined;
    if (fs.existsSync(entry.filePath)) {
      try {
        const meta = await parseFile(entry.filePath, { skipCovers: true });
        durationSec = meta.format.duration;
        const rawLyrics = meta.common.lyrics;
        if (Array.isArray(rawLyrics) && rawLyrics.length > 0) {
          const first = rawLyrics[0] as
            | string
            | { text?: string; syncText?: Array<{ timestamp?: number; text: string }> };
          if (typeof first === 'string' && first.trim()) {
            res.setHeader('Content-Type', 'text/plain; charset=utf-8');
            res.setHeader('X-Lyrics-Source', 'Embedded Tag');
            res.send(first.trim());
            return;
          }
          if (first && typeof first === 'object') {
            if (Array.isArray(first.syncText) && first.syncText.length > 0) {
              const lrc = first.syncText
                .map((line) => {
                  const ms = Math.max(0, Number(line.timestamp || 0));
                  const mins = Math.floor(ms / 60000);
                  const secs = Math.floor((ms % 60000) / 1000);
                  const cs = Math.floor((ms % 1000) / 10);
                  return `[${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(cs).padStart(2, '0')}] ${line.text}`;
                })
                .join('\n');
              res.setHeader('Content-Type', 'text/plain; charset=utf-8');
              res.setHeader('X-Lyrics-Source', 'Embedded Tag');
              res.send(lrc);
              return;
            }
            if (first.text?.trim()) {
              res.setHeader('Content-Type', 'text/plain; charset=utf-8');
              res.setHeader('X-Lyrics-Source', 'Embedded Tag');
              res.send(first.text.trim());
              return;
            }
          }
        }
      } catch {
        // Continue to LRCLIB
      }
    }

    // 3. LRCLIB synced/plain lyrics plugin
    const config = loadServerConfig();
    const lrclibHit = await lookupLyricsFromLrclib(
      entry.title,
      entry.artist,
      entry.album,
      durationSec,
      config
    );
    if (lrclibHit) {
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.setHeader('X-Lyrics-Source', lrclibHit.source);
      res.send(lrclibHit.text);
      return;
    }

    res.status(404).end();
  });

  app.get('/api/lyrics/lookup', async (req: Request, res: Response) => {
    const title = String(req.query.title || '').trim();
    const artist = String(req.query.artist || '').trim();
    const album = String(req.query.album || '').trim();
    if (!title) {
      res.status(400).end();
      return;
    }
    const config = loadServerConfig();
    const hit = await lookupLyricsFromLrclib(title, artist, album, undefined, config);
    if (!hit) {
      res.status(404).end();
      return;
    }
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('X-Lyrics-Source', hit.source);
    res.send(hit.text);
  });

  // Jellyfin-Style Metadata Endpoints (Enrich Batch, Refresh All, Search & Identify)
  app.post('/api/metadata/enrich-batch', async (req: Request, res: Response) => {
    const config = loadServerConfig();
    const items = Array.isArray(req.body?.items) ? (req.body.items as Array<{
      id: string;
      kind: string;
      sourceLibrary?: string;
      title: string;
      artist?: string;
      album?: string;
      year?: string | number;
      relativePath?: string;
    }>) : [];

    const enriched: Record<string, MetadataRecord> = {};
    for (const item of items.slice(0, 60)) {
      if (!item?.id || !item?.title || item.sourceLibrary === 'youtube') continue;
      const key = makeMetadataCacheKey({
        kind: item.kind || 'cinema',
        libraryKey: item.sourceLibrary,
        title: item.title,
        artist: item.artist,
        album: item.album,
        year: item.year,
        relativePath: item.relativePath,
      });
      const hit = await resolveOnlineMetadata(
        {
          cacheKey: key,
          kind: item.kind || 'cinema',
          libraryKey: item.sourceLibrary,
          title: item.title,
          artist: item.artist,
          album: item.album,
          year: item.year,
          relativePath: item.relativePath,
        },
        config,
        false
      );
      if (hit) enriched[item.id] = hit;
    }
    res.json({ enriched });
  });

  app.post('/api/metadata/refresh', async (req: Request, res: Response) => {
    const force = Boolean(req.body?.force);
    const clear = Boolean(req.body?.clear);
    if (clear) {
      metadataCache.clear();
      scheduleSaveMetadataCache();
    }
    const config = loadServerConfig();
    await ensureServerIndexPopulated();

    let refreshed = 0;
    const seen = new Set<string>();
    for (const entry of serverFileIndex.values()) {
      if (entry.libraryKey === 'youtube') continue;
      const cacheKey = makeMetadataCacheKey({
        kind: entry.kind,
        libraryKey: entry.libraryKey,
        title: entry.title,
        artist: entry.artist,
        albumArtist: entry.albumArtist,
        album: entry.album,
        year: entry.year,
        relativePath: path.basename(entry.filePath),
      });
      if (seen.has(cacheKey)) continue;
      seen.add(cacheKey);
      if (seen.size > 40) break;
      const hit = await resolveOnlineMetadata(
        {
          cacheKey,
          kind: entry.kind,
          libraryKey: entry.libraryKey,
          title: entry.title,
          artist: entry.artist,
          album: entry.album,
          year: entry.year,
        },
        config,
        force
      );
      if (hit) refreshed += 1;
    }

    const catalog = await scanAllServerLibraries(config);
    res.json({ ok: true, refreshed, cachedTotal: metadataCache.size, catalog });
  });

  app.post('/api/metadata/identify', async (req: Request, res: Response) => {
    const config = loadServerConfig();
    const { kind, sourceLibrary, title, artist, album, year, relativePath, searchQuery } = req.body || {};
    if (!title && !searchQuery) {
      res.status(400).json({ error: 'title or searchQuery required.' });
      return;
    }
    const cacheKey = makeMetadataCacheKey({
      kind: kind || 'cinema',
      libraryKey: sourceLibrary,
      title: String(title || searchQuery),
      artist,
      album,
      year,
      relativePath,
    });
    const record = await resolveOnlineMetadata(
      {
        cacheKey,
        kind: kind || 'cinema',
        libraryKey: sourceLibrary,
        title: String(searchQuery || title),
        artist,
        album,
        year,
        relativePath,
      },
      config,
      true
    );
    const catalog = await scanAllServerLibraries(config);
    res.json({ ok: true, record, catalog });
  });

  function isValidImageInput(raw?: unknown): string | undefined {
    if (typeof raw !== 'string') return undefined;
    const trimmed = raw.trim();
    if (!trimmed) return undefined;
    if (
      trimmed.startsWith('data:image/') ||
      trimmed.startsWith('/api/') ||
      isValidHttpUrl(trimmed)
    ) {
      return trimmed;
    }
    return undefined;
  }

  app.post('/api/metadata/edit', async (req: Request, res: Response) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const id = String(body.id || '').trim();
    const title = String(body.title || '').trim();
    if (!id || !title) {
      res.status(400).json({ error: 'Item id and title are required.' });
      return;
    }

    const idKey = `id::${id}`;
    const existing = metadataCache.get(idKey);
    const runtimeRaw = body.runtimeMin !== undefined ? Number(body.runtimeMin) : existing?.runtimeMin;
    const cleanRuntime =
      runtimeRaw !== undefined && Number.isFinite(runtimeRaw) && runtimeRaw > 0
        ? Math.round(runtimeRaw)
        : undefined;

    const cleanArr = (val: unknown, fallback?: string[]): string[] | undefined => {
      if (Array.isArray(val)) {
        const items = val.map((v) => String(v).trim()).filter(Boolean);
        return items.length > 0 ? items : undefined;
      }
      if (typeof val === 'string') {
        const items = val
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);
        return items.length > 0 ? items : undefined;
      }
      return fallback;
    };

    const record: MetadataRecord = {
      cacheKey: idKey,
      title,
      artist: body.artist !== undefined ? String(body.artist).trim() || undefined : existing?.artist,
      album: body.album !== undefined ? String(body.album).trim() || undefined : existing?.album,
      year:
        body.year !== undefined
          ? String(body.year).trim() || undefined
          : existing?.year,
      overview:
        body.overview !== undefined ? String(body.overview).trim() || undefined : existing?.overview,
      tagline:
        body.tagline !== undefined ? String(body.tagline).trim() || undefined : existing?.tagline,
      rating:
        body.rating !== undefined ? String(body.rating).trim() || undefined : existing?.rating,
      runtimeMin: cleanRuntime,
      genres: cleanArr(body.genres, existing?.genres),
      cast: cleanArr(body.cast, existing?.cast),
      posterUrl:
        body.posterUrl !== undefined
          ? isValidImageInput(body.posterUrl)
          : existing?.posterUrl,
      backdropUrl:
        body.backdropUrl !== undefined
          ? isValidImageInput(body.backdropUrl)
          : existing?.backdropUrl,
      logoUrl:
        body.logoUrl !== undefined
          ? isValidImageInput(body.logoUrl)
          : existing?.logoUrl,
      provider: 'Manual Edit',
      updatedAt: Date.now(),
    };

    metadataCache.set(idKey, record);
    try {
      const obj: Record<string, MetadataRecord> = {};
      for (const [k, v] of metadataCache.entries()) obj[k] = v;
      writeJsonAtomic(METADATA_CACHE_PATH, obj);
    } catch {
      scheduleSaveMetadataCache();
    }

    const config = loadServerConfig();
    const catalog = await scanAllServerLibraries(config);
    res.json({ ok: true, record, catalog });
  });

  // Admin Dashboard Endpoints (System Telemetry, FFmpeg, Active Streams, Plugins, Bridge Sync)
  app.get('/api/admin/overview', async (_req: Request, res: Response) => {
    const config = loadServerConfig();
    const [ffmpeg, ffprobe] = await Promise.all([
      resolveBinaryPath(config.transcoding?.ffmpegPath || '', 'ffmpeg'),
      resolveBinaryPath(config.transcoding?.ffprobePath || '', 'ffprobe'),
    ]);

    const { bridgeToken: _secret, plugins, ...safeConfig } = config;
    res.json({
      system: {
        hostname: os.hostname(),
        platform: process.platform,
        arch: process.arch,
        cpus: os.cpus().length,
        totalMemMb: Math.round(os.totalmem() / (1024 * 1024)),
        freeMemMb: Math.round(os.freemem() / (1024 * 1024)),
        uptimeSec: Math.round(process.uptime()),
        nodeVersion: process.version,
        port: PORT,
        configPath: CONFIG_FILE_PATH,
      },
      ffmpeg: {
        available: Boolean(ffmpeg.path),
        ffmpegPath: ffmpeg.path,
        ffmpegVersion: ffmpeg.version,
        ffprobeAvailable: Boolean(ffprobe.path),
        ffprobePath: ffprobe.path,
      },
      transcoding: config.transcoding || DEFAULT_TRANSCODING_CONFIG,
      plugins: (plugins || []).map((p) => ({
        ...p,
        apiKey: p.apiKey ? '••••••••' : '',
        hasApiKey: Boolean(p.apiKey),
      })),
      activeSessions: Array.from(activeStreamSessions.values()).map(({ kill: _k, ...rest }) => rest),
      metadataCacheCount: metadataCache.size,
      indexedFilesCount: serverFileIndex.size,
      bridge: {
        url: safeConfig.bridgeUrl || '',
        configured: Boolean(config.bridgeUrl && config.bridgeToken),
      },
    });
  });

  app.post('/api/admin/transcoding', (req: Request, res: Response) => {
    const saved = saveServerConfig({ transcoding: req.body });
    res.json({ ok: true, transcoding: saved.transcoding });
  });

  app.get('/api/admin/transcoding/test', async (req: Request, res: Response) => {
    const config = loadServerConfig();
    const customFfmpeg = String(req.query.ffmpegPath || config.transcoding?.ffmpegPath || '').trim();
    const customFfprobe = String(req.query.ffprobePath || config.transcoding?.ffprobePath || '').trim();
    const hwAccel = (String(req.query.hwAccel || config.transcoding?.hwAccel || 'none') as TranscodingConfig['hwAccel']);

    const [ffmpeg, ffprobe] = await Promise.all([
      resolveBinaryPath(customFfmpeg, 'ffmpeg'),
      resolveBinaryPath(customFfprobe, 'ffprobe'),
    ]);
    const driNodes = detectDriRenderNodes();

    let encoderOk = false;
    let encoderMessage = '';
    let recommendedHwAccel: TranscodingConfig['hwAccel'] = 'none';

    if (ffmpeg.path) {
      const testEncoder = async (mode: TranscodingConfig['hwAccel']) => {
        const testArgs: string[] = ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=black:s=320x240:d=0.1'];
        if (mode === 'vaapi') {
          const dev = driNodes.find((d) => d.writable)?.path || driNodes[0]?.path || '/dev/dri/renderD128';
          testArgs.unshift('-vaapi_device', dev);
          testArgs.push('-vf', 'format=nv12,hwupload', '-c:v', 'h264_vaapi');
        } else if (mode === 'amf') {
          testArgs.push('-c:v', 'h264_amf');
        } else if (mode === 'nvenc') {
          testArgs.push('-c:v', 'h264_nvenc');
        } else if (mode === 'qsv') {
          testArgs.push('-c:v', 'h264_qsv');
        } else if (mode === 'videotoolbox') {
          testArgs.push('-c:v', 'h264_videotoolbox');
        } else {
          testArgs.push('-c:v', 'libx264', '-preset', 'ultrafast');
        }
        testArgs.push('-frames:v', '1', '-f', 'null', '-');
        await execFileAsync(ffmpeg.path!, testArgs, 5000);
      };

      try {
        await testEncoder(hwAccel);
        encoderOk = true;
        encoderMessage =
          hwAccel === 'none'
            ? `Software libx264 verified using ${ffmpeg.path}.`
            : `Hardware encoder (${hwAccel.toUpperCase()}) verified and ready.`;
      } catch (err) {
        encoderOk = false;
        encoderMessage = err instanceof Error ? err.message : `Encoder ${hwAccel} test failed.`;
      }

      if (process.platform === 'linux' && driNodes.some((d) => d.writable)) {
        try {
          await testEncoder('vaapi');
          recommendedHwAccel = 'vaapi';
        } catch {
          recommendedHwAccel = 'none';
        }
      } else if (process.platform === 'win32') {
        try {
          await testEncoder('amf');
          recommendedHwAccel = 'amf';
        } catch {
          recommendedHwAccel = 'none';
        }
      }
    } else {
      encoderMessage =
        process.platform === 'win32'
          ? 'FFmpeg not found. Install FFmpeg to C:\\ffmpeg\\bin\\ffmpeg.exe or winget install Gyan.FFmpeg.'
          : 'FFmpeg not found. Run: sudo apt update && sudo apt install -y ffmpeg';
    }

    res.json({
      platform: process.platform,
      ffmpegAvailable: Boolean(ffmpeg.path),
      ffmpegPath: ffmpeg.path,
      ffmpegVersion: ffmpeg.version,
      ffprobeAvailable: Boolean(ffprobe.path),
      ffprobePath: ffprobe.path,
      driNodes,
      recommendedHwAccel,
      testedHwAccel: hwAccel,
      encoderOk,
      encoderMessage,
    });
  });

  app.post('/api/admin/bridge', (req: Request, res: Response) => {
    const hasUrl = req.body?.url !== undefined;
    const url = hasUrl ? String(req.body.url || '').trim() : undefined;
    const token = req.body?.token !== undefined ? String(req.body.token).trim() : undefined;
    const clearToken = req.body?.clearToken === true;
    const saved = saveServerConfig({
      ...(hasUrl ? { bridgeUrl: url } : {}),
      ...(token ? { bridgeToken: token } : {}),
      ...(clearToken ? { clearBridgeToken: true } : {}),
      ...(req.body?.bridgeSettings && typeof req.body.bridgeSettings === 'object'
        ? { bridgeSettings: req.body.bridgeSettings }
        : {}),
    });
    res.json({
      ok: true,
      bridge: {
        url: saved.bridgeUrl || '',
        configured: Boolean(saved.bridgeUrl && saved.bridgeToken),
        hasToken: Boolean(saved.bridgeToken),
      },
    });
  });

  app.post('/api/admin/plugins', (req: Request, res: Response) => {
    const config = loadServerConfig();
    const current = config.plugins || [];
    const incoming = req.body as Partial<PluginConfig>;
    if (!incoming?.id) {
      res.status(400).json({ error: 'Plugin id is required.' });
      return;
    }

    const idx = current.findIndex((p) => p.id === incoming.id);
    let nextPlugins: PluginConfig[];
    if (idx >= 0) {
      nextPlugins = current.map((p) => {
        if (p.id !== incoming.id) return p;
        const cleanApiKey =
          incoming.apiKey !== undefined && incoming.apiKey !== '••••••••'
            ? String(incoming.apiKey).trim()
            : p.apiKey;
        return {
          ...p,
          ...incoming,
          apiKey: cleanApiKey,
        };
      });
    } else {
      nextPlugins = [
        ...current,
        {
          id: String(incoming.id).replace(/[^a-z0-9-_]/gi, '-').toLowerCase(),
          name: String(incoming.name || incoming.id),
          version: String(incoming.version || '1.0.0'),
          author: String(incoming.author || 'Custom Plugin'),
          category: incoming.category || 'metadata',
          description: String(incoming.description || 'User-installed plugin'),
          enabled: incoming.enabled ?? true,
          builtIn: false,
          supports: incoming.supports || ['movies', 'tv', 'music'],
          endpointUrl: incoming.endpointUrl ? String(incoming.endpointUrl).trim() : undefined,
          apiKey: incoming.apiKey ? String(incoming.apiKey).trim() : undefined,
        },
      ];
    }

    const saved = saveServerConfig({ plugins: nextPlugins });
    res.json({
      ok: true,
      plugins: (saved.plugins || []).map((p) => ({
        ...p,
        apiKey: p.apiKey ? '••••••••' : '',
        hasApiKey: Boolean(p.apiKey),
      })),
    });
  });

  app.delete('/api/admin/plugins/:id', (req: Request, res: Response) => {
    const id = String(req.params.id || '');
    const config = loadServerConfig();
    const nextPlugins = (config.plugins || []).filter((p) => p.builtIn || p.id !== id);
    const saved = saveServerConfig({ plugins: nextPlugins });
    res.json({
      ok: true,
      plugins: (saved.plugins || []).map((p) => ({
        ...p,
        apiKey: p.apiKey ? '••••••••' : '',
        hasApiKey: Boolean(p.apiKey),
      })),
    });
  });

  app.post('/api/admin/sessions/:id/kill', (req: Request, res: Response) => {
    const id = String(req.params.id || '');
    const session = activeStreamSessions.get(id);
    if (session) {
      session.kill?.();
      activeStreamSessions.delete(id);
    }
    res.json({ ok: true });
  });

  // Server-Persisted Radio Station Manager + MediaGrabber / Navidrome Radio Sync
  async function fetchBridgeRadioStations(
    serverUrl?: string,
    token?: string
  ): Promise<ServerRadioStation[]> {
    const base = (serverUrl || '').trim().replace(/\/+$/, '');
    if (!base || !isValidHttpUrl(base)) return [];
    const headers: Record<string, string> = {};
    if (token) headers.Authorization = `Bearer ${token}`;

    const candidatePaths = [
      '/api/omnigrid/catalog?library=radio&limit=250',
      '/api/omnigrid/radio',
      '/api/radio/stations',
      '/api/radio',
    ];
    for (const p of candidatePaths) {
      try {
        const upstream = await fetch(`${base}${p}`, {
          headers,
          signal: AbortSignal.timeout(4500),
        });
        if (!upstream.ok) continue;
        const data = (await upstream.json()) as {
          radio?: Array<Record<string, unknown>>;
          stations?: Array<Record<string, unknown>>;
          items?: Array<Record<string, unknown>>;
        };
        const raw = Array.isArray(data)
          ? (data as Array<Record<string, unknown>>)
          : data.radio || data.stations || data.items || [];
        if (!Array.isArray(raw) || raw.length === 0) continue;
        return raw
          .map((s, idx) => ({
            id: String(s.id || s.stationuuid || `mg_radio_${idx}`),
            name: String(s.name || s.title || `Station ${idx + 1}`),
            url: String(s.url || s.streamUrl || s.homePageUrl || '').trim(),
            favicon: s.favicon ? String(s.favicon) : s.logoUrl ? String(s.logoUrl) : undefined,
            country: s.country ? String(s.country) : undefined,
            tags: s.tags ? String(s.tags) : s.genre ? String(s.genre) : 'MediaGrabber Radio',
            bitrate: s.bitrate ? Number(s.bitrate) : undefined,
            codec: s.codec ? String(s.codec) : undefined,
          }))
          .filter((s) => isValidHttpUrl(s.url));
      } catch {
        // Try next candidate
      }
    }
    return [];
  }

  async function pushBridgeRadioSync(
    serverUrl: string | undefined,
    token: string | undefined,
    method: 'POST' | 'PUT' | 'DELETE',
    stationId: string,
    payload?: Partial<ServerRadioStation>
  ): Promise<void> {
    const base = (serverUrl || '').trim().replace(/\/+$/, '');
    if (!base || !isValidHttpUrl(base)) return;
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    const endpoints =
      method === 'POST'
        ? ['/api/omnigrid/radio', '/api/radio/stations']
        : [`/api/omnigrid/radio/${encodeURIComponent(stationId)}`, `/api/radio/stations/${encodeURIComponent(stationId)}`];
    for (const p of endpoints) {
      try {
        const res = await fetch(`${base}${p}`, {
          method,
          headers,
          body: payload ? JSON.stringify(payload) : undefined,
          signal: AbortSignal.timeout(3500),
        });
        if (res.ok) return;
      } catch {
        // Best-effort bridge sync
      }
    }
  }

  app.get('/api/server/radio', async (req: Request, res: Response) => {
    const config = loadServerConfig();
    const bridgeUrl = String(req.query.server || config.bridgeUrl || '').trim();
    const bridgeToken = String(req.query.token || config.bridgeToken || '').trim();
    const bridgeStations = bridgeUrl
      ? await fetchBridgeRadioStations(bridgeUrl, bridgeToken)
      : [];
    res.json({
      ok: true,
      customStations: config.radioStations || [],
      overrides: config.radioOverrides || {},
      hiddenIds: config.hiddenRadioIds || [],
      bridgeStations,
    });
  });

  app.post('/api/server/radio', async (req: Request, res: Response) => {
    const body = (req.body || {}) as {
      station?: Partial<ServerRadioStation>;
      bridgeServer?: string;
      bridgeToken?: string;
    };
    const st = body.station || {};
    const name = String(st.name || '').trim();
    const url = String(st.url || '').trim();
    if (!name || !isValidHttpUrl(url)) {
      res.status(400).json({ error: 'Valid station name and http(s) stream URL are required.' });
      return;
    }

    const config = loadServerConfig();
    const newStation: ServerRadioStation = {
      id: st.id && String(st.id).trim() ? String(st.id).trim() : `srv_radio_${Date.now()}`,
      name,
      url,
      favicon: st.favicon ? String(st.favicon).trim() || undefined : undefined,
      tags: st.tags ? String(st.tags).trim() || 'Custom Stream' : 'Custom Stream',
      country: st.country ? String(st.country).trim() : undefined,
      bitrate: st.bitrate ? Number(st.bitrate) : undefined,
      codec: st.codec ? String(st.codec) : undefined,
      isCustom: true,
    };

    const nextStations = [
      newStation,
      ...(config.radioStations || []).filter((s) => s.id !== newStation.id),
    ];
    const saved = saveServerConfig({ radioStations: nextStations });
    void pushBridgeRadioSync(
      body.bridgeServer || saved.bridgeUrl,
      body.bridgeToken || saved.bridgeToken,
      'POST',
      newStation.id,
      newStation
    );

    res.json({
      ok: true,
      customStations: saved.radioStations || [],
      overrides: saved.radioOverrides || {},
      hiddenIds: saved.hiddenRadioIds || [],
    });
  });

  app.put('/api/server/radio/:id', async (req: Request, res: Response) => {
    const id = String(req.params.id || '').trim();
    const body = (req.body || {}) as {
      updates?: Partial<ServerRadioStation>;
      bridgeServer?: string;
      bridgeToken?: string;
    };
    const updates = body.updates || {};
    if (!id) {
      res.status(400).json({ error: 'Station id is required.' });
      return;
    }
    if (updates.url !== undefined && updates.url.trim() && !isValidHttpUrl(updates.url.trim())) {
      res.status(400).json({ error: 'Stream URL must be a valid http(s) URL.' });
      return;
    }

    const config = loadServerConfig();
    const currentStations = config.radioStations || [];
    const customIdx = currentStations.findIndex((s) => s.id === id);

    let saved: ServerDirectoryConfig;
    if (customIdx >= 0) {
      const nextStations = currentStations.map((s) =>
        s.id === id
          ? {
              ...s,
              ...(updates.name !== undefined ? { name: updates.name.trim() || s.name } : {}),
              ...(updates.url !== undefined ? { url: updates.url.trim() || s.url } : {}),
              ...(updates.favicon !== undefined ? { favicon: updates.favicon.trim() || undefined } : {}),
              ...(updates.tags !== undefined ? { tags: updates.tags.trim() || undefined } : {}),
            }
          : s
      );
      saved = saveServerConfig({ radioStations: nextStations });
    } else {
      const prevOverrides = config.radioOverrides || {};
      const nextOverride: Partial<ServerRadioStation> = {
        ...(prevOverrides[id] || {}),
        ...(updates.name !== undefined ? { name: updates.name.trim() || undefined } : {}),
        ...(updates.url !== undefined ? { url: updates.url.trim() || undefined } : {}),
        ...(updates.favicon !== undefined ? { favicon: updates.favicon.trim() } : {}),
        ...(updates.tags !== undefined ? { tags: updates.tags.trim() } : {}),
      };
      saved = saveServerConfig({
        radioOverrides: { ...prevOverrides, [id]: nextOverride },
      });
    }

    void pushBridgeRadioSync(
      body.bridgeServer || saved.bridgeUrl,
      body.bridgeToken || saved.bridgeToken,
      'PUT',
      id,
      updates
    );

    res.json({
      ok: true,
      customStations: saved.radioStations || [],
      overrides: saved.radioOverrides || {},
      hiddenIds: saved.hiddenRadioIds || [],
    });
  });

  app.delete('/api/server/radio/:id', async (req: Request, res: Response) => {
    const id = String(req.params.id || '').trim();
    const bridgeServer = String(req.query.bridgeServer || '').trim();
    const bridgeToken = String(req.query.bridgeToken || '').trim();
    const config = loadServerConfig();

    const nextStations = (config.radioStations || []).filter((s) => s.id !== id);
    const nextHidden = Array.from(new Set([...(config.hiddenRadioIds || []), id]));
    const nextOverrides = { ...(config.radioOverrides || {}) };
    delete nextOverrides[id];

    const saved = saveServerConfig({
      radioStations: nextStations,
      hiddenRadioIds: nextHidden,
      radioOverrides: nextOverrides,
    });

    void pushBridgeRadioSync(
      bridgeServer || saved.bridgeUrl,
      bridgeToken || saved.bridgeToken,
      'DELETE',
      id
    );

    res.json({
      ok: true,
      customStations: saved.radioStations || [],
      overrides: saved.radioOverrides || {},
      hiddenIds: saved.hiddenRadioIds || [],
    });
  });

  app.post('/api/server/radio/restore', (_req: Request, res: Response) => {
    const saved = saveServerConfig({ hiddenRadioIds: [] });
    res.json({
      ok: true,
      customStations: saved.radioStations || [],
      overrides: saved.radioOverrides || {},
      hiddenIds: saved.hiddenRadioIds || [],
    });
  });

  function stripHtmlTags(html: string): string {
    return decodeXmlEntities(
      html
        .replace(/<[^>]+>/g, ' ')
        .replace(/&nbsp;/gi, ' ')
        .replace(/\s+/g, ' ')
        .trim()
    );
  }

  app.get('/api/server/epub/chapters', async (req: Request, res: Response) => {
    ensureServerIndexPopulated();
    const id = String(req.query.id || '').trim();
    const entry = serverFileIndex.get(id);
    if (!entry || !fs.existsSync(entry.filePath)) {
      res.status(404).json({ error: 'EPUB file not found.' });
      return;
    }
    try {
      const buf = fs.readFileSync(entry.filePath);
      const zip = await JSZip.loadAsync(buf);
      const containerFile = zip.file('META-INF/container.xml');
      if (!containerFile) {
        res.status(400).json({ error: 'Invalid EPUB: missing META-INF/container.xml' });
        return;
      }
      const containerXml = await containerFile.async('string');
      const opfPath = containerXml.match(/full-path="([^"]+)"/i)?.[1];
      if (!opfPath) {
        res.status(400).json({ error: 'Invalid EPUB: missing OPF path' });
        return;
      }
      const opfFile = zip.file(opfPath);
      if (!opfFile) {
        res.status(400).json({ error: 'Invalid EPUB: OPF not found' });
        return;
      }
      const opfDir = opfPath.includes('/') ? opfPath.slice(0, opfPath.lastIndexOf('/') + 1) : '';
      const opfXml = await opfFile.async('string');

      const manifestMap = new Map<string, string>();
      for (const m of opfXml.matchAll(/<item\s+([^>]+)>/gi)) {
        const attrs = m[1];
        const itemId = attrs.match(/\bid="([^"]+)"/i)?.[1];
        const href = attrs.match(/\bhref="([^"]+)"/i)?.[1];
        if (itemId && href) manifestMap.set(itemId, href);
      }

      const spineIds: string[] = [];
      for (const m of opfXml.matchAll(/<itemref\s+([^>]+)>/gi)) {
        const idref = m[1].match(/\bidref="([^"]+)"/i)?.[1];
        if (idref) spineIds.push(idref);
      }

      const chapters: Array<{
        index: number;
        id: string;
        title: string;
        href: string;
        blocks: Array<{ tag: 'h1' | 'h2' | 'h3' | 'p' | 'blockquote' | 'li'; text: string }>;
      }> = [];

      let chapterIdx = 0;
      for (const idref of spineIds) {
        const href = manifestMap.get(idref);
        if (!href) continue;
        const cleanHref = decodeURIComponent(href.split('#')[0]);
        const zipEntry = zip.file(`${opfDir}${cleanHref}`) || zip.file(cleanHref);
        if (!zipEntry) continue;

        const html = await zipEntry.async('string');
        const blocks: Array<{
          tag: 'h1' | 'h2' | 'h3' | 'p' | 'blockquote' | 'li';
          text: string;
        }> = [];
        for (const m of html.matchAll(/<(h1|h2|h3|p|blockquote|li)\b[^>]*>([\s\S]*?)<\/\1>/gi)) {
          const tag = m[1].toLowerCase() as 'h1' | 'h2' | 'h3' | 'p' | 'blockquote' | 'li';
          const text = stripHtmlTags(m[2]);
          if (text) blocks.push({ tag, text });
        }
        if (blocks.length === 0) continue;
        const heading = blocks.find((b) => b.tag === 'h1' || b.tag === 'h2' || b.tag === 'h3');
        const docTitle = stripHtmlTags(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || '');
        chapters.push({
          index: chapterIdx,
          id: idref,
          title: heading?.text || docTitle || `Chapter ${chapterIdx + 1}`,
          href: cleanHref,
          blocks,
        });
        chapterIdx += 1;
      }

      res.json({ chapters });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Unable to parse EPUB chapters.',
      });
    }
  });

  async function listServerCbzImages(filePath: string) {
    const buf = fs.readFileSync(filePath);
    const zip = await JSZip.loadAsync(buf);
    const names = Object.keys(zip.files)
      .filter((name) => {
        const e = zip.files[name];
        if (e.dir) return false;
        const lower = name.toLowerCase();
        return (
          !lower.startsWith('__macosx') &&
          (lower.endsWith('.jpg') ||
            lower.endsWith('.jpeg') ||
            lower.endsWith('.png') ||
            lower.endsWith('.webp') ||
            lower.endsWith('.gif'))
        );
      })
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    return { zip, names };
  }

  app.get('/api/server/cbz/pages', async (req: Request, res: Response) => {
    ensureServerIndexPopulated();
    const id = String(req.query.id || '').trim();
    const entry = serverFileIndex.get(id);
    if (!entry || !fs.existsSync(entry.filePath)) {
      res.status(404).json({ error: 'CBZ file not found.' });
      return;
    }
    try {
      const { names } = await listServerCbzImages(entry.filePath);
      res.json({
        pages: names.map((filename, index) => ({
          index,
          name: path.basename(filename),
          filename,
        })),
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Unable to read CBZ archive.',
      });
    }
  });

  app.get('/api/server/cbz/page', async (req: Request, res: Response) => {
    ensureServerIndexPopulated();
    const id = String(req.query.id || '').trim();
    const pageIdx = Number(req.query.page || 0);
    const entry = serverFileIndex.get(id);
    if (!entry || !fs.existsSync(entry.filePath)) {
      res.status(404).end();
      return;
    }
    try {
      const { zip, names } = await listServerCbzImages(entry.filePath);
      const name = names[pageIdx];
      if (!name) {
        res.status(404).end();
        return;
      }
      const data = await zip.files[name].async('nodebuffer');
      res.setHeader('Content-Type', getMimeType(path.extname(name)));
      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.send(data);
    } catch {
      res.status(500).end();
    }
  });

  const featureRoutes = registerOmniGridFeatureRoutes({
    app,
    DATA_DIR,
    writeJsonAtomic,
    loadServerConfig,
    saveServerConfig,
    resolveBinaryPath,
    scanAllServerLibraries,
    organizeShortsIntoGallery: runOrganizeShorts,
    ensureServerIndexPopulated,
    serverFileIndex,
    isValidHttpUrl,
  });

  registerOmniGridProRoutes({
    app,
    DATA_DIR,
    writeJsonAtomic,
    loadServerConfig,
    saveServerConfig,
    resolveBinaryPath,
    scanAllServerLibraries,
    organizeShortsIntoGallery: runOrganizeShorts,
    ensureServerIndexPopulated,
    serverFileIndex,
    isValidHttpUrl,
  });

  registerOmniGridMegaRoutes({
    app,
    DATA_DIR,
    writeJsonAtomic,
    loadServerConfig,
    saveServerConfig,
    resolveBinaryPath,
    scanAllServerLibraries,
    organizeShortsIntoGallery: runOrganizeShorts,
    ensureServerIndexPopulated,
    serverFileIndex,
    isValidHttpUrl,
  });

  const httpServer = http.createServer(app);
  featureRoutes.attachWatchPartyWebSocket(httpServer);

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const disableHmr = process.env.DISABLE_HMR === 'true' || Boolean(process.env.K_SERVICE);
    if (disableHmr) {
      app.get('/@vite/client', (_req, res) => {
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        res.send(`const sheetsMap = new Map();
const linkSheetsMap = new Map();
if ("document" in globalThis) {
  document.querySelectorAll("style[data-vite-dev-id]").forEach((el) => {
    sheetsMap.set(el.getAttribute("data-vite-dev-id"), el);
  });
  document.querySelectorAll('link[rel="stylesheet"][data-vite-dev-id]').forEach((el) => {
    linkSheetsMap.set(el.getAttribute("data-vite-dev-id"), el);
  });
}
let lastInsertedStyle;
export function updateStyle(id, content) {
  if (linkSheetsMap.has(id)) return;
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement("style");
    style.setAttribute("type", "text/css");
    style.setAttribute("data-vite-dev-id", id);
    style.textContent = content;
    if (!lastInsertedStyle) {
      document.head.appendChild(style);
      setTimeout(() => { lastInsertedStyle = undefined; }, 0);
    } else {
      lastInsertedStyle.insertAdjacentElement("afterend", style);
    }
    lastInsertedStyle = style;
  } else if (style.textContent !== content) {
    style.textContent = content;
  }
  sheetsMap.set(id, style);
}
export function removeStyle(id) {
  if (linkSheetsMap.has(id)) {
    document.querySelectorAll(\`link[rel="stylesheet"][data-vite-dev-id="\${CSS.escape(id)}"]\`).forEach((el) => el.remove());
    linkSheetsMap.delete(id);
  }
  const style = sheetsMap.get(id);
  if (style) {
    document.head.removeChild(style);
    sheetsMap.delete(id);
  }
}
export function createHotContext() {
  const noop = () => {};
  return {
    data: {},
    accept: noop,
    acceptExports: noop,
    dispose: noop,
    prune: noop,
    decline: noop,
    invalidate: noop,
    on: noop,
    off: noop,
    send: noop,
  };
}
export function injectQuery(url, queryToInject) {
  if (url[0] !== "." && url[0] !== "/") return url;
  const pathname = url.replace(/[?#].*$/, "");
  const { search, hash } = new URL(url, "http://vite.dev");
  return \`\${pathname}?\${queryToInject}\${search ? "&" + search.slice(1) : ""}\${hash || ""}\`;
}
const BaseEl = typeof HTMLElement !== "undefined" ? HTMLElement : class {};
export class ErrorOverlay extends BaseEl {
  constructor(err) {
    super();
    if (err && console && console.error) console.error("[vite]", err);
  }
  close() {
    this.parentNode?.removeChild(this);
  }
}
`);
      });
    }
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: disableHmr ? false : { server: httpServer },
        ws: disableHmr ? false : undefined,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    const indexHtml = path.join(distDir, 'index.html');
    if (!fs.existsSync(indexHtml)) {
      console.warn(
        `[OmniGrid] Warning: ${indexHtml} not found. Run "npm run build" before starting production mode.`
      );
    }
    app.use(
      express.static(distDir, {
        setHeaders: (res, filePath) => {
          const base = path.basename(filePath);
          if (base === 'index.html' || base === 'sw.js' || base === 'registerSW.js') {
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
          }
        },
      })
    );
    app.use((req, res, next) => {
      if (
        req.method !== 'GET' ||
        req.path.startsWith('/api/') ||
        req.path.startsWith('/assets/') ||
        req.path.startsWith('/src/') ||
        Boolean(path.extname(req.path))
      ) {
        res.status(404).end();
        return;
      }
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.sendFile(indexHtml);
    });
  }

  httpServer.on('error', (err: NodeJS.ErrnoException) => {
    if (err.code === 'EADDRINUSE') {
      console.error(
        `[OmniGrid] Port ${PORT} is already in use. Stop the existing process or run with a different PORT.`
      );
    } else if (err.code === 'EACCES') {
      console.error(
        `[OmniGrid] Permission denied binding to port ${PORT}. Use port >= 1024 or run via systemd/sudo.`
      );
    } else {
      console.error('[OmniGrid] Server startup error:', err);
    }
    process.exit(1);
  });

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`OmniGrid server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('[OmniGrid] Fatal startup error:', err);
  process.exit(1);
});
