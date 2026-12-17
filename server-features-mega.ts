import { spawn } from 'child_process';
import crypto from 'crypto';
import type { Request, Response } from 'express';
import fs from 'fs';
import http from 'http';
import https from 'https';
import net from 'net';
import path from 'path';
import type { FeatureRoutesContext, ServerIndexedEntry } from './server-features';

interface MegaStateFile {
  parentalPolicies: Record<
    string,
    {
      profileId: string;
      maxAgeRating: 'ALL' | 'G' | 'PG' | 'PG-13' | 'R';
      blockedGenres: string[];
      blockedLibraries: string[];
      updatedAt: number;
    }
  >;
  scrobbleConfig: {
    enabled: boolean;
    traktUsername: string;
    autoMarkCompleteAtPercent: number;
    lastScrobbledTitle?: string;
    lastScrobbledAt?: number | null;
  };
  channelOverrides: Record<
    string,
    {
      channelId: string;
      customNumber?: string;
      customLogo?: string;
      customGroup?: string;
      customName?: string;
      backupUrl?: string;
    }
  >;
  householdRequests: Array<{
    id: string;
    title: string;
    mediaType: 'movie' | 'tv' | 'music' | 'book';
    requestedBy: string;
    note?: string;
    status: 'pending' | 'approved' | 'grabbed' | 'available' | 'denied';
    createdAt: number;
    updatedAt: number;
  }>;
  retentionRules: Array<{
    id: string;
    name: string;
    target: 'dvr' | 'shorts' | 'radio-recordings';
    maxAgeDays: number;
    watchedOnly: boolean;
    enabled: boolean;
    lastRunAt?: number | null;
    lastDeletedCount?: number;
  }>;
  artistCache: Record<
    string,
    {
      bio: string;
      imageUrl?: string;
      fetchedAt: number;
    }
  >;
  actorCache: Record<
    string,
    {
      bio: string;
      imageUrl?: string;
      fetchedAt: number;
    }
  >;
  radioHistory: Array<{
    id: string;
    stationId: string;
    stationName: string;
    streamTitle: string;
    artist?: string;
    track?: string;
    heardAt: number;
  }>;
  radioSchedules: Array<{
    id: string;
    stationId: string;
    stationName: string;
    streamUrl: string;
    showTitle: string;
    dayOfWeek: number;
    hour: number;
    minute: number;
    durationMinutes: number;
    autoSplitBySong: boolean;
    enabled: boolean;
    lastRunAt: number | null;
  }>;
  radioPresets: Array<{
    slot: number;
    stationId: string;
  }>;
  updateChannel: 'release' | 'nightly';
  updateRepo: string;
}

const DEFAULT_MEGA_STATE: MegaStateFile = {
  parentalPolicies: {},
  scrobbleConfig: {
    enabled: false,
    traktUsername: '',
    autoMarkCompleteAtPercent: 90,
    lastScrobbledAt: null,
  },
  channelOverrides: {},
  householdRequests: [],
  retentionRules: [],
  artistCache: {},
  actorCache: {},
  radioHistory: [],
  radioSchedules: [],
  radioPresets: [],
  updateChannel: 'release',
  updateRepo: 'ai-mayhemyt/omnigrid',
};

const ALLOWED_EXTERNAL_HOSTS = new Set([
  'en.wikipedia.org',
  'api.dictionaryapi.dev',
  'de1.api.radio-browser.info',
  'at1.api.radio-browser.info',
  'nl1.api.radio-browser.info',
  'api.github.com',
]);

function isPrivateOrBlockedHost(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return true;
  if (
    host === 'localhost' ||
    host === '::1' ||
    host === '0.0.0.0' ||
    host === 'metadata.google.internal' ||
    host === 'metadata.goog' ||
    host.endsWith('.localhost') ||
    host.endsWith('.internal')
  ) {
    return true;
  }
  if (host.startsWith('169.254.') || host.startsWith('fe80:')) return true;
  const ipVersion = net.isIP(host);
  if (ipVersion === 4) {
    const parts = host.split('.').map(Number);
    if (parts[0] === 10 || parts[0] === 127 || parts[0] === 0) return true;
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
    if (parts[0] === 192 && parts[1] === 168) return true;
    if (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) return true;
  } else if (ipVersion === 6) {
    if (host.startsWith('fc') || host.startsWith('fd') || host === '::1') return true;
  }
  return false;
}

function assertSafeHttpUrl(rawUrl: string, requireAllowlist = false): URL {
  const parsed = new URL(String(rawUrl || '').trim());
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only http and https URLs are allowed.');
  }
  if (isPrivateOrBlockedHost(parsed.hostname)) {
    throw new Error('Blocked local or private network address.');
  }
  if (requireAllowlist && !ALLOWED_EXTERNAL_HOSTS.has(parsed.hostname.toLowerCase())) {
    throw new Error('Host is not in the external API allowlist.');
  }
  return parsed;
}

function getAllLibraryRootEntries(config: Record<string, unknown>): Array<{ library: string; path: string }> {
  const keys: Array<[string, string, string]> = [
    ['movies', 'moviesDirs', 'moviesDir'],
    ['tv', 'tvDirs', 'tvDir'],
    ['youtube', 'youtubeDirs', 'youtubeDir'],
    ['gallery', 'galleryDirs', 'galleryDir'],
    ['music', 'musicDirs', 'musicDir'],
    ['comics', 'comicsDirs', 'comicsDir'],
    ['books', 'booksDirs', 'booksDir'],
    ['audiobooks', 'audiobooksDirs', 'audiobooksDir'],
  ];
  const list: Array<{ library: string; path: string }> = [];
  for (const [library, arrKey, singleKey] of keys) {
    const rawArr = Array.isArray(config?.[arrKey]) ? (config[arrKey] as unknown[]) : [];
    const single = typeof config?.[singleKey] === 'string' ? (config[singleKey] as string) : '';
    const merged = Array.from(new Set([...rawArr, ...(single ? [single] : [])]))
      .map((s) => String(s || '').trim())
      .filter(Boolean);
    for (const p of merged) {
      list.push({ library, path: path.resolve(p) });
    }
  }
  return list;
}

function isRealPathInsideRoots(candidatePath: string, roots: string[]): boolean {
  try {
    const resolved = path.resolve(candidatePath);
    const targetParent = fs.existsSync(resolved)
      ? fs.realpathSync(resolved)
      : path.join(fs.realpathSync(path.dirname(resolved)), path.basename(resolved));
    for (const root of roots) {
      if (!fs.existsSync(root)) continue;
      const realRoot = fs.realpathSync(root);
      if (targetParent === realRoot || targetParent.startsWith(realRoot + path.sep)) {
        return true;
      }
    }
  } catch {
    return false;
  }
  return false;
}

function sanitizeSegment(raw: string): string {
  return (
    path
      .basename(raw)
      .replace(/[<>:"/\\|?*\x00-\x1F]+/g, ' ')
      .replace(/\.\.+/g, '.')
      .replace(/^\.+/, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 120) || `item_${Date.now()}`
  );
}

function escapeXml(value: string): string {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function extractXmlTag(xml: string, tag: string): string {
  const re = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i');
  const m = xml.match(re);
  if (!m) return '';
  return m[1]
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .trim();
}

function runProcessCapture(
  binary: string,
  args: string[],
  timeoutMs = 45000
): Promise<{ stdout: string; stderr: string; code: number | null }> {
  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let settled = false;
    const child = spawn(binary, args, { shell: false, stdio: ['ignore', 'pipe', 'pipe'] });
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        try {
          child.kill('SIGKILL');
        } catch {
          // ignore
        }
        resolve({ stdout, stderr: `${stderr}\nTimed out`, code: -1 });
      }
    }, timeoutMs);
    child.stdout?.on('data', (chunk) => {
      if (stdout.length < 512 * 1024) stdout += chunk.toString();
    });
    child.stderr?.on('data', (chunk) => {
      if (stderr.length < 256 * 1024) stderr += chunk.toString();
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      if (!settled) {
        settled = true;
        resolve({ stdout, stderr: err.message, code: -1 });
      }
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (!settled) {
        settled = true;
        resolve({ stdout, stderr, code });
      }
    });
  });
}

function verifyScryptPin(pin: string, salt: string, expectedHex: string): boolean {
  try {
    const derived = crypto.scryptSync(pin, salt, 64);
    const expected = Buffer.from(expectedHex, 'hex');
    return derived.length === expected.length && crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

function parseSrtTimeToSec(ts: string): number {
  const m = ts.trim().replace(',', '.').match(/(?:(\d+):)?(\d{1,2}):(\d{1,2})(?:\.(\d{1,3}))?/);
  if (!m) return 0;
  const h = Number(m[1] || 0);
  const min = Number(m[2] || 0);
  const sec = Number(m[3] || 0);
  const ms = Number((m[4] || '0').padEnd(3, '0'));
  return h * 3600 + min * 60 + sec + ms / 1000;
}

function formatSubtitleTimestamp(secInput: number, comma = false): string {
  const safe = Math.max(0, secInput);
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = Math.floor(safe % 60);
  const ms = Math.round((safe - Math.floor(safe)) * 1000);
  const sep = comma ? ',' : '.';
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}${sep}${String(ms).padStart(3, '0')}`;
}

function parseSubtitleBlocks(raw: string): Array<{ start: number; end: number; text: string }> {
  const clean = raw.replace(/\r/g, '').replace(/^WEBVTT[^\n]*\n*/i, '').trim();
  const blocks = clean.split(/\n\n+/);
  const cues: Array<{ start: number; end: number; text: string }> = [];
  for (const b of blocks) {
    const lines = b.split('\n').map((l) => l.trim()).filter(Boolean);
    if (lines.length < 2) continue;
    const timingLineIdx = lines.findIndex((l) => l.includes('-->'));
    if (timingLineIdx < 0) continue;
    const [rawStart, rawEnd] = lines[timingLineIdx].split('-->').map((p) => p.trim().split(' ')[0]);
    const text = lines.slice(timingLineIdx + 1).join('\n').trim();
    if (!text) continue;
    cues.push({
      start: parseSrtTimeToSec(rawStart),
      end: parseSrtTimeToSec(rawEnd),
      text,
    });
  }
  return cues;
}

function getDirSizeStats(dirPath: string): { bytes: number; fileCount: number } {
  let bytes = 0;
  let fileCount = 0;
  try {
    if (!fs.existsSync(dirPath)) return { bytes: 0, fileCount: 0 };
    for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
      const full = path.join(dirPath, entry.name);
      if (entry.isFile()) {
        try {
          bytes += fs.statSync(full).size;
          fileCount++;
        } catch {
          // ignore
        }
      } else if (entry.isDirectory()) {
        const sub = getDirSizeStats(full);
        bytes += sub.bytes;
        fileCount += sub.fileCount;
      }
    }
  } catch {
    // ignore
  }
  return { bytes, fileCount };
}

function probeIcyStreamMetadata(targetUrl: URL): Promise<{
  streamTitle: string;
  artist?: string;
  track?: string;
  icyName?: string;
  bitrateKbps?: number;
  contentType?: string;
}> {
  return new Promise((resolve, reject) => {
    const lib = targetUrl.protocol === 'https:' ? https : http;
    let settled = false;
    const req = lib.request(
      targetUrl,
      {
        method: 'GET',
        headers: {
          'Icy-MetaData': '1',
          'User-Agent': 'OmniGrid-Radio/2.0',
        },
        timeout: 6500,
      },
      (resp) => {
        const metaint = Number(resp.headers['icy-metaint'] || 0);
        const icyName = typeof resp.headers['icy-name'] === 'string' ? resp.headers['icy-name'] : undefined;
        const bitrateKbps = Number(resp.headers['icy-br'] || 0) || undefined;
        const contentType =
          typeof resp.headers['content-type'] === 'string' ? resp.headers['content-type'] : undefined;

        const finishWith = (streamTitle: string) => {
          if (settled) return;
          settled = true;
          try {
            resp.destroy();
            req.destroy();
          } catch {
            // ignore
          }
          let artist: string | undefined;
          let track: string | undefined;
          const dashIdx = streamTitle.indexOf(' - ');
          if (dashIdx > 0) {
            artist = streamTitle.slice(0, dashIdx).trim();
            track = streamTitle.slice(dashIdx + 3).trim();
          }
          resolve({ streamTitle, artist, track, icyName, bitrateKbps, contentType });
        };

        if (!metaint || metaint <= 0 || metaint > 256 * 1024) {
          finishWith(icyName || 'Live Audio Stream');
          return;
        }

        let chunks: Buffer[] = [];
        let totalLen = 0;
        resp.on('data', (chunk: Buffer) => {
          chunks.push(chunk);
          totalLen += chunk.length;
          if (totalLen >= metaint + 1) {
            const full = Buffer.concat(chunks);
            const metaLenByte = full[metaint] || 0;
            const metaLen = metaLenByte * 16;
            if (metaLen === 0) {
              finishWith(icyName || 'Live Audio Stream');
              return;
            }
            if (full.length >= metaint + 1 + metaLen) {
              const metaStr = full.subarray(metaint + 1, metaint + 1 + metaLen).toString('utf8');
              const m = metaStr.match(/StreamTitle='([^']*)'/i);
              finishWith((m?.[1] || icyName || 'Live Audio Stream').trim());
            }
          } else if (totalLen > metaint + 8192) {
            finishWith(icyName || 'Live Audio Stream');
          }
        });
        resp.on('end', () => finishWith(icyName || 'Live Audio Stream'));
        resp.on('error', () => finishWith(icyName || 'Live Audio Stream'));
      }
    );
    req.on('timeout', () => {
      if (!settled) {
        settled = true;
        req.destroy();
        reject(new Error('Stream metadata probe timed out'));
      }
    });
    req.on('error', (err) => {
      if (!settled) {
        settled = true;
        reject(err);
      }
    });
    req.end();
  });
}

function parseCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

export function registerOmniGridMegaRoutes(ctx: FeatureRoutesContext) {
  const {
    app,
    DATA_DIR,
    writeJsonAtomic,
    loadServerConfig,
    resolveBinaryPath,
    scanAllServerLibraries,
    ensureServerIndexPopulated,
    serverFileIndex,
  } = ctx;

  const MEGA_STATE_FILE = path.join(DATA_DIR, 'omnigrid-mega.json');
  const EXTRA_STATE_FILE = path.join(DATA_DIR, 'omnigrid-extra.json');
  const PRO_STATE_FILE = path.join(DATA_DIR, 'omnigrid-pro.json');
  const PREVIEWS_DIR = path.join(DATA_DIR, 'cache', 'previews');
  const CLIPS_DIR = path.join(DATA_DIR, 'cache', 'clips');
  const RADIO_REC_DIR = path.join(DATA_DIR, 'radio-recordings');

  [PREVIEWS_DIR, CLIPS_DIR, RADIO_REC_DIR].forEach((dir) => {
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  });

  const loadMegaState = (): MegaStateFile => {
    try {
      if (fs.existsSync(MEGA_STATE_FILE)) {
        const parsed = JSON.parse(fs.readFileSync(MEGA_STATE_FILE, 'utf8')) as Partial<MegaStateFile>;
        return {
          parentalPolicies: parsed.parentalPolicies || {},
          scrobbleConfig: { ...DEFAULT_MEGA_STATE.scrobbleConfig, ...(parsed.scrobbleConfig || {}) },
          channelOverrides: parsed.channelOverrides || {},
          householdRequests: Array.isArray(parsed.householdRequests) ? parsed.householdRequests : [],
          retentionRules: Array.isArray(parsed.retentionRules) ? parsed.retentionRules : [],
          artistCache: parsed.artistCache || {},
          actorCache: parsed.actorCache || {},
          radioHistory: Array.isArray(parsed.radioHistory) ? parsed.radioHistory : [],
          radioSchedules: Array.isArray(parsed.radioSchedules) ? parsed.radioSchedules : [],
          radioPresets: Array.isArray(parsed.radioPresets) ? parsed.radioPresets : [],
          updateChannel: parsed.updateChannel === 'nightly' ? 'nightly' : 'release',
          updateRepo:
            typeof parsed.updateRepo === 'string' &&
            parsed.updateRepo !== 'ai-mayhemyt/mediagrabber' &&
            /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(parsed.updateRepo)
              ? parsed.updateRepo
              : DEFAULT_MEGA_STATE.updateRepo,
        };
      }
    } catch {
      // ignore
    }
    return { ...DEFAULT_MEGA_STATE };
  };

  let megaState = loadMegaState();
  const persistMegaState = () => writeJsonAtomic(MEGA_STATE_FILE, megaState);

  // ==========================================================================
  // 1. PHONE-TO-TV REMOTE CONTROL (SSE Device Registry & Live Command Push)
  // ==========================================================================
  interface LiveDeviceRecord {
    deviceId: string;
    name: string;
    platform: string;
    nowPlayingTitle?: string;
    nowPlayingKind?: string;
    paused?: boolean;
    positionSec?: number;
    durationSec?: number;
    volume?: number;
    lastSeenAt: number;
    clients: Set<Response>;
  }
  const remoteDevices = new Map<string, LiveDeviceRecord>();

  const pruneStaleDevices = () => {
    const cutoff = Date.now() - 90 * 1000;
    for (const [id, d] of remoteDevices.entries()) {
      if (d.lastSeenAt < cutoff && d.clients.size === 0) {
        remoteDevices.delete(id);
      }
    }
  };

  app.get('/api/server/remote/devices', (_req: Request, res: Response) => {
    pruneStaleDevices();
    const devices = Array.from(remoteDevices.values()).map((d) => ({
      deviceId: d.deviceId,
      name: d.name,
      platform: d.platform,
      nowPlayingTitle: d.nowPlayingTitle,
      nowPlayingKind: d.nowPlayingKind,
      paused: d.paused,
      positionSec: d.positionSec,
      durationSec: d.durationSec,
      volume: d.volume,
      lastSeenAt: d.lastSeenAt,
    }));
    res.json({ devices });
  });

  app.post('/api/server/remote/heartbeat', (req: Request, res: Response) => {
    const body = (req.body || {}) as {
      deviceId?: string;
      name?: string;
      platform?: string;
      nowPlayingTitle?: string;
      nowPlayingKind?: string;
      paused?: boolean;
      positionSec?: number;
      durationSec?: number;
      volume?: number;
    };
    const deviceId = sanitizeSegment(String(body.deviceId || ''));
    if (!deviceId) {
      res.status(400).json({ error: 'deviceId required' });
      return;
    }
    const existing = remoteDevices.get(deviceId);
    const updated: LiveDeviceRecord = existing || {
      deviceId,
      name: String(body.name || 'OmniGrid Screen').slice(0, 60),
      platform: String(body.platform || 'Web Browser').slice(0, 40),
      lastSeenAt: Date.now(),
      clients: new Set(),
    };
    if (body.name) updated.name = String(body.name).slice(0, 60);
    if (body.platform) updated.platform = String(body.platform).slice(0, 40);
    updated.nowPlayingTitle = body.nowPlayingTitle;
    updated.nowPlayingKind = body.nowPlayingKind;
    updated.paused = body.paused;
    updated.positionSec = body.positionSec;
    updated.durationSec = body.durationSec;
    updated.volume = body.volume;
    updated.lastSeenAt = Date.now();
    remoteDevices.set(deviceId, updated);
    res.json({ ok: true });
  });

  app.get('/api/server/remote/events', (req: Request, res: Response) => {
    const deviceId = sanitizeSegment(String(req.query.deviceId || ''));
    if (!deviceId) {
      res.status(400).end();
      return;
    }
    const existing = remoteDevices.get(deviceId) || {
      deviceId,
      name: String(req.query.name || 'OmniGrid Screen').slice(0, 60),
      platform: String(req.query.platform || 'Web').slice(0, 40),
      lastSeenAt: Date.now(),
      clients: new Set<Response>(),
    };
    remoteDevices.set(deviceId, existing);

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    existing.clients.add(res);
    res.write(`event: connected\ndata: ${JSON.stringify({ deviceId })}\n\n`);

    const ping = setInterval(() => {
      try {
        existing.lastSeenAt = Date.now();
        res.write(': ping\n\n');
      } catch {
        clearInterval(ping);
      }
    }, 20000);

    req.on('close', () => {
      clearInterval(ping);
      existing.clients.delete(res);
    });
  });

  app.post('/api/server/remote/command', (req: Request, res: Response) => {
    const body = (req.body || {}) as {
      targetDeviceId?: string;
      action?: string;
      value?: number;
      mediaId?: string;
      senderName?: string;
    };
    const targetDeviceId = sanitizeSegment(String(body.targetDeviceId || ''));
    const target = remoteDevices.get(targetDeviceId);
    if (!target) {
      res.status(404).json({ error: 'Target screen is not active.' });
      return;
    }
    const cmd = {
      id: `rc_${crypto.randomBytes(4).toString('hex')}`,
      targetDeviceId,
      action: String(body.action || 'toggle'),
      value: typeof body.value === 'number' ? body.value : undefined,
      mediaId: body.mediaId ? String(body.mediaId) : undefined,
      senderName: String(body.senderName || 'Remote').slice(0, 32),
      timestamp: Date.now(),
    };
    const payload = `event: command\ndata: ${JSON.stringify(cmd)}\n\n`;
    for (const c of target.clients) {
      try {
        c.write(payload);
      } catch {
        target.clients.delete(c);
      }
    }
    res.json({ ok: true, deliveredTo: target.clients.size, command: cmd });
  });

  // ==========================================================================
  // 2. VIDEO CLIP, GIF & FRAME EXPORTER (A-B Loop / Custom Timestamp)
  // ==========================================================================
  app.post('/api/server/clips/export', async (req: Request, res: Response) => {
    await ensureServerIndexPopulated();
    const body = (req.body || {}) as {
      mediaId?: string;
      startSec?: number;
      endSec?: number;
      format?: 'mp4' | 'gif' | 'png';
      saveToGallery?: boolean;
    };
    const entry = serverFileIndex.get(String(body.mediaId || '').trim());
    if (!entry || !fs.existsSync(entry.filePath)) {
      res.status(404).json({ error: 'Media item not found on disk.' });
      return;
    }
    const config = loadServerConfig() as unknown as Record<string, unknown>;
    const roots = getAllLibraryRootEntries(config).map((r) => r.path);
    if (!isRealPathInsideRoots(entry.filePath, roots)) {
      res.status(403).json({ error: 'Access denied outside configured library roots.' });
      return;
    }

    const format = body.format === 'gif' || body.format === 'png' ? body.format : 'mp4';
    const startSec = Math.max(0, Number(body.startSec || 0));
    const endSec = Math.max(startSec + 0.5, Number(body.endSec || startSec + 10));
    const duration = Math.min(90, endSec - startSec);
    const ffmpegBin =
      (await resolveBinaryPath(String((config as any)?.transcoding?.ffmpegPath || ''), 'ffmpeg')).path || 'ffmpeg';

    const safeBase = sanitizeSegment(entry.title || path.basename(entry.filePath, path.extname(entry.filePath)));
    const fileName = `${safeBase}_clip_${Math.floor(startSec)}s_${Date.now()}.${format}`;

    let outputDir = CLIPS_DIR;
    let savedToGallery = false;
    if (body.saveToGallery) {
      const galleryEntry = getAllLibraryRootEntries(config).find((r) => r.library === 'gallery');
      if (galleryEntry && fs.existsSync(galleryEntry.path)) {
        outputDir = galleryEntry.path;
        savedToGallery = true;
      }
    }
    const outPath = path.join(outputDir, fileName);

    let args: string[] = [];
    if (format === 'png') {
      args = ['-y', '-ss', String(startSec), '-i', entry.filePath, '-frames:v', '1', '-q:v', '2', outPath];
    } else if (format === 'gif') {
      args = [
        '-y',
        '-ss',
        String(startSec),
        '-t',
        String(Math.min(20, duration)),
        '-i',
        entry.filePath,
        '-vf',
        'fps=12,scale=480:-1:flags=lanczos',
        outPath,
      ];
    } else {
      args = [
        '-y',
        '-ss',
        String(startSec),
        '-t',
        String(duration),
        '-i',
        entry.filePath,
        '-c:v',
        'libx264',
        '-preset',
        'veryfast',
        '-c:a',
        'aac',
        '-movflags',
        '+faststart',
        outPath,
      ];
    }

    const result = await runProcessCapture(ffmpegBin, args, 90000);
    if (result.code !== 0 || !fs.existsSync(outPath)) {
      res.status(500).json({ error: result.stderr.slice(-240) || 'Clip export failed' });
      return;
    }

    let catalog = undefined;
    if (savedToGallery) {
      catalog = await scanAllServerLibraries(config);
    }

    res.json({
      ok: true,
      fileName,
      savedToGallery,
      downloadUrl: `/api/server/clips/file/${encodeURIComponent(fileName)}`,
      catalog,
    });
  });

  app.get('/api/server/clips/file/:name', (req: Request, res: Response) => {
    const safeName = path.basename(String(req.params.name || ''));
    const candidate = path.join(CLIPS_DIR, safeName);
    if (!isRealPathInsideRoots(candidate, [CLIPS_DIR]) || !fs.existsSync(candidate)) {
      res.status(404).end();
      return;
    }
    res.download(candidate, safeName);
  });

  // ==========================================================================
  // 3. PER-PROFILE PARENTAL CONTROLS (PIN-Verified Policy Updates)
  // ==========================================================================
  app.get('/api/server/profiles/:id/restrictions', (req: Request, res: Response) => {
    const profileId = sanitizeSegment(String(req.params.id || 'default'));
    const policy = megaState.parentalPolicies[profileId] || {
      profileId,
      maxAgeRating: 'ALL',
      blockedGenres: [],
      blockedLibraries: [],
      updatedAt: Date.now(),
    };
    res.json({ policy });
  });

  app.put('/api/server/profiles/:id/restrictions', (req: Request, res: Response) => {
    const profileId = sanitizeSegment(String(req.params.id || 'default'));
    const body = (req.body || {}) as {
      pin?: string;
      maxAgeRating?: 'ALL' | 'G' | 'PG' | 'PG-13' | 'R';
      blockedGenres?: string[];
      blockedLibraries?: string[];
    };

    try {
      if (fs.existsSync(EXTRA_STATE_FILE)) {
        const extra = JSON.parse(fs.readFileSync(EXTRA_STATE_FILE, 'utf8')) as {
          profiles?: Array<{ id: string; pinSalt?: string; pinHash?: string }>;
        };
        const prof = (extra.profiles || []).find((p) => p.id === profileId);
        if (prof?.pinHash && prof?.pinSalt) {
          if (!verifyScryptPin(String(body.pin || ''), prof.pinSalt, prof.pinHash)) {
            res.status(403).json({ error: 'Valid profile PIN required to modify parental controls.' });
            return;
          }
        }
      }
    } catch {
      res.status(500).json({ error: 'Unable to verify profile authorization.' });
      return;
    }

    const allowedCaps = new Set(['ALL', 'G', 'PG', 'PG-13', 'R']);
    const cap = allowedCaps.has(String(body.maxAgeRating)) ? body.maxAgeRating! : 'ALL';
    const policy = {
      profileId,
      maxAgeRating: cap,
      blockedGenres: Array.isArray(body.blockedGenres)
        ? body.blockedGenres.map((g) => String(g).trim().slice(0, 40)).filter(Boolean)
        : [],
      blockedLibraries: Array.isArray(body.blockedLibraries)
        ? body.blockedLibraries.map((l) => String(l).trim().slice(0, 40)).filter(Boolean)
        : [],
      updatedAt: Date.now(),
    };
    megaState.parentalPolicies[profileId] = policy;
    persistMegaState();
    res.json({ ok: true, policy });
  });

  // ==========================================================================
  // 4. TV MISSING EPISODE & SEASON GAP DETECTOR
  // ==========================================================================
  app.get('/api/server/tools/missing-episodes', async (_req: Request, res: Response) => {
    await ensureServerIndexPopulated();
    const seasons = new Map<string, { showTitle: string; season: number; eps: Set<number> }>();

    for (const entry of serverFileIndex.values()) {
      const lib = entry.libraryKey || entry.sourceLibrary || '';
      const base = path.basename(entry.filePath);
      const isTvLike = lib === 'tv' || lib === 'anime' || /[sS]\d{1,2}[.\s_-]*[eE]\d{1,3}/.test(base);
      if (!isTvLike) continue;
      let season: number | undefined;
      let episode: number | undefined;
      let showTitle = entry.title;

      const m = base.match(/^(.*?)[.\s_-]+[sS](\d{1,2})[.\s_-]*[eE](\d{1,3})/);
      if (m) {
        showTitle = m[1].replace(/[._]+/g, ' ').trim() || entry.title;
        season = Number(m[2]);
        episode = Number(m[3]);
      }
      if (season === undefined || episode === undefined || episode <= 0) continue;
      const key = `${showTitle.toLowerCase()}::${season}`;
      const cur = seasons.get(key) || { showTitle, season, eps: new Set<number>() };
      cur.eps.add(episode);
      seasons.set(key, cur);
    }

    const gaps = [];
    for (const s of seasons.values()) {
      const existing = Array.from(s.eps).sort((a, b) => a - b);
      if (existing.length < 2) continue;
      const maxEp = existing[existing.length - 1];
      const missing: number[] = [];
      for (let e = 1; e <= maxEp; e++) {
        if (!s.eps.has(e)) missing.push(e);
      }
      if (missing.length > 0) {
        gaps.push({
          showTitle: s.showTitle,
          season: s.season,
          existingEpisodes: existing,
          missingEpisodes: missing,
          missingCodes: missing.map(
            (ep) => `S${String(s.season).padStart(2, '0')}E${String(ep).padStart(2, '0')}`
          ),
        });
      }
    }

    res.json({ gaps });
  });

  // ==========================================================================
  // 5. STORAGE ANALYTICS, CODEC BREAKDOWN & CACHE CLEANER
  // ==========================================================================
  app.get('/api/server/tools/storage-analytics', async (_req: Request, res: Response) => {
    await ensureServerIndexPopulated();
    const byLibMap = new Map<string, { library: string; fileCount: number; bytes: number }>();
    const codecMap = new Map<string, { codec: string; count: number; bytes: number }>();
    const files: Array<{ id: string; title: string; library: string; bytes: number; ext: string }> = [];
    let totalMediaBytes = 0;

    for (const entry of serverFileIndex.values()) {
      const lib = entry.libraryKey || entry.sourceLibrary || 'other';
      let bytes = Number(entry.sizeBytes || 0);
      if (!bytes) {
        try {
          if (fs.existsSync(entry.filePath)) bytes = fs.statSync(entry.filePath).size;
        } catch {
          bytes = 0;
        }
      }
      totalMediaBytes += bytes;

      const curLib = byLibMap.get(lib) || { library: lib, fileCount: 0, bytes: 0 };
      curLib.fileCount++;
      curLib.bytes += bytes;
      byLibMap.set(lib, curLib);

      const ext = path.extname(entry.filePath).toLowerCase().replace('.', '') || 'unknown';
      const codecLabel = ext.toUpperCase();
      const curCodec = codecMap.get(codecLabel) || { codec: codecLabel, count: 0, bytes: 0 };
      curCodec.count++;
      curCodec.bytes += bytes;
      codecMap.set(codecLabel, curCodec);

      files.push({
        id: entry.id,
        title: entry.title,
        library: lib,
        bytes,
        ext: ext || 'file',
      });
    }

    const previewStats = getDirSizeStats(PREVIEWS_DIR);
    const clipStats = getDirSizeStats(CLIPS_DIR);
    const spriteStats = getDirSizeStats(path.join(DATA_DIR, 'thumbs'));

    res.json({
      report: {
        totalMediaBytes,
        cacheBytes: previewStats.bytes + clipStats.bytes + spriteStats.bytes,
        previewCacheBytes: previewStats.bytes,
        spriteCacheBytes: spriteStats.bytes,
        byLibrary: Array.from(byLibMap.values()).sort((a, b) => b.bytes - a.bytes),
        codecBreakdown: Array.from(codecMap.values()).sort((a, b) => b.bytes - a.bytes),
        largestFiles: files.sort((a, b) => b.bytes - a.bytes).slice(0, 15),
      },
    });
  });

  app.post('/api/server/tools/cache-clean', (_req: Request, res: Response) => {
    let reclaimedBytes = 0;
    const dirs = [PREVIEWS_DIR, CLIPS_DIR, path.join(DATA_DIR, 'thumbs')];
    for (const dir of dirs) {
      if (!fs.existsSync(dir)) continue;
      for (const name of fs.readdirSync(dir)) {
        const full = path.join(dir, name);
        if (!isRealPathInsideRoots(full, [DATA_DIR])) continue;
        try {
          const st = fs.statSync(full);
          if (st.isFile()) {
            reclaimedBytes += st.size;
            fs.unlinkSync(full);
          }
        } catch {
          // ignore
        }
      }
    }
    res.json({ ok: true, reclaimedBytes });
  });

  // ==========================================================================
  // 6. LETTERBOXD / TRAKT HISTORY IMPORT & SCROBBLING
  // ==========================================================================
  app.get('/api/server/scrobble/config', (_req: Request, res: Response) => {
    res.json({ config: megaState.scrobbleConfig });
  });

  app.put('/api/server/scrobble/config', (req: Request, res: Response) => {
    const body = (req.body || {}) as Partial<MegaStateFile['scrobbleConfig']>;
    megaState.scrobbleConfig = {
      ...megaState.scrobbleConfig,
      enabled: Boolean(body.enabled),
      traktUsername: String(body.traktUsername || '').trim().slice(0, 60),
      autoMarkCompleteAtPercent: Math.max(
        50,
        Math.min(100, Number(body.autoMarkCompleteAtPercent || 90))
      ),
    };
    persistMegaState();
    res.json({ config: megaState.scrobbleConfig });
  });

  app.post('/api/server/history/import', async (req: Request, res: Response) => {
    await ensureServerIndexPopulated();
    const body = (req.body || {}) as { content?: string; profileId?: string };
    const raw = String(body.content || '').trim();
    const profileId = sanitizeSegment(String(body.profileId || 'default'));
    if (!raw) {
      res.status(400).json({ error: 'Paste or upload CSV/JSON watch history.' });
      return;
    }

    const parsedTitles: Array<{ title: string; year?: string }> = [];
    if (raw.startsWith('[') || raw.startsWith('{')) {
      try {
        const json = JSON.parse(raw) as unknown;
        const arr = Array.isArray(json) ? json : [json];
        for (const row of arr) {
          if (!row || typeof row !== 'object') continue;
          const r = row as Record<string, unknown>;
          const m = (r.movie || r.show || r) as Record<string, unknown>;
          const t = String(m.title || r.title || r.Name || '').trim();
          const y = m.year ? String(m.year) : undefined;
          if (t) parsedTitles.push({ title: t, year: y });
        }
      } catch {
        res.status(400).json({ error: 'Invalid JSON watch history format.' });
        return;
      }
    } else {
      const lines = raw.split(/\r?\n/).filter((l) => l.trim());
      if (lines.length >= 2) {
        const header = parseCsvLine(lines[0]).map((h) => h.toLowerCase());
        const nameIdx = header.findIndex((h) => h === 'name' || h === 'title');
        const yearIdx = header.findIndex((h) => h === 'year');
        const titleCol = nameIdx >= 0 ? nameIdx : 1;
        for (let i = 1; i < lines.length; i++) {
          const cols = parseCsvLine(lines[i]);
          const t = (cols[titleCol] || '').trim();
          if (t) parsedTitles.push({ title: t, year: yearIdx >= 0 ? cols[yearIdx] : undefined });
        }
      }
    }

    const byTitle = new Map<string, ServerIndexedEntry>();
    for (const e of serverFileIndex.values()) {
      byTitle.set(e.title.toLowerCase().trim(), e);
    }

    const matchedTitles: string[] = [];
    let extraState: Record<string, unknown> = {};
    try {
      if (fs.existsSync(EXTRA_STATE_FILE)) {
        extraState = JSON.parse(fs.readFileSync(EXTRA_STATE_FILE, 'utf8'));
      }
    } catch {
      extraState = {};
    }
    const profileStates = (extraState.profileStates || {}) as Record<
      string,
      { progressMap?: Record<string, unknown> }
    >;
    if (!profileStates[profileId]) profileStates[profileId] = { progressMap: {} };
    if (!profileStates[profileId].progressMap) profileStates[profileId].progressMap = {};

    let proState: { watchlist?: Array<Record<string, unknown>> } = {};
    try {
      if (fs.existsSync(PRO_STATE_FILE)) {
        proState = JSON.parse(fs.readFileSync(PRO_STATE_FILE, 'utf8'));
      }
    } catch {
      proState = {};
    }
    if (!Array.isArray(proState.watchlist)) proState.watchlist = [];

    let watchlistAddedCount = 0;
    const seenWatch = new Set(
      proState.watchlist.map((w) => String(w.title || '').toLowerCase())
    );

    for (const item of parsedTitles.slice(0, 1000)) {
      const hit = byTitle.get(item.title.toLowerCase());
      if (hit) {
        matchedTitles.push(hit.title);
        profileStates[profileId].progressMap![hit.id] = {
          mediaId: hit.id,
          positionSec: 0,
          durationSec: 0,
          completed: true,
          updatedAt: Date.now(),
        };
      } else if (!seenWatch.has(item.title.toLowerCase()) && watchlistAddedCount < 100) {
        seenWatch.add(item.title.toLowerCase());
        proState.watchlist.unshift({
          id: `wl_${crypto.randomBytes(4).toString('hex')}`,
          title: item.title.slice(0, 120),
          mediaType: 'movie',
          year: item.year,
          addedAt: Date.now(),
          status: 'planned',
        });
        watchlistAddedCount++;
      }
    }

    extraState.profileStates = profileStates;
    writeJsonAtomic(EXTRA_STATE_FILE, extraState);
    writeJsonAtomic(PRO_STATE_FILE, proState);

    res.json({
      result: {
        matchedCount: matchedTitles.length,
        totalParsed: parsedTitles.length,
        watchlistAddedCount,
        matchedTitles: matchedTitles.slice(0, 30),
      },
    });
  });

  // ==========================================================================
  // 7. DVR, GRABBER, RADIO & PODCAST CALENDAR
  // ==========================================================================
  app.get('/api/server/calendar', (_req: Request, res: Response) => {
    const events: Array<{
      id: string;
      type: 'dvr' | 'grabber' | 'podcast';
      title: string;
      subtitle?: string;
      scheduledAt: number;
      status?: string;
    }> = [];

    try {
      if (fs.existsSync(EXTRA_STATE_FILE)) {
        const extra = JSON.parse(fs.readFileSync(EXTRA_STATE_FILE, 'utf8')) as {
          dvrRecordings?: Array<{ id: string; title: string; channelName: string; startMs: number; status: string }>;
          podcasts?: Array<{ title: string; episodes?: Array<{ id: string; title: string; pubDate: string }> }>;
        };
        for (const d of extra.dvrRecordings || []) {
          events.push({
            id: `dvr_${d.id}`,
            type: 'dvr',
            title: d.title,
            subtitle: `DVR · ${d.channelName}`,
            scheduledAt: d.startMs,
            status: d.status,
          });
        }
        for (const p of extra.podcasts || []) {
          for (const ep of (p.episodes || []).slice(0, 3)) {
            const ms = Date.parse(ep.pubDate || '') || Date.now();
            events.push({
              id: `pod_${ep.id}`,
              type: 'podcast',
              title: ep.title,
              subtitle: `Podcast · ${p.title}`,
              scheduledAt: ms,
            });
          }
        }
      }
    } catch {
      // ignore
    }

    try {
      if (fs.existsSync(PRO_STATE_FILE)) {
        const pro = JSON.parse(fs.readFileSync(PRO_STATE_FILE, 'utf8')) as {
          grabberSchedules?: Array<{
            id: string;
            label: string;
            intervalHours: number;
            lastRunAt: number | null;
            enabled: boolean;
          }>;
        };
        for (const g of pro.grabberSchedules || []) {
          if (!g.enabled) continue;
          const nextRun = (g.lastRunAt || Date.now()) + (g.intervalHours || 24) * 3600 * 1000;
          events.push({
            id: `grab_${g.id}`,
            type: 'grabber',
            title: `Auto-Sync: ${g.label}`,
            subtitle: `Every ${g.intervalHours}h`,
            scheduledAt: nextRun,
            status: 'scheduled',
          });
        }
      }
    } catch {
      // ignore
    }

    for (const rs of megaState.radioSchedules) {
      if (!rs.enabled) continue;
      const d = new Date();
      d.setHours(rs.hour, rs.minute, 0, 0);
      if (d.getTime() < Date.now()) d.setDate(d.getDate() + 1);
      events.push({
        id: `rad_${rs.id}`,
        type: 'dvr',
        title: `Radio Record: ${rs.showTitle}`,
        subtitle: rs.stationName,
        scheduledAt: d.getTime(),
        status: 'scheduled',
      });
    }

    events.sort((a, b) => a.scheduledAt - b.scheduledAt);
    res.json({ events: events.slice(0, 80) });
  });

  // ==========================================================================
  // 8. KODI / JELLYFIN .NFO EXPORT & IMPORT
  // ==========================================================================
  app.post('/api/server/metadata/export-nfo', async (req: Request, res: Response) => {
    await ensureServerIndexPopulated();
    const body = (req.body || {}) as { mediaId?: string; metadata?: Record<string, unknown> };
    const entry = serverFileIndex.get(String(body.mediaId || '').trim());
    if (!entry || !fs.existsSync(entry.filePath)) {
      res.status(404).json({ error: 'Media file not found.' });
      return;
    }
    const config = loadServerConfig() as unknown as Record<string, unknown>;
    const roots = getAllLibraryRootEntries(config).map((r) => r.path);
    if (!isRealPathInsideRoots(entry.filePath, roots)) {
      res.status(403).json({ error: 'Path outside library directories.' });
      return;
    }

    const meta = body.metadata || {};
    const title = String(meta.title || entry.title || 'Untitled');
    const year = String(meta.year ?? entry.year ?? '');
    const plot = String(meta.overview || entry.overview || '');
    const genres = Array.isArray(meta.genres) ? meta.genres.map(String) : entry.genres || [];
    const rootTag = entry.libraryKey === 'tv' || entry.libraryKey === 'anime' ? 'episodedetails' : 'movie';

    const xml = [
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
      `<${rootTag}>`,
      `  <title>${escapeXml(title)}</title>`,
      year ? `  <year>${escapeXml(year)}</year>` : '',
      plot ? `  <plot>${escapeXml(plot)}</plot>` : '',
      entry.artist ? `  <artist>${escapeXml(entry.artist)}</artist>` : '',
      entry.album ? `  <album>${escapeXml(entry.album)}</album>` : '',
      ...genres.map((g: string) => `  <genre>${escapeXml(g)}</genre>`),
      `</${rootTag}>`,
    ]
      .filter(Boolean)
      .join('\n');

    const nfoPath = path.join(
      path.dirname(entry.filePath),
      `${path.basename(entry.filePath, path.extname(entry.filePath))}.nfo`
    );
    if (!isRealPathInsideRoots(nfoPath, roots)) {
      res.status(403).json({ error: 'Blocked sidecar write outside library.' });
      return;
    }
    fs.writeFileSync(nfoPath, xml, 'utf8');
    res.json({ ok: true, nfoPath });
  });

  app.post('/api/server/metadata/import-nfo', async (req: Request, res: Response) => {
    await ensureServerIndexPopulated();
    const body = (req.body || {}) as { mediaId?: string };
    const entry = serverFileIndex.get(String(body.mediaId || '').trim());
    if (!entry) {
      res.status(404).json({ error: 'Media file not found.' });
      return;
    }
    const config = loadServerConfig() as unknown as Record<string, unknown>;
    const roots = getAllLibraryRootEntries(config).map((r) => r.path);
    const nfoPath = path.join(
      path.dirname(entry.filePath),
      `${path.basename(entry.filePath, path.extname(entry.filePath))}.nfo`
    );
    if (!isRealPathInsideRoots(nfoPath, roots) || !fs.existsSync(nfoPath)) {
      res.status(404).json({ error: 'No sidecar .nfo file found next to this media.' });
      return;
    }
    const xml = fs.readFileSync(nfoPath, 'utf8');
    const genres = Array.from(xml.matchAll(/<genre[^>]*>([\s\S]*?)<\/genre>/gi)).map((m) =>
      m[1].trim()
    );
    res.json({
      metadata: {
        title: extractXmlTag(xml, 'title') || undefined,
        year: extractXmlTag(xml, 'year') || undefined,
        overview: extractXmlTag(xml, 'plot') || undefined,
        artist: extractXmlTag(xml, 'artist') || undefined,
        album: extractXmlTag(xml, 'album') || undefined,
        genres: genres.length ? genres : undefined,
      },
    });
  });

  // ==========================================================================
  // 9. SUBTITLE CONVERTER & SIDECAR SAVER
  // ==========================================================================
  app.post('/api/server/subtitles/save-sidecar', async (req: Request, res: Response) => {
    await ensureServerIndexPopulated();
    const body = (req.body || {}) as {
      mediaId?: string;
      rawText?: string;
      format?: 'vtt' | 'srt';
      offsetSec?: number;
      lang?: string;
    };
    const entry = serverFileIndex.get(String(body.mediaId || '').trim());
    if (!entry || !fs.existsSync(entry.filePath)) {
      res.status(404).json({ error: 'Media item not found.' });
      return;
    }
    const config = loadServerConfig() as unknown as Record<string, unknown>;
    const roots = getAllLibraryRootEntries(config).map((r) => r.path);
    if (!isRealPathInsideRoots(entry.filePath, roots)) {
      res.status(403).json({ error: 'Path outside library root.' });
      return;
    }

    const offsetSec = Number(body.offsetSec || 0);
    const format = body.format === 'srt' ? 'srt' : 'vtt';
    const lang = sanitizeSegment(String(body.lang || 'en')).replace(/\s+/g, '').slice(0, 8) || 'en';
    const cues = parseSubtitleBlocks(String(body.rawText || ''));
    if (cues.length === 0) {
      res.status(400).json({ error: 'No valid subtitle cues found.' });
      return;
    }

    let output = format === 'vtt' ? 'WEBVTT\n\n' : '';
    cues.forEach((c, idx) => {
      const start = Math.max(0, c.start + offsetSec);
      const end = Math.max(start + 0.3, c.end + offsetSec);
      if (format === 'srt') {
        output += `${idx + 1}\n${formatSubtitleTimestamp(start, true)} --> ${formatSubtitleTimestamp(end, true)}\n${c.text}\n\n`;
      } else {
        output += `${formatSubtitleTimestamp(start, false)} --> ${formatSubtitleTimestamp(end, false)}\n${c.text}\n\n`;
      }
    });

    const sidecarPath = path.join(
      path.dirname(entry.filePath),
      `${path.basename(entry.filePath, path.extname(entry.filePath))}.${lang}.${format}`
    );
    if (!isRealPathInsideRoots(sidecarPath, roots)) {
      res.status(403).json({ error: 'Sidecar path blocked.' });
      return;
    }
    fs.writeFileSync(sidecarPath, output, 'utf8');
    const catalog = await scanAllServerLibraries(config);
    res.json({ ok: true, sidecarPath, cueCount: cues.length, catalog });
  });

  // ==========================================================================
  // 10. GALLERY EXIF / VIDEO SPECS INSPECTOR
  // ==========================================================================
  app.get('/api/server/gallery/specs', async (req: Request, res: Response) => {
    await ensureServerIndexPopulated();
    const id = String(req.query.id || '').trim();
    const entry = serverFileIndex.get(id);
    if (!entry || !fs.existsSync(entry.filePath)) {
      res.status(404).json({ error: 'Media item not found.' });
      return;
    }
    const stat = fs.statSync(entry.filePath);
    const config = loadServerConfig();
    const ffprobeBin =
      (await resolveBinaryPath(String(config?.transcoding?.ffprobePath || ''), 'ffprobe')).path || 'ffprobe';
    const probe = await runProcessCapture(
      ffprobeBin,
      ['-v', 'quiet', '-print_format', 'json', '-show_format', '-show_streams', entry.filePath],
      10000
    );

    let width: number | undefined;
    let height: number | undefined;
    let fps: number | undefined;
    let videoCodec: string | undefined;
    let audioCodec: string | undefined;
    let bitrateKbps: number | undefined;
    let durationSec: number | undefined;

    if (probe.code === 0 && probe.stdout) {
      try {
        const parsed = JSON.parse(probe.stdout) as {
          streams?: Array<{
            codec_type?: string;
            codec_name?: string;
            width?: number;
            height?: number;
            r_frame_rate?: string;
          }>;
          format?: { duration?: string; bit_rate?: string };
        };
        const vStream = (parsed.streams || []).find((s) => s.codec_type === 'video');
        const aStream = (parsed.streams || []).find((s) => s.codec_type === 'audio');
        if (vStream) {
          width = vStream.width;
          height = vStream.height;
          videoCodec = vStream.codec_name;
          if (vStream.r_frame_rate && vStream.r_frame_rate.includes('/')) {
            const [num, den] = vStream.r_frame_rate.split('/').map(Number);
            if (den > 0) fps = Math.round((num / den) * 100) / 100;
          }
        }
        if (aStream) audioCodec = aStream.codec_name;
        if (parsed.format?.duration) durationSec = Math.round(Number(parsed.format.duration));
        if (parsed.format?.bit_rate) bitrateKbps = Math.round(Number(parsed.format.bit_rate) / 1000);
      } catch {
        // ignore
      }
    }

    let aspectCategory: 'portrait' | 'landscape' | 'square' | 'unknown' = 'unknown';
    if (width && height) {
      if (Math.abs(width - height) <= width * 0.08) aspectCategory = 'square';
      else if (height > width) aspectCategory = 'portrait';
      else aspectCategory = 'landscape';
    }

    res.json({
      specs: {
        id: entry.id,
        width,
        height,
        aspectCategory,
        fps,
        videoCodec,
        audioCodec,
        bitrateKbps,
        durationSec,
        sizeBytes: stat.size,
        modifiedAt: stat.mtime.toISOString(),
      },
    });
  });

  // ==========================================================================
  // 11. EPUB DICTIONARY WORD LOOKUP (Allowlisted API)
  // ==========================================================================
  app.get('/api/server/dictionary', async (req: Request, res: Response) => {
    const word = String(req.query.word || '').trim().toLowerCase();
    if (!/^[a-z-]{1,40}$/.test(word)) {
      res.status(400).json({ error: 'Invalid lookup word.' });
      return;
    }
    try {
      const target = assertSafeHttpUrl(
        `https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(word)}`,
        true
      );
      const r = await fetch(target.toString());
      if (!r.ok) {
        res.status(404).json({ error: 'No dictionary entry found.' });
        return;
      }
      const data = (await r.json()) as Array<{
        word?: string;
        phonetic?: string;
        meanings?: Array<{
          partOfSpeech?: string;
          definitions?: Array<{ definition?: string; example?: string }>;
        }>;
      }>;
      const first = data[0];
      res.json({
        word: first?.word || word,
        phonetic: first?.phonetic || '',
        meanings: (first?.meanings || []).slice(0, 3).map((m) => ({
          partOfSpeech: m.partOfSpeech || '',
          definitions: (m.definitions || []).slice(0, 2),
        })),
      });
    } catch {
      res.status(502).json({ error: 'Dictionary service unavailable.' });
    }
  });

  // ==========================================================================
  // 12. LIVE TV CHANNEL NUMBER, LOGO & BACKUP FAILOVER OVERRIDES
  // ==========================================================================
  app.get('/api/server/livetv/channel-overrides', (_req: Request, res: Response) => {
    res.json({ overrides: Object.values(megaState.channelOverrides) });
  });

  app.put('/api/server/livetv/channel-overrides', (req: Request, res: Response) => {
    const body = (req.body || {}) as {
      channelId?: string;
      customNumber?: string;
      customLogo?: string;
      customGroup?: string;
      customName?: string;
      backupUrl?: string;
    };
    const channelId = String(body.channelId || '').trim();
    if (!channelId) {
      res.status(400).json({ error: 'channelId required' });
      return;
    }
    if (body.customLogo) {
      try {
        const u = new URL(body.customLogo);
        if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error();
      } catch {
        res.status(400).json({ error: 'Invalid customLogo URL.' });
        return;
      }
    }
    if (body.backupUrl) {
      try {
        const u = new URL(body.backupUrl);
        if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error();
      } catch {
        res.status(400).json({ error: 'Invalid backupUrl stream URL.' });
        return;
      }
    }
    megaState.channelOverrides[channelId] = {
      channelId,
      customNumber: body.customNumber?.trim().slice(0, 12) || undefined,
      customLogo: body.customLogo?.trim() || undefined,
      customGroup: body.customGroup?.trim().slice(0, 40) || undefined,
      customName: body.customName?.trim().slice(0, 80) || undefined,
      backupUrl: body.backupUrl?.trim() || undefined,
    };
    persistMegaState();
    res.json({ overrides: Object.values(megaState.channelOverrides) });
  });

  // ==========================================================================
  // 13. HOUSEHOLD MEDIA REQUEST BOARD
  // ==========================================================================
  app.get('/api/server/requests', (_req: Request, res: Response) => {
    res.json({ requests: megaState.householdRequests });
  });

  app.post('/api/server/requests', (req: Request, res: Response) => {
    const body = (req.body || {}) as {
      title?: string;
      mediaType?: 'movie' | 'tv' | 'music' | 'book';
      requestedBy?: string;
      note?: string;
    };
    const title = String(body.title || '').trim().slice(0, 140);
    if (!title) {
      res.status(400).json({ error: 'title required' });
      return;
    }
    megaState.householdRequests.unshift({
      id: `req_${crypto.randomBytes(4).toString('hex')}`,
      title,
      mediaType: body.mediaType || 'movie',
      requestedBy: String(body.requestedBy || 'Household').trim().slice(0, 40) || 'Household',
      note: body.note ? String(body.note).trim().slice(0, 240) : undefined,
      status: 'pending',
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });
    persistMegaState();
    res.json({ requests: megaState.householdRequests });
  });

  app.put('/api/server/requests/:id', (req: Request, res: Response) => {
    const item = megaState.householdRequests.find((r) => r.id === req.params.id);
    if (!item) {
      res.status(404).json({ error: 'Request not found.' });
      return;
    }
    const status = String((req.body as { status?: string })?.status || '');
    if (['pending', 'approved', 'grabbed', 'available', 'denied'].includes(status)) {
      item.status = status as typeof item.status;
      item.updatedAt = Date.now();
      persistMegaState();
    }
    res.json({ requests: megaState.householdRequests });
  });

  app.delete('/api/server/requests/:id', (req: Request, res: Response) => {
    megaState.householdRequests = megaState.householdRequests.filter((r) => r.id !== req.params.id);
    persistMegaState();
    res.json({ requests: megaState.householdRequests });
  });

  // ==========================================================================
  // 14. HOVER MOTION PREVIEW CLIPS (Cached 4s Lightweight MP4)
  // ==========================================================================
  app.get('/api/server/media/preview-clip', async (req: Request, res: Response) => {
    await ensureServerIndexPopulated();
    const id = String(req.query.id || '').trim();
    const entry = serverFileIndex.get(id);
    if (!entry || !fs.existsSync(entry.filePath)) {
      res.status(404).end();
      return;
    }
    const hash = crypto.createHash('sha1').update(entry.filePath).digest('hex').slice(0, 16);
    const outFile = path.join(PREVIEWS_DIR, `${hash}.mp4`);
    if (!fs.existsSync(outFile)) {
      const config = loadServerConfig();
      const ffmpegBin =
        (await resolveBinaryPath(String(config?.transcoding?.ffmpegPath || ''), 'ffmpeg')).path || 'ffmpeg';
      const seekSec = Math.max(5, Math.floor((entry.runtimeMin ? entry.runtimeMin * 60 : 60) * 0.15));
      const r = await runProcessCapture(
        ffmpegBin,
        [
          '-y',
          '-ss',
          String(seekSec),
          '-t',
          '4',
          '-i',
          entry.filePath,
          '-an',
          '-vf',
          'scale=320:-2',
          '-c:v',
          'libx264',
          '-preset',
          'ultrafast',
          '-crf',
          '30',
          '-movflags',
          '+faststart',
          outFile,
        ],
        20000
      );
      if (r.code !== 0 || !fs.existsSync(outFile)) {
        res.status(404).end();
        return;
      }
    }
    res.setHeader('Content-Type', 'video/mp4');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    fs.createReadStream(outFile).pipe(res);
  });

  // ==========================================================================
  // 15. MUSIC ID3 TAG WRITER
  // ==========================================================================
  app.post('/api/server/music/write-tags', async (req: Request, res: Response) => {
    await ensureServerIndexPopulated();
    const body = (req.body || {}) as {
      mediaId?: string;
      title?: string;
      artist?: string;
      album?: string;
      genre?: string;
      year?: string;
      track?: string;
    };
    const entry = serverFileIndex.get(String(body.mediaId || '').trim());
    if (!entry || !fs.existsSync(entry.filePath)) {
      res.status(404).json({ error: 'Audio file not found.' });
      return;
    }
    const config = loadServerConfig() as unknown as Record<string, unknown>;
    const musicRoots = getAllLibraryRootEntries(config)
      .filter((r) => r.library === 'music' || r.library === 'audiobooks')
      .map((r) => r.path);
    if (!isRealPathInsideRoots(entry.filePath, musicRoots)) {
      res.status(403).json({ error: 'ID3 tag writing is restricted to configured music folders.' });
      return;
    }

    const ext = path.extname(entry.filePath);
    const tmpOut = `${entry.filePath}.tagtmp${ext}`;
    const args = ['-y', '-i', entry.filePath, '-c', 'copy'];
    if (body.title !== undefined) args.push('-metadata', `title=${String(body.title).slice(0, 140)}`);
    if (body.artist !== undefined) args.push('-metadata', `artist=${String(body.artist).slice(0, 140)}`);
    if (body.album !== undefined) args.push('-metadata', `album=${String(body.album).slice(0, 140)}`);
    if (body.genre !== undefined) args.push('-metadata', `genre=${String(body.genre).slice(0, 60)}`);
    if (body.year !== undefined) args.push('-metadata', `date=${String(body.year).slice(0, 10)}`);
    if (body.track !== undefined) args.push('-metadata', `track=${String(body.track).slice(0, 10)}`);
    args.push(tmpOut);

    const ffmpegBin =
      (await resolveBinaryPath(String((config as any)?.transcoding?.ffmpegPath || ''), 'ffmpeg')).path || 'ffmpeg';
    const r = await runProcessCapture(ffmpegBin, args, 25000);
    if (r.code !== 0 || !fs.existsSync(tmpOut)) {
      try {
        if (fs.existsSync(tmpOut)) fs.unlinkSync(tmpOut);
      } catch {
        // ignore
      }
      res.status(500).json({ error: r.stderr.slice(-200) || 'Failed to update audio tags.' });
      return;
    }
    fs.renameSync(tmpOut, entry.filePath);
    const catalog = await scanAllServerLibraries(config);
    res.json({ ok: true, catalog });
  });

  // ==========================================================================
  // 16. AUTO-EXPIRY & RETENTION RULES (DVR / SHORTS / RADIO RECORDINGS)
  // ==========================================================================
  app.get('/api/server/retention-rules', (_req: Request, res: Response) => {
    res.json({ rules: megaState.retentionRules });
  });

  app.post('/api/server/retention-rules', (req: Request, res: Response) => {
    const body = (req.body || {}) as {
      name?: string;
      target?: 'dvr' | 'shorts' | 'radio-recordings';
      maxAgeDays?: number;
      watchedOnly?: boolean;
    };
    const target =
      body.target === 'shorts' || body.target === 'radio-recordings' ? body.target : 'dvr';
    megaState.retentionRules.unshift({
      id: `ret_${crypto.randomBytes(4).toString('hex')}`,
      name: String(body.name || `${target} cleanup`).trim().slice(0, 80),
      target,
      maxAgeDays: Math.max(1, Math.min(365, Number(body.maxAgeDays || 14))),
      watchedOnly: Boolean(body.watchedOnly),
      enabled: true,
      lastRunAt: null,
      lastDeletedCount: 0,
    });
    persistMegaState();
    res.json({ rules: megaState.retentionRules });
  });

  app.delete('/api/server/retention-rules/:id', (req: Request, res: Response) => {
    megaState.retentionRules = megaState.retentionRules.filter((r) => r.id !== req.params.id);
    persistMegaState();
    res.json({ rules: megaState.retentionRules });
  });

  app.post('/api/server/retention-rules/run', async (_req: Request, res: Response) => {
    const config = loadServerConfig() as unknown as Record<string, unknown>;
    const roots = getAllLibraryRootEntries(config);
    const galleryRoots = roots.filter((r) => r.library === 'gallery').map((r) => r.path);
    const dvrRoots = roots
      .filter((r) => r.library === 'tv' || r.library === 'movies')
      .map((r) => r.path);

    let totalDeleted = 0;
    const now = Date.now();

    for (const rule of megaState.retentionRules) {
      if (!rule.enabled) continue;
      let deletedHere = 0;
      const cutoff = now - rule.maxAgeDays * 86400 * 1000;

      if (rule.target === 'radio-recordings' && fs.existsSync(RADIO_REC_DIR)) {
        for (const f of fs.readdirSync(RADIO_REC_DIR)) {
          const full = path.join(RADIO_REC_DIR, f);
          if (!isRealPathInsideRoots(full, [RADIO_REC_DIR])) continue;
          try {
            const st = fs.statSync(full);
            if (st.isFile() && st.mtimeMs < cutoff) {
              fs.unlinkSync(full);
              deletedHere++;
            }
          } catch {
            // ignore
          }
        }
      } else if (rule.target === 'shorts') {
        for (const entry of serverFileIndex.values()) {
          if ((entry.libraryKey || entry.sourceLibrary) !== 'gallery') continue;
          if (!isRealPathInsideRoots(entry.filePath, galleryRoots)) continue;
          try {
            const st = fs.statSync(entry.filePath);
            if (st.mtimeMs < cutoff) {
              fs.unlinkSync(entry.filePath);
              deletedHere++;
            }
          } catch {
            // ignore
          }
        }
      } else if (rule.target === 'dvr') {
        try {
          if (fs.existsSync(EXTRA_STATE_FILE)) {
            const extra = JSON.parse(fs.readFileSync(EXTRA_STATE_FILE, 'utf8')) as {
              dvrRecordings?: Array<{ status: string; outputPath?: string; createdAt: number }>;
            };
            for (const d of extra.dvrRecordings || []) {
              if (
                d.status === 'completed' &&
                d.outputPath &&
                d.createdAt < cutoff &&
                fs.existsSync(d.outputPath) &&
                isRealPathInsideRoots(d.outputPath, [...dvrRoots, DATA_DIR])
              ) {
                fs.unlinkSync(d.outputPath);
                deletedHere++;
              }
            }
          }
        } catch {
          // ignore
        }
      }

      rule.lastRunAt = now;
      rule.lastDeletedCount = deletedHere;
      totalDeleted += deletedHere;
    }

    persistMegaState();
    const catalog = totalDeleted > 0 ? await scanAllServerLibraries(loadServerConfig()) : undefined;
    res.json({ ok: true, deletedCount: totalDeleted, rules: megaState.retentionRules, catalog });
  });

  // ==========================================================================
  // 17. ARTIST PAGES HUB AGGREGATION + BIO/ARTWORK LOOKUP
  // ==========================================================================
  app.get('/api/server/artists/profile', async (req: Request, res: Response) => {
    await ensureServerIndexPopulated();
    const artistName = String(req.query.name || '').trim();
    if (!artistName) {
      res.status(400).json({ error: 'Artist name required.' });
      return;
    }
    const lower = artistName.toLowerCase();

    const mainTracks: ServerIndexedEntry[] = [];
    const appearsOn: ServerIndexedEntry[] = [];
    const relatedVideos: ServerIndexedEntry[] = [];
    const albumsMap = new Map<
      string,
      { album: string; albumSort?: string; year?: string; artworkUrl?: string; trackIds: string[]; tracks: ServerIndexedEntry[] }
    >();
    const artistGenres = new Set<string>();
    const otherArtistCounts = new Map<string, { name: string; genres: string[]; artworkUrl?: string; count: number }>();

    let totalDurationSec = 0;

    for (const entry of serverFileIndex.values()) {
      const entryArtist = (entry.artist || '').trim();
      const entryAlbumArtist = (entry.albumArtist || '').trim();
      const entryArtistLower = entryArtist.toLowerCase();
      const entryAlbumArtistLower = entryAlbumArtist.toLowerCase();
      const isMusic = entry.kind === 'music' || entry.kind === 'audiobook';
      const isVideo = entry.kind === 'cinema';
      const hasArtwork = Boolean(
        entry.artworkPath ||
          entry.exactArtworkPath ||
          entry.posterUrl ||
          ((isMusic || entry.kind === 'audiobook') && entry.hasEmbeddedCover !== false)
      );
      const artUrl = hasArtwork ? `/api/server/artwork?id=${encodeURIComponent(entry.id)}` : undefined;

      if (isMusic) {
        const splitTokens = (raw: string) =>
          raw
            .toLowerCase()
            .replace(/\((?:feat|ft|with)\.?\s+[^)]+\)/gi, '')
            .split(/\s*(?:[,;&/]|\band\b|\bfeat\.?\b|\bft\.?\b|\bx\b)\s*/i)
            .map((p: string) => p.trim())
            .filter(Boolean);
        const matchesMain =
          entryArtistLower === lower ||
          entryAlbumArtistLower === lower ||
          splitTokens(entryArtist).some((p) => p === lower) ||
          splitTokens(entryAlbumArtist).some((p) => p === lower);
        if (matchesMain) {
          mainTracks.push(entry);
          totalDurationSec += Number(entry.durationSec || (entry.runtimeMin || 0) * 60);
          (entry.genres || []).forEach((g: string) => artistGenres.add(g));
          const alb = (entry.album || 'Singles & Loose Tracks').trim();
          const curAlb = albumsMap.get(alb.toLowerCase()) || {
            album: alb,
            albumSort: entry.albumSort,
            year: entry.year !== undefined ? String(entry.year) : undefined,
            artworkUrl: artUrl,
            trackIds: [],
            tracks: [],
          };
          if (!curAlb.year && entry.year !== undefined) curAlb.year = String(entry.year);
          if (!curAlb.artworkUrl && artUrl) curAlb.artworkUrl = artUrl;
          curAlb.tracks.push(entry);
          albumsMap.set(alb.toLowerCase(), curAlb);
        } else if (
          entry.title.toLowerCase().includes(`feat. ${lower}`) ||
          entry.title.toLowerCase().includes(`ft. ${lower}`) ||
          entryArtistLower.includes(lower)
        ) {
          appearsOn.push(entry);
        } else if (entryArtist && entryArtistLower !== 'unknown artist') {
          const curOther = otherArtistCounts.get(entryArtistLower) || {
            name: entryArtist,
            genres: entry.genres || [],
            artworkUrl: artUrl,
            count: 0,
          };
          curOther.count++;
          otherArtistCounts.set(entryArtistLower, curOther);
        }
      } else if (isVideo) {
        if (
          entry.title.toLowerCase().includes(lower) ||
          (entry.artist || '').toLowerCase().includes(lower) ||
          (entry.overview || '').toLowerCase().includes(lower)
        ) {
          relatedVideos.push(entry);
        }
      }
    }

    // Play count from default/recent profile states
    let playCount = 0;
    try {
      if (fs.existsSync(EXTRA_STATE_FILE)) {
        const extra = JSON.parse(fs.readFileSync(EXTRA_STATE_FILE, 'utf8')) as {
          profileStates?: Record<string, { progressMap?: Record<string, { completed?: boolean }> }>;
        };
        const trackSet = new Set(mainTracks.map((t) => t.id));
        for (const ps of Object.values(extra.profileStates || {})) {
          for (const [mid, p] of Object.entries(ps.progressMap || {})) {
            if (trackSet.has(mid) && p.completed) playCount++;
          }
        }
      }
    } catch {
      // ignore
    }

    // Cached Wikipedia artist bio & thumbnail (allowlisted host only)
    let cached = megaState.artistCache[lower];
    if (!cached || Date.now() - cached.fetchedAt > 7 * 86400 * 1000) {
      try {
        const slug = encodeURIComponent(artistName.replace(/\s+/g, '_'));
        const url = assertSafeHttpUrl(`https://en.wikipedia.org/api/rest_v1/page/summary/${slug}`, true);
        const r = await fetch(url.toString(), {
          headers: { 'User-Agent': 'OmniGrid-MediaServer/2.0' },
          signal: AbortSignal.timeout(2500),
        });
        if (r.ok) {
          const data = (await r.json()) as {
            extract?: string;
            thumbnail?: { source?: string };
          };
          cached = {
            bio: data.extract || `${artistName} — ${mainTracks.length} local tracks across ${albumsMap.size} albums.`,
            imageUrl: data.thumbnail?.source,
            fetchedAt: Date.now(),
          };
          megaState.artistCache[lower] = cached;
          persistMegaState();
        }
      } catch {
        // offline fallback
      }
    }

    const fallbackArt =
      cached?.imageUrl ||
      Array.from(albumsMap.values()).find((a) => a.artworkUrl)?.artworkUrl;

    const similarArtists = Array.from(otherArtistCounts.values())
      .map((oa) => {
        const overlap = oa.genres.filter((g) => artistGenres.has(g)).length;
        return { ...oa, score: overlap * 10 + oa.count };
      })
      .sort((a, b) => b.score - a.score)
      .slice(0, 6)
      .map((a) => ({ name: a.name, artworkUrl: a.artworkUrl, trackCount: a.count }));

    const sortAlbumTrackEntries = (a: ServerIndexedEntry, b: ServerIndexedEntry) => {
      const discA = Number(a.discNumber) > 0 ? Number(a.discNumber) : 1;
      const discB = Number(b.discNumber) > 0 ? Number(b.discNumber) : 1;
      if (discA !== discB) return discA - discB;
      const trkA = Number(a.trackNumber) || 0;
      const trkB = Number(b.trackNumber) || 0;
      if (trkA > 0 && trkB > 0 && trkA !== trkB) return trkA - trkB;
      if ((trkA > 0) !== (trkB > 0)) return trkA > 0 ? -1 : 1;
      return String(a.title || '').localeCompare(String(b.title || ''), undefined, {
        numeric: true,
        sensitivity: 'base',
      });
    };

    const sortedAlbums = Array.from(albumsMap.values())
      .map((alb) => ({
        album: alb.album,
        year: alb.year,
        artworkUrl: alb.artworkUrl,
        trackIds: [...alb.tracks].sort(sortAlbumTrackEntries).map((t) => t.id),
      }))
      .sort((a, b) => {
        const ya = Number(a.year) || 0;
        const yb = Number(b.year) || 0;
        if (ya !== yb) return yb - ya;
        return a.album.localeCompare(b.album, undefined, { numeric: true, sensitivity: 'base' });
      });

    res.json({
      profile: {
        artistName,
        bio:
          cached?.bio ||
          `${artistName} · ${mainTracks.length} track(s) across ${albumsMap.size} album(s) in your local OmniGrid library.`,
        imageUrl: fallbackArt,
        genres: Array.from(artistGenres).slice(0, 8),
        totalTracks: mainTracks.length,
        totalAlbums: albumsMap.size,
        totalDurationSec,
        playCount,
        albums: sortedAlbums,
        topTrackIds: [...mainTracks].sort(sortAlbumTrackEntries).slice(0, 8).map((t) => t.id),
        appearsOnIds: appearsOn.slice(0, 12).map((t) => t.id),
        relatedVideoIds: relatedVideos.slice(0, 10).map((v) => v.id),
        similarArtists,
      },
    });
  });

  // ==========================================================================
  // 17B. CAST & CREW ACTOR DETAIL PAGES
  // ==========================================================================
  app.get('/api/server/actors/profile', async (req: Request, res: Response) => {
    await ensureServerIndexPopulated();
    const actorName = String(req.query.name || '').trim();
    if (!actorName) {
      res.status(400).json({ error: 'Actor or crew name required.' });
      return;
    }
    const lower = actorName.toLowerCase();

    const movies: Array<{
      id: string;
      title: string;
      year?: string;
      artworkUrl?: string;
      kind: 'movie' | 'tv';
    }> = [];
    const seriesMap = new Map<
      string,
      { seriesName: string; episodeCount: number; year?: string; artworkUrl?: string; episodeIds: string[] }
    >();
    const genres = new Set<string>();
    const coStarCounts = new Map<string, { name: string; count: number; artworkUrl?: string }>();
    let matchedTitlesCount = 0;

    for (const entry of serverFileIndex.values()) {
      if (entry.kind !== 'cinema') continue;
      const castList = Array.isArray(entry.cast) ? entry.cast.map((c) => String(c || '').trim()).filter(Boolean) : [];
      const matchesCast = castList.some((c) => c.toLowerCase() === lower);
      if (!matchesCast) continue;

      matchedTitlesCount++;
      const hasArtwork = Boolean(entry.artworkPath || entry.exactArtworkPath || entry.posterUrl);
      const artUrl = hasArtwork ? `/api/server/artwork?id=${encodeURIComponent(entry.id)}` : undefined;
      (entry.genres || []).forEach((g) => genres.add(g));

      for (const co of castList) {
        if (co.toLowerCase() === lower) continue;
        const coKey = co.toLowerCase();
        const prev = coStarCounts.get(coKey) || { name: co, count: 0, artworkUrl: artUrl };
        prev.count++;
        if (!prev.artworkUrl && artUrl) prev.artworkUrl = artUrl;
        coStarCounts.set(coKey, prev);
      }

      const fileName = path.basename(entry.filePath);
      const isTv = entry.sourceLibrary === 'tv' || /S\d{1,2}E\d{1,3}/i.test(fileName);
      if (isTv) {
        const cleanSeries = path.basename(path.dirname(entry.filePath));
        const seriesName = /^Season\s+\d+$/i.test(cleanSeries)
          ? path.basename(path.dirname(path.dirname(entry.filePath))) || entry.title
          : cleanSeries || entry.title;
        const key = seriesName.toLowerCase();
        const existing = seriesMap.get(key) || {
          seriesName,
          episodeCount: 0,
          year: entry.year !== undefined ? String(entry.year) : undefined,
          artworkUrl: artUrl,
          episodeIds: [],
        };
        existing.episodeCount++;
        if (!existing.artworkUrl && artUrl) existing.artworkUrl = artUrl;
        existing.episodeIds.push(entry.id);
        seriesMap.set(key, existing);
      } else {
        movies.push({
          id: entry.id,
          title: entry.title,
          year: entry.year !== undefined ? String(entry.year) : undefined,
          artworkUrl: artUrl,
          kind: 'movie',
        });
      }
    }

    let cached = megaState.actorCache[lower];
    if (!cached || Date.now() - cached.fetchedAt > 7 * 86400 * 1000) {
      try {
        const slug = encodeURIComponent(actorName.replace(/\s+/g, '_'));
        const url = assertSafeHttpUrl(`https://en.wikipedia.org/api/rest_v1/page/summary/${slug}`, true);
        const r = await fetch(url.toString(), {
          headers: { 'User-Agent': 'OmniGrid-MediaServer/2.0' },
          signal: AbortSignal.timeout(2500),
        });
        if (r.ok) {
          const data = (await r.json()) as {
            extract?: string;
            thumbnail?: { source?: string };
          };
          cached = {
            bio:
              data.extract ||
              `${actorName} appears in ${matchedTitlesCount} title(s) across your OmniGrid library.`,
            imageUrl: data.thumbnail?.source,
            fetchedAt: Date.now(),
          };
          megaState.actorCache[lower] = cached;
          persistMegaState();
        }
      } catch {
        // Offline / timeout fallback
      }
    }

    const sortedMovies = movies.sort((a, b) => (Number(b.year) || 0) - (Number(a.year) || 0));
    const sortedSeries = Array.from(seriesMap.values()).sort((a, b) => b.episodeCount - a.episodeCount);
    const fallbackArt =
      cached?.imageUrl || sortedMovies.find((m) => m.artworkUrl)?.artworkUrl || sortedSeries.find((s) => s.artworkUrl)?.artworkUrl;

    res.json({
      profile: {
        actorName,
        bio:
          cached?.bio ||
          `${actorName} · Appears in ${sortedMovies.length} movie(s) and ${sortedSeries.length} TV series in your library.`,
        imageUrl: fallbackArt,
        genres: Array.from(genres).slice(0, 8),
        totalTitles: sortedMovies.length + sortedSeries.length,
        movieCount: sortedMovies.length,
        tvCount: sortedSeries.length,
        movies: sortedMovies,
        seriesGroups: sortedSeries,
        coStars: Array.from(coStarCounts.values())
          .sort((a, b) => b.count - a.count)
          .slice(0, 8),
      },
    });
  });

  // ==========================================================================
  // 18. RADIO FEATURES (Live ICY, History, Directory, Presets & Scheduled Show Recorder)
  // ==========================================================================
  app.get('/api/server/radio/icy', async (req: Request, res: Response) => {
    const rawUrl = String(req.query.url || '').trim();
    const stationId = String(req.query.stationId || '').trim();
    const stationName = String(req.query.stationName || 'Radio Station').trim();
    if (!rawUrl) {
      res.status(400).json({ error: 'Stream url required.' });
      return;
    }
    let parsed: URL;
    try {
      parsed = assertSafeHttpUrl(rawUrl, false);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Blocked URL.' });
      return;
    }

    try {
      const meta = await probeIcyStreamMetadata(parsed);
      const entry = {
        url: rawUrl,
        ...meta,
        fetchedAt: Date.now(),
      };
      if (meta.streamTitle && meta.streamTitle !== 'Live Audio Stream') {
        const last = megaState.radioHistory[0];
        if (!last || last.streamTitle !== meta.streamTitle || last.stationId !== stationId) {
          megaState.radioHistory.unshift({
            id: `rh_${crypto.randomBytes(4).toString('hex')}`,
            stationId: stationId || parsed.hostname,
            stationName,
            streamTitle: meta.streamTitle,
            artist: meta.artist,
            track: meta.track,
            heardAt: Date.now(),
          });
          megaState.radioHistory = megaState.radioHistory.slice(0, 80);
          persistMegaState();
        }
      }
      res.json({ nowPlaying: entry });
    } catch {
      res.json({
        nowPlaying: {
          url: rawUrl,
          streamTitle: stationName,
          fetchedAt: Date.now(),
        },
      });
    }
  });

  app.get('/api/server/radio/history', (_req: Request, res: Response) => {
    res.json({ history: megaState.radioHistory });
  });

  app.get('/api/server/radio/directory', async (req: Request, res: Response) => {
    const q = String(req.query.q || '').trim();
    const country = String(req.query.country || '').trim();
    const tag = String(req.query.tag || '').trim();
    const params = new URLSearchParams({
      limit: '36',
      hidebroken: 'true',
      order: 'clickcount',
      reverse: 'true',
    });
    if (q) params.set('name', q);
    if (country) params.set('country', country);
    if (tag) params.set('tag', tag);

    try {
      const target = assertSafeHttpUrl(
        `https://de1.api.radio-browser.info/json/stations/search?${params.toString()}`,
        true
      );
      const r = await fetch(target.toString(), {
        headers: { 'User-Agent': 'OmniGrid-RadioDirectory/2.0' },
      });
      if (!r.ok) {
        res.status(502).json({ error: 'Radio directory lookup failed.' });
        return;
      }
      const list = (await r.json()) as Array<{
        stationuuid: string;
        name: string;
        url_resolved?: string;
        url?: string;
        homepage?: string;
        favicon?: string;
        country?: string;
        language?: string;
        tags?: string;
        codec?: string;
        bitrate?: number;
      }>;
      const stations = list
        .filter((s) => (s.url_resolved || s.url || '').startsWith('http'))
        .map((s) => ({
          stationuuid: s.stationuuid,
          name: s.name?.trim() || 'Station',
          url: s.url_resolved || s.url || '',
          homepage: s.homepage || '',
          favicon: s.favicon || '',
          country: s.country || '',
          language: s.language || '',
          tags: s.tags || '',
          codec: s.codec || '',
          bitrate: Number(s.bitrate || 0),
        }));
      res.json({ stations });
    } catch {
      res.status(502).json({ error: 'Unable to reach Radio Browser directory.' });
    }
  });

  app.get('/api/server/radio/presets', (_req: Request, res: Response) => {
    res.json({ presets: megaState.radioPresets });
  });

  app.put('/api/server/radio/presets', (req: Request, res: Response) => {
    const body = (req.body || {}) as { slot?: number; stationId?: string };
    const slot = Number(body.slot || 0);
    if (slot < 1 || slot > 12) {
      res.status(400).json({ error: 'Slot must be 1–12.' });
      return;
    }
    const stationId = String(body.stationId || '').trim();
    megaState.radioPresets = megaState.radioPresets.filter((p) => p.slot !== slot);
    if (stationId) {
      megaState.radioPresets.push({ slot, stationId });
      megaState.radioPresets.sort((a, b) => a.slot - b.slot);
    }
    persistMegaState();
    res.json({ presets: megaState.radioPresets });
  });

  app.get('/api/server/radio/schedules', (_req: Request, res: Response) => {
    res.json({ schedules: megaState.radioSchedules });
  });

  app.post('/api/server/radio/schedules', (req: Request, res: Response) => {
    const body = (req.body || {}) as Partial<MegaStateFile['radioSchedules'][number]>;
    try {
      assertSafeHttpUrl(String(body.streamUrl || ''), false);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid stream URL.' });
      return;
    }
    megaState.radioSchedules.unshift({
      id: `rs_${crypto.randomBytes(4).toString('hex')}`,
      stationId: String(body.stationId || ''),
      stationName: String(body.stationName || 'Radio').slice(0, 80),
      streamUrl: String(body.streamUrl || ''),
      showTitle: String(body.showTitle || 'Scheduled Radio Show').slice(0, 100),
      dayOfWeek: typeof body.dayOfWeek === 'number' ? body.dayOfWeek : -1,
      hour: Math.max(0, Math.min(23, Number(body.hour || 20))),
      minute: Math.max(0, Math.min(59, Number(body.minute || 0))),
      durationMinutes: Math.max(5, Math.min(360, Number(body.durationMinutes || 60))),
      autoSplitBySong: Boolean(body.autoSplitBySong),
      enabled: true,
      lastRunAt: null,
    });
    persistMegaState();
    res.json({ schedules: megaState.radioSchedules });
  });

  app.delete('/api/server/radio/schedules/:id', (req: Request, res: Response) => {
    megaState.radioSchedules = megaState.radioSchedules.filter((s) => s.id !== req.params.id);
    persistMegaState();
    res.json({ schedules: megaState.radioSchedules });
  });

  // Radio show scheduler + optional auto-split by ICY StreamTitle changes
  const runRadioShowCapture = async (sched: MegaStateFile['radioSchedules'][number]) => {
    let parsed: URL;
    try {
      parsed = assertSafeHttpUrl(sched.streamUrl, false);
    } catch {
      return;
    }
    const config = loadServerConfig() as unknown as Record<string, unknown>;
    const musicRoot = getAllLibraryRootEntries(config).find((r) => r.library === 'music')?.path;
    const outDir =
      musicRoot && fs.existsSync(musicRoot)
        ? path.join(musicRoot, 'Radio Recordings')
        : RADIO_REC_DIR;
    if (!fs.existsSync(outDir)) fs.mkdirSync(outDir, { recursive: true });

    const ffmpegBin =
      (await resolveBinaryPath(String((config as any)?.transcoding?.ffmpegPath || ''), 'ffmpeg')).path || 'ffmpeg';
    const durationSec = sched.durationMinutes * 60;

    if (!sched.autoSplitBySong) {
      const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
      const outFile = path.join(outDir, `${sanitizeSegment(sched.showTitle)}_${stamp}.mp3`);
      spawn(
        ffmpegBin,
        ['-y', '-i', parsed.toString(), '-t', String(durationSec), '-c:a', 'libmp3lame', '-b:a', '192k', outFile],
        { shell: false, stdio: 'ignore' }
      );
      return;
    }

    // Auto-split mode: record continuous temp stream, track ICY StreamTitle boundaries, then split cleanly
    const tempFile = path.join(RADIO_REC_DIR, `autosplit_${sched.id}_${Date.now()}.mp3`);
    const markers: Array<{ title: string; offsetSec: number }> = [];
    const startedAt = Date.now();
    const recProc = spawn(
      ffmpegBin,
      ['-y', '-i', parsed.toString(), '-t', String(durationSec), '-c:a', 'libmp3lame', '-b:a', '192k', tempFile],
      { shell: false, stdio: 'ignore' }
    );

    const poller = setInterval(async () => {
      try {
        const meta = await probeIcyStreamMetadata(parsed);
        const title = meta.streamTitle || '';
        if (title && (markers.length === 0 || markers[markers.length - 1].title !== title)) {
          markers.push({ title, offsetSec: Math.max(0, Math.round((Date.now() - startedAt) / 1000)) });
        }
      } catch {
        // ignore poll error
      }
    }, 15000);

    recProc.on('close', async () => {
      clearInterval(poller);
      if (!fs.existsSync(tempFile)) return;
      if (markers.length <= 1) {
        const dest = path.join(outDir, `${sanitizeSegment(markers[0]?.title || sched.showTitle)}_${Date.now()}.mp3`);
        fs.renameSync(tempFile, dest);
        return;
      }
      for (let i = 0; i < markers.length; i++) {
        const start = markers[i].offsetSec;
        const end = markers[i + 1]?.offsetSec;
        const segArgs = ['-y', '-ss', String(start)];
        if (end && end > start + 5) segArgs.push('-to', String(end));
        const trackFile = path.join(outDir, `${sanitizeSegment(markers[i].title)}.mp3`);
        segArgs.push('-i', tempFile, '-c', 'copy', '-metadata', `title=${markers[i].title}`, trackFile);
        await runProcessCapture(ffmpegBin, segArgs, 20000);
      }
      try {
        fs.unlinkSync(tempFile);
      } catch {
        // ignore
      }
      await scanAllServerLibraries(loadServerConfig());
    });
  };

  setInterval(() => {
    const now = new Date();
    const dow = now.getDay();
    const hr = now.getHours();
    const min = now.getMinutes();
    let changed = false;
    for (const s of megaState.radioSchedules) {
      if (!s.enabled) continue;
      if (s.dayOfWeek !== -1 && s.dayOfWeek !== dow) continue;
      if (s.hour !== hr || s.minute !== min) continue;
      if (s.lastRunAt && Date.now() - s.lastRunAt < 120 * 1000) continue;
      s.lastRunAt = Date.now();
      changed = true;
      void runRadioShowCapture(s);
    }
      if (changed) persistMegaState();
    }, 30000);

  // ==========================================================================
  // 19. UPDATE CHECKER (FULL RELEASE & NIGHTLY CHANNELS)
  // ==========================================================================
  const readInstalledMeta = (): { version: string; commit?: string } => {
    let version = '3.0.0';
    try {
      const pkgPath = path.resolve(process.cwd(), 'package.json');
      if (fs.existsSync(pkgPath)) {
        const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as { version?: string };
        if (pkg.version && pkg.version !== '0.0.0') version = pkg.version;
      }
    } catch {
      // keep fallback
    }
    let commit: string | undefined;
    try {
      const headFile = path.resolve(process.cwd(), '.git', 'HEAD');
      if (fs.existsSync(headFile)) {
        const head = fs.readFileSync(headFile, 'utf8').trim();
        if (head.startsWith('ref:')) {
          const refPath = path.resolve(process.cwd(), '.git', head.replace(/^ref:\s*/, ''));
          if (fs.existsSync(refPath)) {
            commit = fs.readFileSync(refPath, 'utf8').trim().slice(0, 7);
          }
        } else if (/^[0-9a-f]{7,40}$/i.test(head)) {
          commit = head.slice(0, 7);
        }
      }
    } catch {
      // no local git checkout
    }
    return { version, commit };
  };

  const compareSemverDesc = (aRaw: string, bRaw: string): number => {
    const parse = (v: string) =>
      v
        .replace(/^v/i, '')
        .split('-')[0]
        .split('.')
        .map((n) => parseInt(n, 10) || 0);
    const a = parse(aRaw);
    const b = parse(bRaw);
    for (let i = 0; i < Math.max(a.length, b.length, 3); i++) {
      const av = a[i] || 0;
      const bv = b[i] || 0;
      if (av !== bv) return av > bv ? 1 : -1;
    }
    return 0;
  };

  app.get('/api/server/updates', async (req: Request, res: Response) => {
    const rawRepo = String(req.query.repo || megaState.updateRepo || DEFAULT_MEGA_STATE.updateRepo).trim();
    const repo = /^[A-Za-z0-9_.-]{1,60}\/[A-Za-z0-9_.-]{1,80}$/.test(rawRepo)
      ? rawRepo
      : DEFAULT_MEGA_STATE.updateRepo;

    const installed = readInstalledMeta();
    const ghHeaders = {
      Accept: 'application/vnd.github+json',
      'User-Agent': 'OmniGrid-Updater/3.0',
    };

    let releaseInfo: {
      version: string;
      title: string;
      publishedAt?: string;
      notes?: string;
      url: string;
      isPrerelease?: boolean;
      updateAvailable: boolean;
    } | null = null;

    let nightlyInfo: {
      version: string;
      title: string;
      publishedAt?: string;
      notes?: string;
      url: string;
      isPrerelease?: boolean;
      commitSha?: string;
      updateAvailable: boolean;
    } | null = null;

    let errorMsg: string | undefined;

    try {
      const releasesUrl = assertSafeHttpUrl(
        `https://api.github.com/repos/${repo}/releases?per_page=10`,
        true
      );
      const commitsUrl = assertSafeHttpUrl(
        `https://api.github.com/repos/${repo}/commits?per_page=1`,
        true
      );

      const [relResp, comResp] = await Promise.all([
        fetch(releasesUrl.toString(), { headers: ghHeaders }),
        fetch(commitsUrl.toString(), { headers: ghHeaders }),
      ]);

      if (relResp.ok) {
        const rels = (await relResp.json()) as Array<{
          tag_name?: string;
          name?: string;
          body?: string;
          published_at?: string;
          html_url?: string;
          prerelease?: boolean;
          draft?: boolean;
        }>;
        const stable = rels.find((r) => !r.prerelease && !r.draft);
        if (stable && stable.tag_name) {
          releaseInfo = {
            version: stable.tag_name,
            title: stable.name || stable.tag_name,
            publishedAt: stable.published_at,
            notes: (stable.body || '').slice(0, 600),
            url: stable.html_url || `https://github.com/${repo}/releases`,
            isPrerelease: false,
            updateAvailable: compareSemverDesc(stable.tag_name, installed.version) > 0,
          };
        }
        const pre = rels.find(
          (r) => !r.draft && (r.prerelease || /nightly|dev|beta|alpha/i.test(r.tag_name || ''))
        );
        if (pre && pre.tag_name) {
          nightlyInfo = {
            version: pre.tag_name,
            title: pre.name || pre.tag_name,
            publishedAt: pre.published_at,
            notes: (pre.body || '').slice(0, 600),
            url: pre.html_url || `https://github.com/${repo}/releases`,
            isPrerelease: true,
            updateAvailable: pre.tag_name !== `v${installed.version}`,
          };
        }
      } else if (relResp.status === 404) {
        errorMsg = `No GitHub releases published yet for ${repo}.`;
      } else if (relResp.status === 403 || relResp.status === 429) {
        errorMsg = 'GitHub API rate limit reached; try again shortly.';
      }

      if (comResp.ok) {
        const commits = (await comResp.json()) as Array<{
          sha?: string;
          html_url?: string;
          commit?: { message?: string; author?: { date?: string } };
        }>;
        const latestCommit = commits[0];
        if (latestCommit?.sha && !nightlyInfo) {
          const shortSha = latestCommit.sha.slice(0, 7);
          const msg = (latestCommit.commit?.message || 'Latest main branch build').split('\n')[0];
          nightlyInfo = {
            version: `nightly-${shortSha}`,
            title: msg,
            publishedAt: latestCommit.commit?.author?.date,
            notes: latestCommit.commit?.message?.slice(0, 500),
            url: latestCommit.html_url || `https://github.com/${repo}/commits`,
            isPrerelease: true,
            commitSha: shortSha,
            updateAvailable: Boolean(!installed.commit || installed.commit !== shortSha),
          };
        }
      }
    } catch {
      errorMsg = 'Unable to reach GitHub update feed (offline or blocked).';
    }

    res.json({
      checkedAt: Date.now(),
      repo,
      preferredChannel: megaState.updateChannel,
      currentVersion: installed.version,
      currentCommit: installed.commit,
      release: releaseInfo,
      nightly: nightlyInfo,
      error: errorMsg,
    });
  });

  app.put('/api/server/updates/config', (req: Request, res: Response) => {
    const body = (req.body || {}) as { preferredChannel?: string; repo?: string };
    megaState.updateChannel = body.preferredChannel === 'nightly' ? 'nightly' : 'release';
    if (body.repo) {
      const clean = String(body.repo).trim();
      if (!/^[A-Za-z0-9_.-]{1,60}\/[A-Za-z0-9_.-]{1,80}$/.test(clean)) {
        res.status(400).json({ error: 'Repository must be in owner/repo format.' });
        return;
      }
      megaState.updateRepo = clean;
    }
    persistMegaState();
    res.json({
      preferredChannel: megaState.updateChannel,
      repo: megaState.updateRepo,
    });
  });

  const runShellCommand = (
    cmd: string,
    args: string[],
    timeoutMs = 180_000,
    customEnv?: NodeJS.ProcessEnv
  ): Promise<{ ok: boolean; code: number | null; output: string }> =>
    new Promise((resolve) => {
      let stdout = '';
      let stderr = '';
      let settled = false;
      const child = spawn(cmd, args, {
        cwd: process.cwd(),
        env: customEnv || process.env,
        windowsHide: true,
      });
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        try {
          child.kill('SIGTERM');
        } catch {
          // ignore
        }
        resolve({ ok: false, code: null, output: `${stdout}\n${stderr}\nCommand timed out.`.trim() });
      }, timeoutMs);

      child.stdout?.on('data', (chunk) => {
        stdout += String(chunk);
        if (stdout.length > 8000) stdout = stdout.slice(-8000);
      });
      child.stderr?.on('data', (chunk) => {
        stderr += String(chunk);
        if (stderr.length > 8000) stderr = stderr.slice(-8000);
      });
      child.on('error', (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve({ ok: false, code: -1, output: err.message });
      });
      child.on('close', (code) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve({ ok: code === 0, code, output: `${stdout}\n${stderr}`.trim() });
      });
    });

  app.post('/api/server/updates/apply', async (req: Request, res: Response) => {
    const body = (req.body || {}) as { preferredChannel?: string; repo?: string };
    const channel: 'release' | 'nightly' =
      body.preferredChannel === 'nightly' ? 'nightly' : 'release';
    const steps: Array<{ label: string; ok: boolean; detail: string }> = [];

    const gitDir = path.join(process.cwd(), '.git');
    if (!fs.existsSync(gitDir)) {
      res.json({
        ok: false,
        applied: false,
        restartRequired: false,
        message:
          'No .git repository detected in this installation. Clone via Git to enable 1-click self-updates.',
        steps: [
          {
            label: 'Check Git installation',
            ok: false,
            detail: 'This instance is not running from a git clone.',
          },
        ],
      });
      return;
    }

    // Snapshot persistent config & secrets outside the repo before git/build operations
    const persistentConfigPath = path.join(DATA_DIR, 'omnigrid-config.json');
    const persistentPreUpdatePath = path.join(DATA_DIR, 'omnigrid-config.pre-update.json');
    let preUpdateConfigSnapshot: Record<string, unknown> | null = null;
    try {
      if (fs.existsSync(persistentConfigPath)) {
        const parsed = JSON.parse(fs.readFileSync(persistentConfigPath, 'utf8')) as unknown;
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          preUpdateConfigSnapshot = parsed as Record<string, unknown>;
          writeJsonAtomic(persistentPreUpdatePath, preUpdateConfigSnapshot);
        }
      } else {
        const live = loadServerConfig();
        if (live && typeof live === 'object') {
          preUpdateConfigSnapshot = live as Record<string, unknown>;
          writeJsonAtomic(persistentPreUpdatePath, preUpdateConfigSnapshot);
        }
      }
    } catch {
      // Non-fatal pre-update backup read error
    }

    if (body.repo) {
      const clean = String(body.repo).trim();
      if (/^[A-Za-z0-9_.-]{1,60}\/[A-Za-z0-9_.-]{1,80}$/.test(clean)) {
        megaState.updateRepo = clean;
      }
    }
    megaState.updateChannel = channel;
    persistMegaState();

    const fetchRes = await runShellCommand('git', ['fetch', '--tags', 'origin'], 60_000);
    steps.push({
      label: 'Fetch latest tags & commits',
      ok: fetchRes.ok,
      detail: fetchRes.output.slice(0, 300) || (fetchRes.ok ? 'Fetched origin' : 'Fetch failed'),
    });
    if (!fetchRes.ok) {
      res.json({
        ok: false,
        applied: false,
        restartRequired: false,
        message: 'Could not reach git remote origin to fetch updates.',
        steps,
      });
      return;
    }

    let checkoutRes: { ok: boolean; code: number | null; output: string };
    if (channel === 'nightly') {
      const coMain = await runShellCommand('git', ['checkout', 'main'], 30_000);
      const pullMain = coMain.ok
        ? await runShellCommand('git', ['pull', '--ff-only', 'origin', 'main'], 60_000)
        : coMain;
      checkoutRes = pullMain;
      steps.push({
        label: 'Update main branch (Nightly)',
        ok: pullMain.ok,
        detail: pullMain.output.slice(0, 300) || 'Updated main branch',
      });
    } else {
      const tagLookup = await runShellCommand('git', ['describe', '--tags', '--abbrev=0', 'origin/main'], 20_000);
      const targetTag = tagLookup.ok ? tagLookup.output.trim().split(/\s+/)[0] : '';
      if (!targetTag || !/^[A-Za-z0-9._-]+$/.test(targetTag)) {
        const pullMain = await runShellCommand('git', ['pull', '--ff-only', 'origin', 'main'], 60_000);
        checkoutRes = pullMain;
        steps.push({
          label: 'Update to latest commit (no release tags found)',
          ok: pullMain.ok,
          detail: pullMain.output.slice(0, 300) || 'Updated branch',
        });
      } else {
        const coTag = await runShellCommand('git', ['checkout', targetTag], 30_000);
        checkoutRes = coTag;
        steps.push({
          label: `Checkout release ${targetTag}`,
          ok: coTag.ok,
          detail: coTag.output.slice(0, 300) || `Checked out ${targetTag}`,
        });
      }
    }

    if (!checkoutRes.ok) {
      res.json({
        ok: false,
        applied: false,
        restartRequired: false,
        message: 'Git update stopped because of local uncommitted changes or branch conflict.',
        steps,
      });
      return;
    }

    const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
    // When running under systemd/production (NODE_ENV=production), npm install prunes devDependencies
    // like vite-plugin-pwa and breaks `vite build` with ERR_MODULE_NOT_FOUND. Strip NODE_ENV for install/build.
    const buildEnv: NodeJS.ProcessEnv = { ...process.env };
    delete buildEnv.NODE_ENV;
    delete buildEnv.npm_config_production;
    delete buildEnv.NPM_CONFIG_PRODUCTION;

    const installRes = await runShellCommand(
      npmCmd,
      ['install', '--include=dev', '--no-audit', '--no-fund'],
      240_000,
      buildEnv
    );
    steps.push({
      label: 'Install dependencies',
      ok: installRes.ok,
      detail: installRes.ok ? 'Dependencies synced' : installRes.output.slice(0, 600),
    });
    if (!installRes.ok) {
      res.json({
        ok: false,
        applied: false,
        restartRequired: false,
        message: 'npm install failed while updating.',
        steps,
      });
      return;
    }

    const buildRes = await runShellCommand(npmCmd, ['run', 'build'], 240_000, buildEnv);
    steps.push({
      label: 'Rebuild OmniGrid production bundle',
      ok: buildRes.ok,
      detail: buildRes.ok
        ? 'Production build succeeded'
        : buildRes.output.length > 700
          ? `${buildRes.output.slice(0, 420)}\n...\n${buildRes.output.slice(-260)}`
          : buildRes.output,
    });

    // Verify persistent config & MediaGrabber keys survived git/build untouched
    if (preUpdateConfigSnapshot) {
      try {
        let needsRestore = !fs.existsSync(persistentConfigPath);
        if (!needsRestore) {
          const afterRaw = JSON.parse(fs.readFileSync(persistentConfigPath, 'utf8')) as Record<string, unknown>;
          const prevToken = String(preUpdateConfigSnapshot.bridgeToken || '').trim();
          const afterToken = String(afterRaw?.bridgeToken || '').trim();
          if (prevToken && !afterToken) {
            needsRestore = true;
          }
        }
        if (needsRestore) {
          writeJsonAtomic(persistentConfigPath, preUpdateConfigSnapshot);
          steps.push({
            label: 'Restore preserved config & MediaGrabber keys',
            ok: true,
            detail: `Restored persistent config at ${persistentConfigPath}`,
          });
        } else {
          steps.push({
            label: 'Verify persistent config & MediaGrabber keys',
            ok: true,
            detail: `Preserved ${persistentConfigPath}`,
          });
        }
      } catch {
        try {
          writeJsonAtomic(persistentConfigPath, preUpdateConfigSnapshot);
        } catch {
          // ignore
        }
      }
    }

    const revRes = await runShellCommand('git', ['rev-parse', '--short', 'HEAD'], 10_000);
    const newCommit = revRes.ok ? revRes.output.trim() : undefined;

    res.json({
      ok: buildRes.ok,
      applied: buildRes.ok,
      restartRequired: buildRes.ok,
      newCommit,
      message: buildRes.ok
        ? 'Update built cleanly! Restart your OmniGrid service (or systemd/PM2 process) and click Refresh PWA App.'
        : 'Production build failed during update. Review steps below.',
      steps,
    });
  });
}
