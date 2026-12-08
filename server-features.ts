import { spawn } from 'child_process';
import crypto from 'crypto';
import type express from 'express';
import type { Request, Response } from 'express';
import fs from 'fs';
import net from 'net';
import os from 'os';
import path from 'path';

export interface ServerIndexedEntry {
  id: string;
  filePath: string;
  title: string;
  libraryKey: string;
  sourceLibrary?: string;
  kind?: 'cinema' | 'music' | 'book' | 'audiobook';
  artist?: string;
  albumArtist?: string;
  album?: string;
  albumSort?: string;
  trackNumber?: number;
  discNumber?: number;
  durationSec?: number;
  year?: string | number;
  overview?: string;
  tagline?: string;
  runtimeMin?: number;
  cast?: string[];
  genres?: string[];
  rating?: string;
  artworkPath?: string;
  backdropPath?: string;
  logoPath?: string;
  posterUrl?: string;
  backdropUrl?: string;
  logoUrl?: string;
  lyricsPath?: string;
  isShort?: boolean;
  aspectRatio?: number;
  mediaType?: 'video' | 'image';
  sizeBytes?: number;
  extension: string;
  modifiedAt?: string;
  subtitlePath?: string;
}

export interface FeatureRoutesContext {
  app: express.Application;
  DATA_DIR: string;
  writeJsonAtomic: (filePath: string, payload: unknown, backupPath?: string) => void;
  loadServerConfig: () => any;
  resolveBinaryPath: (
    configured: string,
    binaryName: 'ffmpeg' | 'ffprobe'
  ) => Promise<{ path: string | null }>;
  scanAllServerLibraries: (config: any) => Promise<any>;
  organizeShortsIntoGallery: (config: any) => Promise<{
    ok: boolean;
    movedCount: number;
    skippedCount: number;
    movedFiles: Array<{ from: string; to: string; title: string }>;
    errors: string[];
    targetDir: string;
    catalog: any;
  }>;
  ensureServerIndexPopulated: () => Promise<void>;
  serverFileIndex: Map<string, ServerIndexedEntry>;
  isValidHttpUrl: (raw: string) => boolean;
}

interface StoredProfile {
  id: string;
  name: string;
  avatarColor: string;
  avatarEmoji?: string;
  pinHash?: string;
  pinSalt?: string;
  kidSafe: boolean;
  allowedLibraries: string[];
  createdAt: number;
}

interface StoredProfileState {
  profileId: string;
  progressMap: Record<string, any>;
  readingProgressMap: Record<string, any>;
  favorites: string[];
  updatedAt: number;
}

interface StoredAutoWatchConfig {
  enabled: boolean;
  intervalMinutes: number;
  autoOrganizeShorts: boolean;
  explicitlyDisabled?: boolean;
  lastRunAt: number | null;
  lastSummary: string;
}

interface StoredDvrRecording {
  id: string;
  channelId: string;
  channelName: string;
  streamUrl: string;
  title: string;
  startMs: number;
  endMs: number;
  status: 'scheduled' | 'recording' | 'completed' | 'failed' | 'cancelled';
  outputPath?: string;
  fileSizeBytes?: number;
  error?: string;
  createdAt: number;
}

interface StoredCollection {
  id: string;
  name: string;
  description?: string;
  kind: 'manual' | 'smart';
  itemIds: string[];
  rules?: Array<{ field: string; operator: string; value: string }>;
  artworkUrl?: string;
  createdAt: number;
  updatedAt: number;
}

interface StoredPodcastEpisode {
  id: string;
  title: string;
  description: string;
  audioUrl: string;
  pubDate: string;
  durationSec?: number;
  artworkUrl?: string;
}

interface StoredPodcastFeed {
  id: string;
  title: string;
  author: string;
  description: string;
  feedUrl: string;
  artworkUrl?: string;
  episodes: StoredPodcastEpisode[];
  updatedAt: number;
}

interface ExtraStateFile {
  profiles: StoredProfile[];
  profileStates: Record<string, StoredProfileState>;
  autoWatch: StoredAutoWatchConfig;
  collections: StoredCollection[];
  podcasts: StoredPodcastFeed[];
  dvrRecordings: StoredDvrRecording[];
}

function isPrivateOrBlockedHost(hostname: string, allowLanStreams = false): boolean {
  const host = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return true;
  if (
    host === 'metadata.google.internal' ||
    host === 'metadata.goog' ||
    host === '0.0.0.0' ||
    host.endsWith('.internal')
  ) {
    return true;
  }

  // Always block link-local / cloud metadata 169.254.0.0/16
  if (host.startsWith('169.254.') || host.startsWith('fe80:')) {
    return true;
  }

  if (allowLanStreams) {
    return false;
  }

  if (host === 'localhost' || host === '::1' || host.endsWith('.localhost')) {
    return true;
  }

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

function assertSafeExternalUrl(rawUrl: string, allowLanStreams = false): URL {
  const parsed = new URL(rawUrl.trim());
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only http and https URLs are permitted.');
  }
  if (isPrivateOrBlockedHost(parsed.hostname, allowLanStreams)) {
    throw new Error('Blocked internal or metadata host address.');
  }
  return parsed;
}

function hashPin(pin: string, salt: string): string {
  return crypto.scryptSync(pin, salt, 32).toString('hex');
}

function verifyPin(pin: string, salt: string, expectedHex: string): boolean {
  const derived = Buffer.from(hashPin(pin, salt), 'hex');
  const expected = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

function sanitizeFilenameSegment(raw: string): string {
  return raw
    .replace(/[<>:"/\\|?*\x00-\x1F]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 90) || 'Recording';
}

function decodeXmlEntities(raw: string): string {
  return raw
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractXmlTag(block: string, tagName: string): string {
  const escaped = tagName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`<${escaped}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${escaped}>`, 'i');
  const m = block.match(re);
  return m ? decodeXmlEntities(m[1]) : '';
}

function extractXmlAttr(block: string, tagName: string, attrName: string): string {
  const escapedTag = tagName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const escapedAttr = attrName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(
    `<${escapedTag}[^>]*\\s${escapedAttr}=["']([^"']+)["'][^>]*>`,
    'i'
  );
  const m = block.match(re);
  return m ? m[1].trim() : '';
}

function parseItunesDuration(raw: string): number | undefined {
  if (!raw) return undefined;
  if (/^\d+$/.test(raw.trim())) return Number(raw.trim());
  const parts = raw.trim().split(':').map(Number);
  if (parts.some(Number.isNaN)) return undefined;
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return undefined;
}

async function fetchAndParsePodcastFeed(feedUrl: string, existingId?: string): Promise<StoredPodcastFeed> {
  const safeUrl = assertSafeExternalUrl(feedUrl, false);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  let xml = '';
  try {
    const res = await fetch(safeUrl.toString(), {
      signal: controller.signal,
      headers: {
        'User-Agent': 'OmniGrid/3.0 PodcastClient',
        Accept: 'application/rss+xml, application/xml, text/xml, */*',
      },
    });
    if (!res.ok) {
      throw new Error(`Feed returned HTTP ${res.status}`);
    }
    xml = await res.text();
  } finally {
    clearTimeout(timer);
  }

  const channelMatch = xml.match(/<channel\b[^>]*>([\s\S]*?)<\/channel>/i);
  const channelBody = channelMatch ? channelMatch[1] : xml;
  const headerPart = channelBody.split(/<item\b/i)[0] || channelBody;

  const title = extractXmlTag(headerPart, 'title') || safeUrl.hostname;
  const author =
    extractXmlTag(headerPart, 'itunes:author') ||
    extractXmlTag(headerPart, 'author') ||
    safeUrl.hostname;
  const description = extractXmlTag(headerPart, 'description').slice(0, 500);
  const artworkUrl =
    extractXmlAttr(headerPart, 'itunes:image', 'href') ||
    extractXmlTag(headerPart, 'url') ||
    undefined;

  const itemMatches = channelBody.match(/<item\b[^>]*>[\s\S]*?<\/item>/gi) || [];
  const episodes: StoredPodcastEpisode[] = [];
  for (const itemXml of itemMatches.slice(0, 60)) {
    const audioUrl = extractXmlAttr(itemXml, 'enclosure', 'url');
    if (!audioUrl || !/^https?:\/\//i.test(audioUrl)) continue;
    const epTitle = extractXmlTag(itemXml, 'title') || 'Untitled Episode';
    const epDesc = extractXmlTag(itemXml, 'description').slice(0, 400);
    const pubDate = extractXmlTag(itemXml, 'pubDate');
    const durationSec = parseItunesDuration(extractXmlTag(itemXml, 'itunes:duration'));
    const epArtwork = extractXmlAttr(itemXml, 'itunes:image', 'href') || artworkUrl;
    const epId = crypto
      .createHash('sha1')
      .update(`${safeUrl.toString()}::${audioUrl}`)
      .digest('hex')
      .slice(0, 14);
    episodes.push({
      id: epId,
      title: epTitle,
      description: epDesc,
      audioUrl,
      pubDate,
      durationSec,
      artworkUrl: epArtwork,
    });
  }

  if (episodes.length === 0) {
    throw new Error('No playable audio <enclosure> episodes were found in this RSS feed.');
  }

  const feedId =
    existingId ||
    `pod_${crypto.createHash('sha1').update(safeUrl.toString()).digest('hex').slice(0, 12)}`;

  return {
    id: feedId,
    title,
    author,
    description,
    feedUrl: safeUrl.toString(),
    artworkUrl,
    episodes,
    updatedAt: Date.now(),
  };
}

function getAllLibraryRootEntries(config: any): Array<{ library: string; path: string }> {
  const out: Array<{ library: string; path: string }> = [];
  const pushDirs = (library: string, single?: string, multi?: string[]) => {
    const list =
      Array.isArray(multi) && multi.length > 0
        ? multi
        : single
        ? single
            .split(/[\n,;]+/)
            .map((s) => s.trim())
            .filter(Boolean)
        : [];
    for (const dir of list) {
      const resolved = path.resolve(dir);
      if (!out.some((x) => x.path === resolved)) {
        out.push({ library, path: resolved });
      }
    }
  };
  pushDirs('movies', config.moviesDir, config.moviesDirs);
  pushDirs('tv', config.tvDir, config.tvDirs);
  pushDirs('youtube', config.youtubeDir, config.youtubeDirs);
  pushDirs('gallery', config.galleryDir, config.galleryDirs);
  pushDirs('music', config.musicDir, config.musicDirs);
  pushDirs('comics', config.comicsDir, config.comicsDirs);
  pushDirs('books', config.booksDir, config.booksDirs);
  pushDirs('audiobooks', config.audiobooksDir, config.audiobooksDirs);
  return out;
}

function isRealPathInsideRoots(candidatePath: string, rootPaths: string[]): boolean {
  try {
    const resolved = fs.realpathSync(path.resolve(candidatePath));
    for (const root of rootPaths) {
      if (!fs.existsSync(root)) continue;
      const realRoot = fs.realpathSync(path.resolve(root));
      if (resolved === realRoot) return false; // Never delete library root itself
      if (resolved.startsWith(realRoot + path.sep)) return true;
    }
  } catch {
    return false;
  }
  return false;
}

function stripPublicProfile(p: StoredProfile) {
  return {
    id: p.id,
    name: p.name,
    avatarColor: p.avatarColor,
    avatarEmoji: p.avatarEmoji,
    hasPin: Boolean(p.pinHash && p.pinSalt),
    kidSafe: p.kidSafe,
    allowedLibraries: p.allowedLibraries,
    createdAt: p.createdAt,
  };
}

export function registerOmniGridFeatureRoutes(ctx: FeatureRoutesContext) {
  const {
    app,
    DATA_DIR,
    writeJsonAtomic,
    loadServerConfig,
    resolveBinaryPath,
    scanAllServerLibraries,
    organizeShortsIntoGallery,
    ensureServerIndexPopulated,
    serverFileIndex,
  } = ctx;

  const EXTRA_STATE_PATH = path.join(DATA_DIR, 'omnigrid-extra.json');
  const EXTRA_STATE_BACKUP = path.join(DATA_DIR, 'omnigrid-extra.json.bak');

  function loadExtraState(): ExtraStateFile {
    const defaultProfile: StoredProfile = {
      id: 'default',
      name: 'Primary',
      avatarColor: '#2563EB',
      avatarEmoji: '🎬',
      kidSafe: false,
      allowedLibraries: [],
      createdAt: Date.now(),
    };
    const fallback: ExtraStateFile = {
      profiles: [defaultProfile],
      profileStates: {},
      autoWatch: {
        enabled: true,
        intervalMinutes: 15,
        autoOrganizeShorts: true,
        explicitlyDisabled: false,
        lastRunAt: null,
        lastSummary: 'Auto-rescan scheduled every 15m',
      },
      collections: [],
      podcasts: [],
      dvrRecordings: [],
    };
    try {
      const target = fs.existsSync(EXTRA_STATE_PATH)
        ? EXTRA_STATE_PATH
        : fs.existsSync(EXTRA_STATE_BACKUP)
        ? EXTRA_STATE_BACKUP
        : null;
      if (!target) {
        writeJsonAtomic(EXTRA_STATE_PATH, fallback, EXTRA_STATE_BACKUP);
        return fallback;
      }
      const parsed = JSON.parse(fs.readFileSync(target, 'utf8')) as Partial<ExtraStateFile>;
      const mergedAutoWatch: StoredAutoWatchConfig = {
        ...fallback.autoWatch,
        ...(parsed.autoWatch || {}),
      };
      if (!parsed.autoWatch?.explicitlyDisabled) {
        mergedAutoWatch.enabled = true;
      }
      if (
        !Number.isFinite(mergedAutoWatch.intervalMinutes) ||
        mergedAutoWatch.intervalMinutes < 5 ||
        mergedAutoWatch.intervalMinutes > 60
      ) {
        mergedAutoWatch.intervalMinutes = 15;
      }
      return {
        profiles:
          Array.isArray(parsed.profiles) && parsed.profiles.length > 0
            ? parsed.profiles
            : fallback.profiles,
        profileStates: parsed.profileStates || {},
        autoWatch: mergedAutoWatch,
        collections: Array.isArray(parsed.collections) ? parsed.collections : [],
        podcasts: Array.isArray(parsed.podcasts) ? parsed.podcasts : [],
        dvrRecordings: Array.isArray(parsed.dvrRecordings) ? parsed.dvrRecordings : [],
      };
    } catch {
      return fallback;
    }
  }

  let extraState: ExtraStateFile = loadExtraState();
  function saveExtraState() {
    try {
      writeJsonAtomic(EXTRA_STATE_PATH, extraState, EXTRA_STATE_BACKUP);
    } catch (err) {
      console.error('[OmniGrid] Failed writing omnigrid-extra.json:', err);
    }
  }

  // --- Global Real-Time SSE Broadcast Channel ---
  const globalSseClients = new Set<Response>();
  function broadcastGlobalEvent(eventName: string, payload: unknown) {
    const msg = `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
    for (const client of globalSseClients) {
      try {
        client.write(msg);
      } catch {
        globalSseClients.delete(client);
      }
    }
  }

  app.get('/api/server/events', (req: Request, res: Response) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();
    res.write(`event: connected\ndata: ${JSON.stringify({ ts: Date.now() })}\n\n`);
    globalSseClients.add(res);
    const keepAlive = setInterval(() => {
      try {
        res.write(': keepalive\n\n');
      } catch {
        clearInterval(keepAlive);
        globalSseClients.delete(res);
      }
    }, 25000);
    req.on('close', () => {
      clearInterval(keepAlive);
      globalSseClients.delete(res);
    });
  });

  // ============================================================================
  // 1. MULTI-USER PROFILES & PER-PROFILE WATCH STATES
  // ============================================================================
  app.get('/api/server/profiles', (_req: Request, res: Response) => {
    res.json({ profiles: extraState.profiles.map(stripPublicProfile) });
  });

  app.post('/api/server/profiles', (req: Request, res: Response) => {
    const body = (req.body || {}) as {
      name?: string;
      avatarColor?: string;
      avatarEmoji?: string;
      pin?: string;
      kidSafe?: boolean;
      allowedLibraries?: string[];
    };
    const name = String(body.name || '').trim().slice(0, 40);
    if (!name) {
      res.status(400).json({ error: 'Profile name is required.' });
      return;
    }
    const id = `prof_${crypto.randomBytes(5).toString('hex')}`;
    const rawPin = String(body.pin || '').trim();
    const salt = rawPin ? crypto.randomBytes(16).toString('hex') : undefined;
    const pinHash = rawPin && salt ? hashPin(rawPin, salt) : undefined;
    const created: StoredProfile = {
      id,
      name,
      avatarColor: String(body.avatarColor || '#2563EB').slice(0, 20),
      avatarEmoji: body.avatarEmoji ? String(body.avatarEmoji).slice(0, 6) : undefined,
      pinSalt: salt,
      pinHash,
      kidSafe: Boolean(body.kidSafe),
      allowedLibraries: Array.isArray(body.allowedLibraries)
        ? body.allowedLibraries.map(String)
        : [],
      createdAt: Date.now(),
    };
    extraState.profiles.push(created);
    saveExtraState();
    res.json({ ok: true, profile: stripPublicProfile(created) });
  });

  app.post('/api/server/profiles/:id/verify-pin', (req: Request, res: Response) => {
    const profile = extraState.profiles.find((p) => p.id === req.params.id);
    if (!profile) {
      res.status(404).json({ error: 'Profile not found.' });
      return;
    }
    if (!profile.pinHash || !profile.pinSalt) {
      res.json({ valid: true });
      return;
    }
    const pin = String((req.body as { pin?: string })?.pin || '').trim();
    res.json({ valid: verifyPin(pin, profile.pinSalt, profile.pinHash) });
  });

  app.delete('/api/server/profiles/:id', (req: Request, res: Response) => {
    if (req.params.id === 'default' || extraState.profiles.length <= 1) {
      res.status(400).json({ error: 'Cannot delete the primary profile.' });
      return;
    }
    extraState.profiles = extraState.profiles.filter((p) => p.id !== req.params.id);
    delete extraState.profileStates[req.params.id];
    saveExtraState();
    res.json({ ok: true });
  });

  app.get('/api/server/profiles/:id/state', (req: Request, res: Response) => {
    const id = String(req.params.id || 'default');
    const existing = extraState.profileStates[id] || {
      profileId: id,
      progressMap: {},
      readingProgressMap: {},
      favorites: [],
      updatedAt: Date.now(),
    };
    res.json({ state: existing });
  });

  app.put('/api/server/profiles/:id/state', (req: Request, res: Response) => {
    const id = String(req.params.id || 'default');
    const prev = extraState.profileStates[id] || {
      profileId: id,
      progressMap: {},
      readingProgressMap: {},
      favorites: [],
      updatedAt: Date.now(),
    };
    const body = (req.body || {}) as Partial<StoredProfileState>;
    const next: StoredProfileState = {
      profileId: id,
      progressMap: body.progressMap ? body.progressMap : prev.progressMap,
      readingProgressMap: body.readingProgressMap ? body.readingProgressMap : prev.readingProgressMap,
      favorites: Array.isArray(body.favorites) ? body.favorites : prev.favorites,
      updatedAt: Date.now(),
    };
    extraState.profileStates[id] = next;
    saveExtraState();
    res.json({ state: next });
  });

  // ============================================================================
  // 2. AUTO-WATCH & AUTO-ORGANIZE SCHEDULER
  // ============================================================================
  let knownFileIds = new Set<string>();
  let autoWatchTimer: NodeJS.Timeout | null = null;
  let isAutoWatchRunning = false;

  async function runAutoWatchCycle(): Promise<{
    movedShorts: number;
    newFilesCount: number;
    summary: string;
  }> {
    if (isAutoWatchRunning) {
      return { movedShorts: 0, newFilesCount: 0, summary: 'Scan already in progress' };
    }
    isAutoWatchRunning = true;
    try {
      const config = loadServerConfig();
      let movedShorts = 0;
      if (extraState.autoWatch.autoOrganizeShorts && (config.galleryDir || (config.galleryDirs && config.galleryDirs.length > 0))) {
        try {
          const org = await organizeShortsIntoGallery(config);
          movedShorts = org.movedCount;
        } catch {
          // Non-fatal
        }
      }
      const beforeIds = new Set(knownFileIds);
      await scanAllServerLibraries(config);
      const currentIds = new Set(serverFileIndex.keys());
      let newFilesCount = 0;
      if (beforeIds.size > 0) {
        for (const id of currentIds) {
          if (!beforeIds.has(id)) newFilesCount++;
        }
      }
      knownFileIds = currentIds;
      const summary = `Scanned ${currentIds.size} files${newFilesCount > 0 ? `, ${newFilesCount} new` : ''}${movedShorts > 0 ? `, moved ${movedShorts} Shorts` : ''}.`;
      extraState.autoWatch.lastRunAt = Date.now();
      extraState.autoWatch.lastSummary = summary;
      saveExtraState();
      if (newFilesCount > 0 || movedShorts > 0) {
        broadcastGlobalEvent('library:updated', {
          newFilesCount,
          movedShorts,
          summary,
          ts: Date.now(),
        });
      }
      return { movedShorts, newFilesCount, summary };
    } finally {
      isAutoWatchRunning = false;
    }
  }

  function resetAutoWatchTimer() {
    if (autoWatchTimer) {
      clearInterval(autoWatchTimer);
      autoWatchTimer = null;
    }
    if (extraState.autoWatch.enabled) {
      const mins = Math.max(1, Math.min(240, extraState.autoWatch.intervalMinutes || 15));
      const ms = mins * 60 * 1000;
      autoWatchTimer = setInterval(() => {
        runAutoWatchCycle().catch(() => {});
      }, ms);
      autoWatchTimer.unref();
    }
  }
  resetAutoWatchTimer();
  if (extraState.autoWatch.enabled) {
    const startupTimer = setTimeout(() => {
      runAutoWatchCycle().catch(() => {});
    }, 10000);
    startupTimer.unref();
  }

  app.get('/api/server/auto-watch', (_req: Request, res: Response) => {
    res.json({ config: extraState.autoWatch });
  });

  app.post('/api/server/auto-watch', (req: Request, res: Response) => {
    const body = (req.body || {}) as Partial<StoredAutoWatchConfig>;
    if (typeof body.enabled === 'boolean') {
      extraState.autoWatch.enabled = body.enabled;
      extraState.autoWatch.explicitlyDisabled = !body.enabled;
    }
    if (typeof body.intervalMinutes === 'number' && Number.isFinite(body.intervalMinutes)) {
      extraState.autoWatch.intervalMinutes = Math.max(1, Math.min(240, Math.round(body.intervalMinutes)));
    }
    if (typeof body.autoOrganizeShorts === 'boolean') {
      extraState.autoWatch.autoOrganizeShorts = body.autoOrganizeShorts;
    }
    saveExtraState();
    resetAutoWatchTimer();
    res.json({ config: extraState.autoWatch });
  });

  app.post('/api/server/auto-watch/run', async (_req: Request, res: Response) => {
    const result = await runAutoWatchCycle();
    res.json({
      ok: true,
      config: extraState.autoWatch,
      movedShorts: result.movedShorts,
      newFilesCount: result.newFilesCount,
    });
  });

  // ============================================================================
  // 3. EMBEDDED SUBTITLE STREAM EXTRACTOR & REMOTE SUBTITLE SEARCH / DOWNLOAD
  // ============================================================================
  app.get('/api/server/subtitle-track', async (req: Request, res: Response) => {
    await ensureServerIndexPopulated();
    const id = String(req.query.id || '').trim();
    const streamIdx = Number(req.query.stream);
    if (!id || !Number.isInteger(streamIdx) || streamIdx < 0) {
      res.status(400).json({ error: 'Valid id and stream index are required.' });
      return;
    }
    const entry = serverFileIndex.get(id);
    if (!entry || !fs.existsSync(entry.filePath)) {
      res.status(404).end();
      return;
    }
    const config = loadServerConfig();
    const ffmpeg = await resolveBinaryPath(config.transcoding?.ffmpegPath || '', 'ffmpeg');
    if (!ffmpeg.path) {
      res.status(503).json({ error: 'FFmpeg unavailable.' });
      return;
    }

    res.setHeader('Content-Type', 'text/vtt; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    const proc = spawn(
      ffmpeg.path,
      ['-hide_banner', '-loglevel', 'error', '-i', entry.filePath, '-map', `0:${streamIdx}`, '-f', 'webvtt', 'pipe:1'],
      { shell: false }
    );
    req.on('close', () => {
      try {
        if (!proc.killed) proc.kill('SIGKILL');
      } catch {
        // Ignore
      }
    });
    proc.stdout.pipe(res);
  });

  app.get('/api/server/subtitles/search', async (req: Request, res: Response) => {
    const query = String(req.query.q || '').trim();
    const lang = String(req.query.lang || 'en').trim().toLowerCase() || 'en';
    if (!query) {
      res.json({ results: [] });
      return;
    }

    const config = loadServerConfig();
    const plugins = Array.isArray(config.plugins) ? config.plugins : [];
    const osPlugin = plugins.find((p: any) => p.id === 'opensubtitles');
    const apiKey = osPlugin?.apiKey?.trim() || (process.env.OPENSUBTITLES_API_KEY || '').trim();

    const results: Array<{
      id: string;
      title: string;
      language: string;
      format: 'srt' | 'vtt';
      downloadUrl: string;
      provider: string;
      downloads?: number;
    }> = [];

    // 1. Query OpenSubtitles REST v1 if an API key is configured
    if (apiKey) {
      try {
        const osRes = await fetch(
          `https://api.opensubtitles.com/api/v1/subtitles?query=${encodeURIComponent(query)}&languages=${encodeURIComponent(lang)}`,
          {
            headers: {
              'Api-Key': apiKey,
              'User-Agent': 'OmniGrid v3.0',
              Accept: 'application/json',
            },
          }
        );
        if (osRes.ok) {
          const data = (await osRes.json()) as {
            data?: Array<{
              id: string;
              attributes?: {
                release?: string;
                language?: string;
                download_count?: number;
                files?: Array<{ file_id?: number; file_name?: string }>;
              };
            }>;
          };
          for (const row of (data.data || []).slice(0, 12)) {
            const fId = row.attributes?.files?.[0]?.file_id;
            if (!fId) continue;
            // Request temporary download URL via OpenSubtitles download endpoint on demand? We store file_id marker
            results.push({
              id: `os_${row.id}_${fId}`,
              title: row.attributes?.release || row.attributes?.files?.[0]?.file_name || query,
              language: row.attributes?.language || lang,
              format: 'srt',
              downloadUrl: `https://api.opensubtitles.com/api/v1/download?file_id=${fId}`,
              provider: 'OpenSubtitles',
              downloads: row.attributes?.download_count,
            });
          }
        }
      } catch {
        // Fallback below
      }
    }

    // 2. Fallback: zero-key public OpenSubtitles legacy community search XML/JSON mirror
    if (results.length === 0) {
      try {
        const legacyLang = lang === 'en' ? 'eng' : lang === 'es' ? 'spa' : lang === 'fr' ? 'fre' : lang === 'ja' ? 'jpn' : 'eng';
        const url = `https://rest.opensubtitles.org/search/query-${encodeURIComponent(query)}/sublanguageid-${encodeURIComponent(legacyLang)}`;
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 7000);
        const r = await fetch(url, {
          signal: controller.signal,
          headers: { 'User-Agent': 'TemporaryUserAgent' },
        });
        clearTimeout(timer);
        if (r.ok) {
          const items = (await r.json()) as Array<{
            IDSubtitleFile?: string;
            MovieReleaseName?: string;
            SubFileName?: string;
            SubFormat?: string;
            ISO639?: string;
            SubDownloadsCnt?: string;
            SubDownloadLink?: string;
          }>;
          if (Array.isArray(items)) {
            for (const item of items.slice(0, 12)) {
              const dl = item.SubDownloadLink;
              if (!dl || !/^https?:\/\//i.test(dl)) continue;
              // OpenSubtitles legacy SubDownloadLink ends with .gz; strip .gz or convert path to direct .srt if desired, or handle .gz in /download!
              results.push({
                id: `osleg_${item.IDSubtitleFile || Math.random()}`,
                title: item.MovieReleaseName || item.SubFileName || query,
                language: item.ISO639 || lang,
                format: item.SubFormat?.toLowerCase() === 'vtt' ? 'vtt' : 'srt',
                downloadUrl: dl,
                provider: 'OpenSubtitles Community',
                downloads: Number(item.SubDownloadsCnt || 0) || undefined,
              });
            }
          }
        }
      } catch {
        // Ignore network failure
      }
    }

    res.json({ results });
  });

  app.post('/api/server/subtitles/download', async (req: Request, res: Response) => {
    await ensureServerIndexPopulated();
    const body = (req.body || {}) as {
      mediaId?: string;
      downloadUrl?: string;
      format?: 'srt' | 'vtt';
      language?: string;
    };
    const mediaId = String(body.mediaId || '').trim();
    const rawUrl = String(body.downloadUrl || '').trim();
    const entry = serverFileIndex.get(mediaId);
    if (!entry || !fs.existsSync(entry.filePath)) {
      res.status(404).json({ error: 'Target video file was not found in server library.' });
      return;
    }

    let safeUrl: URL;
    try {
      safeUrl = assertSafeExternalUrl(rawUrl, false);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid subtitle URL.' });
      return;
    }

    try {
      const config = loadServerConfig();
      const plugins = Array.isArray(config.plugins) ? config.plugins : [];
      const osPlugin = plugins.find((p: any) => p.id === 'opensubtitles');
      const apiKey = osPlugin?.apiKey?.trim() || (process.env.OPENSUBTITLES_API_KEY || '').trim();

      let targetFetchUrl = safeUrl.toString();
      if (safeUrl.hostname === 'api.opensubtitles.com' && safeUrl.pathname.endsWith('/download')) {
        const fileId = Number(safeUrl.searchParams.get('file_id'));
        const dlMetaRes = await fetch('https://api.opensubtitles.com/api/v1/download', {
          method: 'POST',
          headers: {
            'Api-Key': apiKey,
            'Content-Type': 'application/json',
            'User-Agent': 'OmniGrid v3.0',
          },
          body: JSON.stringify({ file_id: fileId }),
        });
        if (!dlMetaRes.ok) {
          res.status(502).json({ error: 'OpenSubtitles denied download token.' });
          return;
        }
        const dlMeta = (await dlMetaRes.json()) as { link?: string };
        if (!dlMeta.link) {
          res.status(502).json({ error: 'OpenSubtitles did not return a subtitle file URL.' });
          return;
        }
        targetFetchUrl = assertSafeExternalUrl(dlMeta.link, false).toString();
      }

      const subRes = await fetch(targetFetchUrl, {
        headers: { 'User-Agent': 'OmniGrid/3.0' },
      });
      if (!subRes.ok) {
        res.status(502).json({ error: `Failed fetching subtitle (${subRes.status}).` });
        return;
      }

      const arrayBuf = await subRes.arrayBuffer();
      let buf = Buffer.from(arrayBuf);
      // Automatically gunzip if OpenSubtitles legacy returned a .gz stream (magic 1f 8b)
      if (buf.length >= 2 && buf[0] === 0x1f && buf[1] === 0x8b) {
        const zlib = await import('zlib');
        buf = zlib.gunzipSync(buf);
      }

      const ext = body.format === 'vtt' ? '.vtt' : '.srt';
      const parentDir = path.resolve(path.dirname(entry.filePath));
      const baseName = path.basename(entry.filePath, path.extname(entry.filePath));
      const destPath = path.resolve(parentDir, `${baseName}${ext}`);
      if (!destPath.startsWith(parentDir + path.sep)) {
        res.status(400).json({ error: 'Unsafe destination path.' });
        return;
      }

      fs.writeFileSync(destPath, buf);
      entry.subtitlePath = destPath;
      const subtitleUrl = `/api/server/subtitle?id=${encodeURIComponent(entry.id)}`;
      res.json({ ok: true, subtitleUrl, savedPath: destPath });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Subtitle download error.' });
    }
  });

  // ============================================================================
  // 4. LIVE TV DVR / SCHEDULED RECORDING
  // ============================================================================
  const activeDvrProcesses = new Map<string, ReturnType<typeof spawn>>();
  const scheduledDvrTimers = new Map<string, NodeJS.Timeout>();

  function resolveDvrOutputDir(): string {
    const cfg = loadServerConfig();
    const candidates = [
      ...(Array.isArray(cfg.tvDirs) ? cfg.tvDirs : []),
      cfg.tvDir,
      ...(Array.isArray(cfg.moviesDirs) ? cfg.moviesDirs : []),
      cfg.moviesDir,
      path.join(DATA_DIR, 'dvr'),
    ]
      .map((s) => String(s || '').trim())
      .filter(Boolean);
    const chosen = path.resolve(candidates[0]);
    fs.mkdirSync(chosen, { recursive: true });
    return chosen;
  }

  async function startDvrCapture(job: StoredDvrRecording) {
    if (job.status === 'cancelled' || job.status === 'completed') return;
    const cfg = loadServerConfig();
    const ffmpeg = await resolveBinaryPath(cfg.transcoding?.ffmpegPath || '', 'ffmpeg');
    if (!ffmpeg.path) {
      job.status = 'failed';
      job.error = 'FFmpeg is not available on the server.';
      saveExtraState();
      return;
    }

    const durationSec = Math.max(30, Math.round((job.endMs - Date.now()) / 1000));
    const outRoot = resolveDvrOutputDir();
    const dvrDir = path.join(outRoot, 'Live TV DVR');
    fs.mkdirSync(dvrDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 16);
    const outFile = path.join(dvrDir, `${sanitizeFilenameSegment(job.title)} (${stamp}).mp4`);

    job.status = 'recording';
    job.outputPath = outFile;
    saveExtraState();
    broadcastGlobalEvent('dvr:updated', job);

    const args = [
      '-hide_banner',
      '-loglevel',
      'error',
      '-y',
      '-i',
      job.streamUrl,
      '-t',
      String(durationSec),
      '-c',
      'copy',
      '-bsf:a',
      'aac_adtstoasc',
      '-movflags',
      '+faststart',
      outFile,
    ];

    const proc = spawn(ffmpeg.path, args, { shell: false });
    activeDvrProcesses.set(job.id, proc);

    proc.on('exit', async (code) => {
      activeDvrProcesses.delete(job.id);
      if (job.status === 'cancelled') {
        saveExtraState();
        return;
      }
      if (fs.existsSync(outFile) && fs.statSync(outFile).size > 1024) {
        job.status = 'completed';
        job.fileSizeBytes = fs.statSync(outFile).size;
        try {
          await scanAllServerLibraries(loadServerConfig());
        } catch {
          // Ignore
        }
        broadcastGlobalEvent('dvr:completed', job);
      } else {
        job.status = 'failed';
        job.error = `FFmpeg exited with code ${code ?? 'unknown'}.`;
        broadcastGlobalEvent('dvr:updated', job);
      }
      saveExtraState();
    });

    proc.on('error', (err) => {
      activeDvrProcesses.delete(job.id);
      job.status = 'failed';
      job.error = err.message;
      saveExtraState();
      broadcastGlobalEvent('dvr:updated', job);
    });
  }

  // Re-arm future scheduled DVR recordings on server boot (mark interrupted recordings failed)
  for (const job of extraState.dvrRecordings) {
    if (job.status === 'recording') {
      job.status = 'failed';
      job.error = 'Interrupted by server restart.';
    } else if (job.status === 'scheduled') {
      const delay = job.startMs - Date.now();
      if (delay <= 5000 && job.endMs > Date.now() + 30000) {
        startDvrCapture(job).catch(() => {});
      } else if (delay > 5000) {
        const timer = setTimeout(() => {
          scheduledDvrTimers.delete(job.id);
          startDvrCapture(job).catch(() => {});
        }, delay);
        timer.unref();
        scheduledDvrTimers.set(job.id, timer);
      } else {
        job.status = 'failed';
        job.error = 'Scheduled start window passed while server was offline.';
      }
    }
  }
  saveExtraState();

  app.get('/api/server/dvr', (_req: Request, res: Response) => {
    res.json({
      recordings: [...extraState.dvrRecordings].sort((a, b) => b.createdAt - a.createdAt),
    });
  });

  app.post('/api/server/dvr', (req: Request, res: Response) => {
    const body = (req.body || {}) as {
      channelId?: string;
      channelName?: string;
      streamUrl?: string;
      title?: string;
      startMs?: number;
      durationMin?: number;
    };
    const streamUrl = String(body.streamUrl || '').trim();
    try {
      // Allow LAN tuners (e.g., HDHomeRun) while blocking cloud metadata IPs
      assertSafeExternalUrl(streamUrl, true);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid stream URL.' });
      return;
    }

    const durationMin = Math.max(1, Math.min(360, Number(body.durationMin || 30)));
    const startMs = body.startMs && Number(body.startMs) > Date.now() + 5000 ? Number(body.startMs) : Date.now();
    const endMs = startMs + durationMin * 60 * 1000;

    const recording: StoredDvrRecording = {
      id: `dvr_${crypto.randomBytes(5).toString('hex')}`,
      channelId: String(body.channelId || 'channel'),
      channelName: String(body.channelName || 'Live Channel'),
      streamUrl,
      title: String(body.title || body.channelName || 'Live Recording').trim(),
      startMs,
      endMs,
      status: startMs <= Date.now() + 4000 ? 'recording' : 'scheduled',
      createdAt: Date.now(),
    };

    extraState.dvrRecordings.unshift(recording);
    saveExtraState();

    const delay = startMs - Date.now();
    if (delay <= 4000) {
      startDvrCapture(recording).catch(() => {});
    } else {
      const timer = setTimeout(() => {
        scheduledDvrTimers.delete(recording.id);
        startDvrCapture(recording).catch(() => {});
      }, delay);
      timer.unref();
      scheduledDvrTimers.set(recording.id, timer);
    }

    res.json({ ok: true, recording });
  });

  app.delete('/api/server/dvr/:id', (req: Request, res: Response) => {
    const id = String(req.params.id || '');
    const job = extraState.dvrRecordings.find((d) => d.id === id);
    if (!job) {
      res.status(404).json({ error: 'DVR job not found.' });
      return;
    }
    const timer = scheduledDvrTimers.get(id);
    if (timer) {
      clearTimeout(timer);
      scheduledDvrTimers.delete(id);
    }
    const proc = activeDvrProcesses.get(id);
    if (proc) {
      job.status = 'cancelled';
      try {
        proc.kill('SIGTERM');
      } catch {
        // Ignore
      }
      activeDvrProcesses.delete(id);
    }
    extraState.dvrRecordings = extraState.dvrRecordings.filter((d) => d.id !== id);
    saveExtraState();
    res.json({ ok: true });
  });

  // ============================================================================
  // 6. WATCH-TOGETHER SYNC ROOMS (Server-Authoritative HTTP + SSE)
  // ============================================================================
  interface LiveRoomRecord {
    roomId: string;
    hostName: string;
    mediaId: string;
    mediaTitle: string;
    positionSec: number;
    paused: boolean;
    playbackRate: number;
    updatedAt: number;
    participants: Array<{ clientId: string; name: string; joinedAt: number }>;
    chatMessages: Array<{ id: string; sender: string; text: string; sentAt: number }>;
    reactions: Array<{ id: string; sender: string; emoji: string; sentAt: number }>;
    clients: Set<Response>;
  }
  const watchRooms = new Map<string, LiveRoomRecord>();

  function serializeRoom(room: LiveRoomRecord) {
    return {
      roomId: room.roomId,
      hostName: room.hostName,
      mediaId: room.mediaId,
      mediaTitle: room.mediaTitle,
      positionSec: room.positionSec,
      paused: room.paused,
      playbackRate: room.playbackRate,
      updatedAt: room.updatedAt,
      participants: room.participants,
      chatMessages: room.chatMessages.slice(-40),
    };
  }

  function broadcastRoomState(room: LiveRoomRecord) {
    const payload = `event: sync\ndata: ${JSON.stringify(serializeRoom(room))}\n\n`;
    for (const c of room.clients) {
      try {
        c.write(payload);
      } catch {
        room.clients.delete(c);
      }
    }
  }

  function broadcastRoomEvent(room: LiveRoomRecord, eventName: string, data: unknown) {
    const payload = `event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const c of room.clients) {
      try {
        c.write(payload);
      } catch {
        room.clients.delete(c);
      }
    }
  }

  app.post('/api/watch-party', (req: Request, res: Response) => {
    const body = (req.body || {}) as {
      hostName?: string;
      mediaId?: string;
      mediaTitle?: string;
      positionSec?: number;
      paused?: boolean;
    };
    const roomId = crypto.randomBytes(3).toString('hex').toUpperCase();
    const room: LiveRoomRecord = {
      roomId,
      hostName: String(body.hostName || 'Host').slice(0, 32),
      mediaId: String(body.mediaId || ''),
      mediaTitle: String(body.mediaTitle || 'Watch Party'),
      positionSec: Number(body.positionSec || 0) || 0,
      paused: Boolean(body.paused),
      playbackRate: 1,
      updatedAt: Date.now(),
      participants: [],
      chatMessages: [],
      reactions: [],
      clients: new Set(),
    };
    watchRooms.set(roomId, room);
    res.json({ room: serializeRoom(room) });
  });

  app.get('/api/watch-party/:roomId', (req: Request, res: Response) => {
    const room = watchRooms.get(String(req.params.roomId || '').toUpperCase());
    if (!room) {
      res.status(404).json({ error: 'Watch Party room not found.' });
      return;
    }
    res.json({ room: serializeRoom(room) });
  });

  app.get('/api/watch-party/:roomId/events', (req: Request, res: Response) => {
    const room = watchRooms.get(String(req.params.roomId || '').toUpperCase());
    if (!room) {
      res.status(404).end();
      return;
    }
    const clientId = String(req.query.clientId || crypto.randomBytes(4).toString('hex'));
    const name = String(req.query.name || 'Guest').slice(0, 32);

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    if (!room.participants.some((p) => p.clientId === clientId)) {
      room.participants.push({ clientId, name, joinedAt: Date.now() });
    }
    room.clients.add(res);
    res.write(`event: sync\ndata: ${JSON.stringify(serializeRoom(room))}\n\n`);
    broadcastRoomState(room);

    const ping = setInterval(() => {
      try {
        res.write(': ping\n\n');
      } catch {
        clearInterval(ping);
      }
    }, 20000);

    req.on('close', () => {
      clearInterval(ping);
      room.clients.delete(res);
      room.participants = room.participants.filter((p) => p.clientId !== clientId);
      broadcastRoomState(room);
      if (room.clients.size === 0 && Date.now() - room.updatedAt > 60 * 60 * 1000) {
        watchRooms.delete(room.roomId);
      }
    });
  });

  app.post('/api/watch-party/:roomId/sync', (req: Request, res: Response) => {
    const room = watchRooms.get(String(req.params.roomId || '').toUpperCase());
    if (!room) {
      res.status(404).json({ error: 'Watch Party room not found.' });
      return;
    }
    const body = (req.body || {}) as {
      clientId?: string;
      name?: string;
      positionSec?: number;
      paused?: boolean;
      playbackRate?: number;
      mediaId?: string;
      mediaTitle?: string;
    };
    if (body.clientId && !room.participants.some((p) => p.clientId === body.clientId)) {
      room.participants.push({
        clientId: body.clientId,
        name: String(body.name || 'Guest').slice(0, 32),
        joinedAt: Date.now(),
      });
    }
    if (typeof body.positionSec === 'number' && Number.isFinite(body.positionSec)) {
      room.positionSec = Math.max(0, body.positionSec);
    }
    if (typeof body.paused === 'boolean') room.paused = body.paused;
    if (typeof body.playbackRate === 'number' && body.playbackRate > 0) {
      room.playbackRate = body.playbackRate;
    }
    if (body.mediaId) room.mediaId = String(body.mediaId);
    if (body.mediaTitle) room.mediaTitle = String(body.mediaTitle);
    room.updatedAt = Date.now();
    broadcastRoomState(room);
    res.json({ room: serializeRoom(room) });
  });

  app.post('/api/watch-party/:roomId/chat', (req: Request, res: Response) => {
    const room = watchRooms.get(String(req.params.roomId || '').toUpperCase());
    if (!room) {
      res.status(404).json({ error: 'Watch Party room not found.' });
      return;
    }
    const body = (req.body || {}) as { sender?: string; text?: string };
    const text = String(body.text || '').trim().slice(0, 300);
    if (!text) {
      res.status(400).json({ error: 'Message text required.' });
      return;
    }
    const msg = {
      id: `wp_${crypto.randomBytes(4).toString('hex')}`,
      sender: String(body.sender || 'Guest').trim().slice(0, 32) || 'Guest',
      text,
      sentAt: Date.now(),
    };
    room.chatMessages.push(msg);
    if (room.chatMessages.length > 100) room.chatMessages = room.chatMessages.slice(-100);
    room.updatedAt = Date.now();
    broadcastRoomEvent(room, 'chat', msg);
    res.json({ message: msg });
  });

  app.post('/api/watch-party/:roomId/react', (req: Request, res: Response) => {
    const room = watchRooms.get(String(req.params.roomId || '').toUpperCase());
    if (!room) {
      res.status(404).json({ error: 'Watch Party room not found.' });
      return;
    }
    const body = (req.body || {}) as { sender?: string; emoji?: string };
    const emoji = String(body.emoji || '🔥').trim().slice(0, 8) || '🔥';
    const reaction = {
      id: `rx_${crypto.randomBytes(4).toString('hex')}`,
      sender: String(body.sender || 'Guest').trim().slice(0, 32) || 'Guest',
      emoji,
      sentAt: Date.now(),
    };
    room.reactions.push(reaction);
    if (room.reactions.length > 50) room.reactions = room.reactions.slice(-50);
    room.updatedAt = Date.now();
    broadcastRoomEvent(room, 'reaction', reaction);
    res.json({ reaction });
  });

  // ============================================================================
  // 7. SMART COLLECTIONS & CUSTOM PLAYLISTS
  // ============================================================================
  app.get('/api/server/collections', (_req: Request, res: Response) => {
    res.json({ collections: extraState.collections });
  });

  app.post('/api/server/collections', (req: Request, res: Response) => {
    const body = (req.body || {}) as Partial<StoredCollection>;
    const name = String(body.name || '').trim().slice(0, 80);
    if (!name) {
      res.status(400).json({ error: 'Collection name is required.' });
      return;
    }
    const now = Date.now();
    if (body.id) {
      const existing = extraState.collections.find((c) => c.id === body.id);
      if (existing) {
        existing.name = name;
        existing.description = body.description !== undefined ? String(body.description) : existing.description;
        existing.kind = body.kind === 'smart' ? 'smart' : 'manual';
        existing.itemIds = Array.isArray(body.itemIds) ? body.itemIds.map(String) : existing.itemIds;
        existing.rules = Array.isArray(body.rules) ? body.rules : existing.rules;
        existing.artworkUrl = body.artworkUrl ?? existing.artworkUrl;
        existing.updatedAt = now;
        saveExtraState();
        res.json({ collections: extraState.collections });
        return;
      }
    }
    const created: StoredCollection = {
      id: `col_${crypto.randomBytes(5).toString('hex')}`,
      name,
      description: body.description ? String(body.description) : '',
      kind: body.kind === 'smart' ? 'smart' : 'manual',
      itemIds: Array.isArray(body.itemIds) ? body.itemIds.map(String) : [],
      rules: Array.isArray(body.rules) ? body.rules : [],
      artworkUrl: body.artworkUrl,
      createdAt: now,
      updatedAt: now,
    };
    extraState.collections.unshift(created);
    saveExtraState();
    res.json({ collections: extraState.collections });
  });

  app.delete('/api/server/collections/:id', (req: Request, res: Response) => {
    extraState.collections = extraState.collections.filter((c) => c.id !== req.params.id);
    saveExtraState();
    res.json({ collections: extraState.collections });
  });

  // ============================================================================
  // 10. PODCASTS & RSS AUDIO FEEDS
  // ============================================================================
  app.get('/api/server/podcasts', (_req: Request, res: Response) => {
    res.json({ feeds: extraState.podcasts });
  });

  app.post('/api/server/podcasts', async (req: Request, res: Response) => {
    const feedUrl = String((req.body as { feedUrl?: string })?.feedUrl || '').trim();
    if (!feedUrl) {
      res.status(400).json({ error: 'Podcast RSS feed URL is required.' });
      return;
    }
    try {
      const feed = await fetchAndParsePodcastFeed(feedUrl);
      extraState.podcasts = [
        feed,
        ...extraState.podcasts.filter((f) => f.id !== feed.id && f.feedUrl !== feed.feedUrl),
      ];
      saveExtraState();
      res.json({ feeds: extraState.podcasts });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Unable to subscribe to RSS feed.',
      });
    }
  });

  app.post('/api/server/podcasts/:id/refresh', async (req: Request, res: Response) => {
    const existing = extraState.podcasts.find((f) => f.id === req.params.id);
    if (!existing) {
      res.status(404).json({ error: 'Podcast not found.' });
      return;
    }
    try {
      const updated = await fetchAndParsePodcastFeed(existing.feedUrl, existing.id);
      extraState.podcasts = extraState.podcasts.map((f) => (f.id === existing.id ? updated : f));
      saveExtraState();
      res.json({ feeds: extraState.podcasts });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed refreshing RSS feed.',
      });
    }
  });

  app.delete('/api/server/podcasts/:id', (req: Request, res: Response) => {
    extraState.podcasts = extraState.podcasts.filter((f) => f.id !== req.params.id);
    saveExtraState();
    res.json({ feeds: extraState.podcasts });
  });

  // ============================================================================
  // 11. LIBRARY HEALTH, DUPLICATES & ORPHANED TEMP FILE CLEANER
  // ============================================================================
  app.get('/api/server/health-audit', async (_req: Request, res: Response) => {
    const config = loadServerConfig();
    await scanAllServerLibraries(config);

    const roots = getAllLibraryRootEntries(config);
    const totalFiles = serverFileIndex.size;
    let totalLibraryBytes = 0;
    let missingArtworkCount = 0;
    let missingSubtitlesCount = 0;

    // Group duplicates by normalized filename + sizeBytes AND exact same size (>1MB) within same media kind
    const dupMap = new Map<
      string,
      Array<{
        id: string;
        title: string;
        filePath: string;
        sourceLibrary: string;
        modifiedAt: string;
        sizeBytes: number;
      }>
    >();

    for (const entry of serverFileIndex.values()) {
      let entrySize = typeof entry.sizeBytes === 'number' ? entry.sizeBytes : 0;
      let entryModified = entry.modifiedAt || '';
      if (!entry.sizeBytes || !entryModified) {
        try {
          const st = fs.statSync(entry.filePath);
          entrySize = st.size;
          entryModified = st.mtime.toISOString();
        } catch {
          // File may no longer exist on disk
        }
      }
      const sourceLibrary = entry.libraryKey || entry.sourceLibrary || 'library';
      totalLibraryBytes += entrySize;
      if (!entry.artworkPath) missingArtworkCount++;
      if (['movies', 'tv'].includes(sourceLibrary) && !entry.subtitlePath) {
        missingSubtitlesCount++;
      }
      const normName = path
        .basename(entry.filePath, entry.extension)
        .toLowerCase()
        .replace(/[^a-z0-9]/g, '');
      const key = `${normName}::${entrySize}`;
      const list = dupMap.get(key) || [];
      list.push({
        id: entry.id,
        title: entry.title,
        filePath: entry.filePath,
        sourceLibrary,
        modifiedAt: entryModified,
        sizeBytes: entrySize,
      });
      dupMap.set(key, list);
    }

    const duplicateGroups = [];
    let reclaimableDuplicateBytes = 0;
    for (const [key, files] of dupMap.entries()) {
      if (files.length > 1) {
        const sizeBytes = files[0].sizeBytes;
        reclaimableDuplicateBytes += sizeBytes * (files.length - 1);
        duplicateGroups.push({
          key,
          reason: 'Identical filename & exact byte size',
          sizeBytes,
          files: files.map(({ sizeBytes: _s, ...rest }) => rest),
        });
      }
    }

    // Walk configured roots for leftover .part / .ytdl / .tmp / zero-byte files
    const orphanFiles: Array<{
      filePath: string;
      sizeBytes: number;
      reason: 'incomplete-temp' | 'zero-byte' | 'empty-subtitle';
      sourceLibrary: string;
    }> = [];

    const statsByLib = new Map<string, { fileCount: number; totalBytes: number }>();
    const walkAudit = (dirPath: string, library: string, depth = 0) => {
      if (depth > 8 || !fs.existsSync(dirPath)) return;
      let entries: fs.Dirent[];
      try {
        entries = fs.readdirSync(dirPath, { withFileTypes: true });
      } catch {
        return;
      }
      for (const ent of entries) {
        if (ent.name.startsWith('.')) continue;
        const full = path.join(dirPath, ent.name);
        if (ent.isDirectory()) {
          walkAudit(full, library, depth + 1);
        } else if (ent.isFile()) {
          try {
            const st = fs.statSync(full);
            const libStat = statsByLib.get(library) || { fileCount: 0, totalBytes: 0 };
            libStat.fileCount += 1;
            libStat.totalBytes += st.size;
            statsByLib.set(library, libStat);

            const lower = ent.name.toLowerCase();
            if (lower.endsWith('.part') || lower.endsWith('.ytdl') || lower.endsWith('.tmp') || lower.endsWith('.crdownload')) {
              orphanFiles.push({ filePath: full, sizeBytes: st.size, reason: 'incomplete-temp', sourceLibrary: library });
            } else if (st.size === 0) {
              orphanFiles.push({
                filePath: full,
                sizeBytes: 0,
                reason: lower.endsWith('.srt') || lower.endsWith('.vtt') ? 'empty-subtitle' : 'zero-byte',
                sourceLibrary: library,
              });
            }
          } catch {
            // Skip unreadable
          }
        }
      }
    };

    for (const root of roots) {
      walkAudit(root.path, root.library);
    }

    const libraryStats = roots.map((root) => {
      const counts = statsByLib.get(root.library) || { fileCount: 0, totalBytes: 0 };
      let freeBytes: number | null = null;
      let diskTotalBytes: number | null = null;
      try {
        if (typeof fs.statfsSync === 'function' && fs.existsSync(root.path)) {
          const sf = fs.statfsSync(root.path);
          freeBytes = Number(sf.bavail) * Number(sf.bsize);
          diskTotalBytes = Number(sf.blocks) * Number(sf.bsize);
        }
      } catch {
        // Not supported on some filesystems
      }
      return {
        library: root.library,
        path: root.path,
        fileCount: counts.fileCount,
        totalBytes: counts.totalBytes,
        freeBytes,
        diskTotalBytes,
      };
    });

    res.json({
      scannedAt: Date.now(),
      totalFiles,
      totalLibraryBytes,
      duplicateGroups,
      reclaimableDuplicateBytes,
      orphanFiles: orphanFiles.slice(0, 200),
      missingArtworkCount,
      missingSubtitlesCount,
      libraryStats,
    });
  });

  app.post('/api/server/health-audit/clean', async (req: Request, res: Response) => {
    const body = (req.body || {}) as { filePaths?: string[] };
    const requested = Array.isArray(body.filePaths) ? body.filePaths.map(String) : [];
    const config = loadServerConfig();
    const roots = getAllLibraryRootEntries(config).map((r) => r.path);
    let deletedCount = 0;
    const errors: string[] = [];

    for (const target of requested) {
      if (!isRealPathInsideRoots(target, roots)) {
        errors.push(`Blocked path outside configured library directories: ${path.basename(target)}`);
        continue;
      }
      try {
        const st = fs.statSync(target);
        if (!st.isFile()) {
          errors.push(`Not a regular file: ${path.basename(target)}`);
          continue;
        }
        fs.unlinkSync(target);
        deletedCount++;
      } catch (err) {
        errors.push(`${path.basename(target)}: ${err instanceof Error ? err.message : 'Delete failed'}`);
      }
    }

    await scanAllServerLibraries(config);
    // Recompute summary quickly by delegating to audit builder or returning lightweight refreshed metrics
    const totalFiles = serverFileIndex.size;
    let totalLibraryBytes = 0;
    for (const e of serverFileIndex.values()) {
      if (typeof e.sizeBytes === 'number') {
        totalLibraryBytes += e.sizeBytes;
      } else {
        try {
          totalLibraryBytes += fs.statSync(e.filePath).size;
        } catch {
          // Ignore missing files
        }
      }
    }
    res.json({
      ok: true,
      deletedCount,
      errors,
      report: {
        scannedAt: Date.now(),
        totalFiles,
        totalLibraryBytes,
        duplicateGroups: [],
        reclaimableDuplicateBytes: 0,
        orphanFiles: [],
        missingArtworkCount: 0,
        missingSubtitlesCount: 0,
        libraryStats: [],
      },
    });
  });

  // ============================================================================
  // 13. ANILIST GRAPHQL SEARCH (Anime & Manga Sync)
  // ============================================================================
  app.get('/api/server/anilist/search', async (req: Request, res: Response) => {
    const q = String(req.query.q || '').trim();
    const type = String(req.query.type || 'MANGA').toUpperCase() === 'ANIME' ? 'ANIME' : 'MANGA';
    if (!q) {
      res.json({ results: [] });
      return;
    }
    const gql = `
      query ($search: String, $type: MediaType) {
        Page(page: 1, perPage: 8) {
          media(search: $search, type: $type, sort: POPULARITY_DESC) {
            id
            type
            title { english romaji native }
            episodes
            chapters
            averageScore
            coverImage { extraLarge large }
            bannerImage
            description(asHtml: false)
            genres
            seasonYear
            startDate { year }
          }
        }
      }
    `;
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8000);
      const apiRes = await fetch('https://graphql.anilist.co', {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'User-Agent': 'OmniGrid/3.0',
        },
        body: JSON.stringify({ query: gql, variables: { search: q, type } }),
      });
      clearTimeout(timer);
      if (!apiRes.ok) {
        res.status(502).json({ error: `AniList returned ${apiRes.status}` });
        return;
      }
      const data = (await apiRes.json()) as {
        data?: {
          Page?: {
            media?: Array<{
              id: number;
              type: 'ANIME' | 'MANGA';
              title?: { english?: string; romaji?: string; native?: string };
              episodes?: number | null;
              chapters?: number | null;
              averageScore?: number | null;
              coverImage?: { extraLarge?: string; large?: string };
              bannerImage?: string;
              description?: string;
              genres?: string[];
              seasonYear?: number | null;
              startDate?: { year?: number | null };
            }>;
          };
        };
      };
      const results = (data.data?.Page?.media || []).map((m) => ({
        id: m.id,
        type: m.type,
        title: m.title?.english || m.title?.romaji || 'Untitled',
        nativeTitle: m.title?.native || undefined,
        episodes: m.episodes,
        chapters: m.chapters,
        averageScore: m.averageScore,
        coverImage: m.coverImage?.extraLarge || m.coverImage?.large || undefined,
        bannerImage: m.bannerImage || undefined,
        description: (m.description || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(),
        genres: m.genres || [],
        year: m.seasonYear || m.startDate?.year || null,
      }));
      res.json({ results });
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'AniList request failed.' });
    }
  });
}
