import { spawn } from 'child_process';
import crypto from 'crypto';
import dgram from 'dgram';
import type express from 'express';
import type { Request, Response } from 'express';
import fs from 'fs';
import type http from 'http';
import net from 'net';
import os from 'os';
import path from 'path';
import { WebSocket, WebSocketServer } from 'ws';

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
  hasEmbeddedCover?: boolean;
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
  saveServerConfig?: (next: Record<string, unknown>) => any;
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
  padBeforeMin?: number;
  padAfterMin?: number;
  seriesPassId?: string;
  programKey?: string;
  status: 'scheduled' | 'recording' | 'completed' | 'failed' | 'cancelled';
  outputPath?: string;
  fileSizeBytes?: number;
  error?: string;
  createdAt: number;
}

interface StoredDvrSeriesPass {
  id: string;
  seriesTitle: string;
  channelId: string;
  channelName?: string;
  matchMode: 'all' | 'new-window';
  padBeforeMin: number;
  padAfterMin: number;
  keepMaxEpisodes: number;
  enabled: boolean;
  createdAt: number;
  queuedProgramKeys: string[];
}

interface StoredCollection {
  id: string;
  name: string;
  description?: string;
  kind: 'manual' | 'smart';
  itemIds: string[];
  rules?: Array<{ field: string; operator: string; value: string }>;
  musicRules?: unknown;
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

interface StoredIntroMarker {
  startSec: number;
  endSec: number;
  updatedAt: number;
}

interface StoredYouTubeChannelPref {
  channelId: string;
  handle: string;
  title: string;
  url: string;
  avatarUrl?: string;
  bannerUrl?: string;
  subscriberText?: string;
  description?: string;
  isFavorite?: boolean;
  isFollowing?: boolean;
  autoGrab?: boolean;
  updatedAt?: string;
}

interface StoredShortsCreatorFeed {
  id: string;
  platform: 'youtube' | 'tiktok' | 'instagram' | string;
  channelId?: string;
  handle: string;
  title: string;
  url: string;
  avatarUrl?: string;
  bannerUrl?: string;
  subscriberText?: string;
  description?: string;
  shorts?: Array<{
    videoId: string;
    title: string;
    publishedAt?: string;
    thumbnailUrl: string;
    url: string;
    streamUrl?: string;
    embedUrl?: string;
    viewsText?: string;
    platform: string;
  }>;
  updatedAt?: string;
}

interface ExtraStateFile {
  profiles: StoredProfile[];
  profileStates: Record<string, StoredProfileState>;
  autoWatch: StoredAutoWatchConfig;
  collections: StoredCollection[];
  podcasts: StoredPodcastFeed[];
  dvrRecordings: StoredDvrRecording[];
  dvrSeriesPasses: StoredDvrSeriesPass[];
  introMarkers: Record<string, StoredIntroMarker>;
  youtubeChannels: StoredYouTubeChannelPref[];
  shortsCreatorFeeds?: StoredShortsCreatorFeed[];
  autoGrabSeenIds: Record<string, number>;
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
      dvrSeriesPasses: [],
      introMarkers: {},
      youtubeChannels: [],
      shortsCreatorFeeds: [],
      autoGrabSeenIds: {},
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
        dvrSeriesPasses: Array.isArray(parsed.dvrSeriesPasses) ? parsed.dvrSeriesPasses : [],
        introMarkers:
          parsed.introMarkers && typeof parsed.introMarkers === 'object' ? parsed.introMarkers : {},
        youtubeChannels: Array.isArray(parsed.youtubeChannels) ? parsed.youtubeChannels : [],
        shortsCreatorFeeds: Array.isArray(parsed.shortsCreatorFeeds)
          ? parsed.shortsCreatorFeeds
          : [],
        autoGrabSeenIds:
          parsed.autoGrabSeenIds && typeof parsed.autoGrabSeenIds === 'object'
            ? parsed.autoGrabSeenIds
            : {},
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

      // Auto-Grab check for followed YouTube channels with autoGrab enabled
      let autoGrabbedCount = 0;
      const autoGrabChannels = (extraState.youtubeChannels || []).filter(
        (ch) => ch.autoGrab && /^UC[A-Za-z0-9_-]{10,}$/.test(ch.channelId || '')
      );
      if (autoGrabChannels.length > 0 && config.bridgeUrl && ctx.isValidHttpUrl(config.bridgeUrl)) {
        const bridgeBase = String(config.bridgeUrl).replace(/\/+$/, '');
        const cutoffMs = Date.now() - 72 * 3600 * 1000;
        for (const ch of autoGrabChannels.slice(0, 12)) {
          try {
            const rssRes = await fetch(
              `https://www.youtube.com/feeds/videos.xml?channel_id=${encodeURIComponent(ch.channelId)}`,
              { headers: { 'User-Agent': 'OmniGrid/3.0' }, signal: AbortSignal.timeout(5000) }
            );
            if (!rssRes.ok) continue;
            const xml = await rssRes.text();
            let channelQueued = 0;
            for (const m of xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)) {
              if (channelQueued >= 2) break;
              const entry = m[1];
              const videoId = entry.match(/<yt:videoId>([^<]+)<\/yt:videoId>/)?.[1]?.trim() || '';
              if (!videoId || extraState.autoGrabSeenIds[videoId]) continue;
              const pubStr = entry.match(/<published>([^<]+)<\/published>/)?.[1]?.trim() || '';
              const pubMs = Date.parse(pubStr);
              if (Number.isFinite(pubMs) && pubMs < cutoffMs) continue;
              const vidTitle = decodeXmlEntities(entry.match(/<title>([^<]*)<\/title>/)?.[1] || '');
              const isShort = entry.includes('/shorts/') || /#shorts?\b/i.test(vidTitle);
              const videoUrl = isShort
                ? `https://www.youtube.com/shorts/${videoId}`
                : `https://www.youtube.com/watch?v=${videoId}`;
              const headers: Record<string, string> = { 'Content-Type': 'application/json' };
              if (config.bridgeToken) headers.Authorization = `Bearer ${config.bridgeToken}`;
              const grabRes = await fetch(`${bridgeBase}/api/omnigrid/grab`, {
                method: 'POST',
                headers,
                signal: AbortSignal.timeout(6000),
                body: JSON.stringify({
                  url: videoUrl,
                  mode: 'video',
                  target_library: isShort ? 'gallery' : 'youtube',
                  options: {
                    embed_subtitles: true,
                    sponsorblock: true,
                    playlist_mode: 'single',
                    target_library: isShort ? 'gallery' : 'youtube',
                    destination: isShort ? 'gallery' : 'youtube',
                    is_short: isShort,
                  },
                }),
              });
              if (grabRes.ok) {
                extraState.autoGrabSeenIds[videoId] = Date.now();
                autoGrabbedCount++;
                channelQueued++;
              }
            }
          } catch {
            // Skip unreachable channel feed cleanly
          }
        }
      }

      const summary = `Scanned ${currentIds.size} files${newFilesCount > 0 ? `, ${newFilesCount} new` : ''}${movedShorts > 0 ? `, moved ${movedShorts} Shorts` : ''}${autoGrabbedCount > 0 ? `, auto-grabbed ${autoGrabbedCount} videos` : ''}.`;
      extraState.autoWatch.lastRunAt = Date.now();
      extraState.autoWatch.lastSummary = summary;
      saveExtraState();
      if (newFilesCount > 0 || movedShorts > 0 || autoGrabbedCount > 0) {
        broadcastGlobalEvent('library:updated', {
          newFilesCount,
          movedShorts,
          autoGrabbedCount,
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

  function scheduleOrStartDvrJob(body: {
    channelId?: string;
    channelName?: string;
    streamUrl?: string;
    title?: string;
    startMs?: number;
    durationMin?: number;
    padBeforeMin?: number;
    padAfterMin?: number;
    seriesPassId?: string;
    programKey?: string;
  }): StoredDvrRecording {
    const streamUrl = String(body.streamUrl || '').trim();
    assertSafeExternalUrl(streamUrl, true);
    const padBeforeMin = Math.max(0, Math.min(15, Number(body.padBeforeMin || 0) || 0));
    const padAfterMin = Math.max(0, Math.min(30, Number(body.padAfterMin || 0) || 0));
    const durationMin = Math.max(1, Math.min(360, Number(body.durationMin || 30)));
    const rawStartMs =
      body.startMs && Number(body.startMs) > Date.now() + 5000 ? Number(body.startMs) : Date.now();
    const paddedStartMs = Math.max(Date.now(), rawStartMs - padBeforeMin * 60 * 1000);
    const endMs = rawStartMs + (durationMin + padAfterMin) * 60 * 1000;

    const recording: StoredDvrRecording = {
      id: `dvr_${crypto.randomBytes(5).toString('hex')}`,
      channelId: String(body.channelId || 'channel'),
      channelName: String(body.channelName || 'Live Channel'),
      streamUrl,
      title: String(body.title || body.channelName || 'Live Recording').trim(),
      startMs: paddedStartMs,
      endMs,
      padBeforeMin,
      padAfterMin,
      seriesPassId: body.seriesPassId,
      programKey: body.programKey,
      status: paddedStartMs <= Date.now() + 4000 ? 'recording' : 'scheduled',
      createdAt: Date.now(),
    };

    extraState.dvrRecordings.unshift(recording);
    saveExtraState();

    const delay = paddedStartMs - Date.now();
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

    return recording;
  }

  app.get('/api/server/dvr', (_req: Request, res: Response) => {
    res.json({
      recordings: [...extraState.dvrRecordings].sort((a, b) => b.createdAt - a.createdAt),
    });
  });

  app.post('/api/server/dvr', (req: Request, res: Response) => {
    try {
      const recording = scheduleOrStartDvrJob((req.body || {}) as Record<string, unknown>);
      res.json({ ok: true, recording });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid stream URL.' });
    }
  });

  app.get('/api/server/dvr/:id/stream', (req: Request, res: Response) => {
    const id = String(req.params.id || '');
    const job = extraState.dvrRecordings.find((d) => d.id === id);
    if (!job || !job.outputPath || !fs.existsSync(job.outputPath)) {
      res.status(404).json({ error: 'DVR file not ready yet.' });
      return;
    }
    const stat = fs.statSync(job.outputPath);
    const total = stat.size;
    const range = req.headers.range;
    res.setHeader('Content-Type', 'video/mp4');
    res.setHeader('Accept-Ranges', 'bytes');
    if (range) {
      const match = range.match(/bytes=(\d+)-(\d*)/);
      const start = match ? Math.min(total - 1, Math.max(0, Number(match[1]) || 0)) : 0;
      const end = match && match[2] ? Math.min(total - 1, Number(match[2])) : Math.max(start, total - 1);
      res.status(206);
      res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`);
      res.setHeader('Content-Length', String(end - start + 1));
      fs.createReadStream(job.outputPath, { start, end }).pipe(res);
      return;
    }
    res.setHeader('Content-Length', String(total));
    fs.createReadStream(job.outputPath).pipe(res);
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

  // Live TV DVR Series Passes
  app.get('/api/server/dvr/passes', (_req: Request, res: Response) => {
    res.json({ passes: extraState.dvrSeriesPasses });
  });

  function applySeriesPassesToPrograms(
    passes: StoredDvrSeriesPass[],
    programs: Array<{
      id?: string;
      channelId?: string;
      channelName?: string;
      streamUrl?: string;
      title?: string;
      startMs?: number;
      stopMs?: number;
    }>
  ) {
    const newlyScheduled: StoredDvrRecording[] = [];
    const now = Date.now();
    for (const pass of passes) {
      if (!pass.enabled) continue;
      const titleLower = pass.seriesTitle.trim().toLowerCase();
      if (!titleLower) continue;
      for (const prog of programs) {
        const progTitle = String(prog.title || '').trim();
        if (!progTitle) continue;
        const progLower = progTitle.toLowerCase();
        if (!progLower.includes(titleLower) && !titleLower.includes(progLower)) continue;
        if (pass.channelId !== 'any' && prog.channelId !== pass.channelId) continue;
        const startMs = Number(prog.startMs || 0);
        const stopMs = Number(prog.stopMs || 0);
        if (!startMs || !stopMs || stopMs <= now + 30_000) continue;
        if (!prog.streamUrl) continue;
        const key = `${prog.channelId || ''}:${startMs}:${progLower}`;
        if (pass.queuedProgramKeys.includes(key)) continue;
        if (
          extraState.dvrRecordings.some(
            (r) =>
              r.status !== 'cancelled' &&
              (r.programKey === key ||
                (r.channelId === prog.channelId && Math.abs(r.startMs - startMs) < 120_000))
          )
        ) {
          pass.queuedProgramKeys.push(key);
          continue;
        }
        try {
          const durationMin = Math.max(5, Math.round((stopMs - startMs) / 60000));
          const rec = scheduleOrStartDvrJob({
            channelId: prog.channelId,
            channelName: prog.channelName || pass.channelName || prog.channelId,
            streamUrl: prog.streamUrl,
            title: progTitle,
            startMs,
            durationMin,
            padBeforeMin: pass.padBeforeMin,
            padAfterMin: pass.padAfterMin,
            seriesPassId: pass.id,
            programKey: key,
          });
          pass.queuedProgramKeys.push(key);
          newlyScheduled.push(rec);
        } catch {
          // Skip invalid stream url
        }
      }
      if (pass.queuedProgramKeys.length > 200) {
        pass.queuedProgramKeys = pass.queuedProgramKeys.slice(-200);
      }
    }
    if (newlyScheduled.length > 0) saveExtraState();
    return newlyScheduled;
  }

  app.post('/api/server/dvr/passes', (req: Request, res: Response) => {
    const body = (req.body || {}) as {
      seriesTitle?: string;
      channelId?: string;
      channelName?: string;
      matchMode?: 'all' | 'new-window';
      padBeforeMin?: number;
      padAfterMin?: number;
      keepMaxEpisodes?: number;
      programs?: Array<{
        id?: string;
        channelId?: string;
        channelName?: string;
        streamUrl?: string;
        title?: string;
        startMs?: number;
        stopMs?: number;
      }>;
    };
    const seriesTitle = String(body.seriesTitle || '').trim().slice(0, 120);
    if (!seriesTitle) {
      res.status(400).json({ error: 'Series title is required.' });
      return;
    }
    const pass: StoredDvrSeriesPass = {
      id: `pass_${crypto.randomBytes(5).toString('hex')}`,
      seriesTitle,
      channelId: String(body.channelId || 'any'),
      channelName: body.channelName ? String(body.channelName) : undefined,
      matchMode: body.matchMode === 'new-window' ? 'new-window' : 'all',
      padBeforeMin: Math.max(0, Math.min(15, Number(body.padBeforeMin ?? 1) || 0)),
      padAfterMin: Math.max(0, Math.min(30, Number(body.padAfterMin ?? 3) || 0)),
      keepMaxEpisodes: Math.max(1, Math.min(100, Number(body.keepMaxEpisodes ?? 10) || 10)),
      enabled: true,
      createdAt: Date.now(),
      queuedProgramKeys: [],
    };
    extraState.dvrSeriesPasses.unshift(pass);
    const newlyScheduled = Array.isArray(body.programs)
      ? applySeriesPassesToPrograms([pass], body.programs)
      : [];
    saveExtraState();
    res.json({ pass, passes: extraState.dvrSeriesPasses, newlyScheduled });
  });

  app.put('/api/server/dvr/passes/:id', (req: Request, res: Response) => {
    const pass = extraState.dvrSeriesPasses.find((p) => p.id === req.params.id);
    if (!pass) {
      res.status(404).json({ error: 'Series pass not found.' });
      return;
    }
    const body = (req.body || {}) as Partial<StoredDvrSeriesPass>;
    if (typeof body.enabled === 'boolean') pass.enabled = body.enabled;
    if (typeof body.padBeforeMin === 'number') {
      pass.padBeforeMin = Math.max(0, Math.min(15, body.padBeforeMin));
    }
    if (typeof body.padAfterMin === 'number') {
      pass.padAfterMin = Math.max(0, Math.min(30, body.padAfterMin));
    }
    if (typeof body.keepMaxEpisodes === 'number') {
      pass.keepMaxEpisodes = Math.max(1, Math.min(100, body.keepMaxEpisodes));
    }
    saveExtraState();
    res.json({ pass, passes: extraState.dvrSeriesPasses });
  });

  app.delete('/api/server/dvr/passes/:id', (req: Request, res: Response) => {
    extraState.dvrSeriesPasses = extraState.dvrSeriesPasses.filter((p) => p.id !== req.params.id);
    saveExtraState();
    res.json({ passes: extraState.dvrSeriesPasses });
  });

  app.post('/api/server/dvr/passes/match', (req: Request, res: Response) => {
    const body = (req.body || {}) as {
      programs?: Array<{
        id?: string;
        channelId?: string;
        channelName?: string;
        streamUrl?: string;
        title?: string;
        startMs?: number;
        stopMs?: number;
      }>;
    };
    const newlyScheduled = Array.isArray(body.programs)
      ? applySeriesPassesToPrograms(extraState.dvrSeriesPasses, body.programs)
      : [];
    res.json({
      newlyScheduled,
      recordings: [...extraState.dvrRecordings].sort((a, b) => b.createdAt - a.createdAt),
      passes: extraState.dvrSeriesPasses,
    });
  });

  // ============================================================================
  // 6. WATCH-TOGETHER SYNC ROOMS (Server-Authoritative WebSocket + SSE Fallback)
  // ============================================================================
  interface WsRoomClient {
    ws: WebSocket;
    clientId: string;
    name: string;
  }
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
    wsClients: Set<WsRoomClient>;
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
    const serialized = serializeRoom(room);
    const ssePayload = `event: sync\ndata: ${JSON.stringify(serialized)}\n\n`;
    for (const c of room.clients) {
      try {
        c.write(ssePayload);
      } catch {
        room.clients.delete(c);
      }
    }
    const wsPayload = JSON.stringify({ type: 'sync', room: serialized });
    for (const wc of room.wsClients) {
      try {
        if (wc.ws.readyState === WebSocket.OPEN) {
          wc.ws.send(wsPayload);
        }
      } catch {
        room.wsClients.delete(wc);
      }
    }
  }

  function broadcastRoomEvent(room: LiveRoomRecord, eventName: string, data: unknown) {
    const ssePayload = `event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const c of room.clients) {
      try {
        c.write(ssePayload);
      } catch {
        room.clients.delete(c);
      }
    }
    const wsPayload = JSON.stringify({ type: eventName, payload: data });
    for (const wc of room.wsClients) {
      try {
        if (wc.ws.readyState === WebSocket.OPEN) {
          wc.ws.send(wsPayload);
        }
      } catch {
        room.wsClients.delete(wc);
      }
    }
  }

  function applyRoomSync(
    room: LiveRoomRecord,
    patch: {
      clientId?: string;
      name?: string;
      positionSec?: number;
      paused?: boolean;
      playbackRate?: number;
      mediaId?: string;
      mediaTitle?: string;
    }
  ) {
    if (patch.clientId && !room.participants.some((p) => p.clientId === patch.clientId)) {
      room.participants.push({
        clientId: patch.clientId,
        name: String(patch.name || 'Guest').slice(0, 32),
        joinedAt: Date.now(),
      });
    }
    if (typeof patch.positionSec === 'number' && Number.isFinite(patch.positionSec)) {
      room.positionSec = Math.max(0, patch.positionSec);
    }
    if (typeof patch.paused === 'boolean') room.paused = patch.paused;
    if (typeof patch.playbackRate === 'number' && patch.playbackRate > 0) {
      room.playbackRate = patch.playbackRate;
    }
    if (patch.mediaId) room.mediaId = String(patch.mediaId);
    if (patch.mediaTitle) room.mediaTitle = String(patch.mediaTitle);
    room.updatedAt = Date.now();
    broadcastRoomState(room);
  }

  function appendRoomChat(room: LiveRoomRecord, senderRaw: string, textRaw: string, clientMsgId?: string) {
    const text = String(textRaw || '').trim().slice(0, 300);
    if (!text) return null;
    const msgId = clientMsgId ? String(clientMsgId).slice(0, 64) : `wp_${crypto.randomBytes(4).toString('hex')}`;
    const existing = room.chatMessages.find((m) => m.id === msgId);
    if (existing) return existing;
    const msg = {
      id: msgId,
      sender: String(senderRaw || 'Guest').trim().slice(0, 32) || 'Guest',
      text,
      sentAt: Date.now(),
    };
    room.chatMessages.push(msg);
    if (room.chatMessages.length > 100) room.chatMessages = room.chatMessages.slice(-100);
    room.updatedAt = Date.now();
    broadcastRoomEvent(room, 'chat', msg);
    return msg;
  }

  function appendRoomReaction(room: LiveRoomRecord, senderRaw: string, emojiRaw: string, clientRxId?: string) {
    const emoji = String(emojiRaw || '🔥').trim().slice(0, 8) || '🔥';
    const rxId = clientRxId ? String(clientRxId).slice(0, 64) : `rx_${crypto.randomBytes(4).toString('hex')}`;
    const existing = room.reactions.find((r) => r.id === rxId);
    if (existing) return existing;
    const reaction = {
      id: rxId,
      sender: String(senderRaw || 'Guest').trim().slice(0, 32) || 'Guest',
      emoji,
      sentAt: Date.now(),
    };
    room.reactions.push(reaction);
    if (room.reactions.length > 50) room.reactions = room.reactions.slice(-50);
    room.updatedAt = Date.now();
    broadcastRoomEvent(room, 'reaction', reaction);
    return reaction;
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
      wsClients: new Set(),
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
      if (room.clients.size === 0 && room.wsClients.size === 0 && Date.now() - room.updatedAt > 60 * 60 * 1000) {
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
    applyRoomSync(room, body);
    res.json({ room: serializeRoom(room) });
  });

  app.post('/api/watch-party/:roomId/chat', (req: Request, res: Response) => {
    const room = watchRooms.get(String(req.params.roomId || '').toUpperCase());
    if (!room) {
      res.status(404).json({ error: 'Watch Party room not found.' });
      return;
    }
    const body = (req.body || {}) as { id?: string; sender?: string; text?: string };
    const msg = appendRoomChat(room, body.sender || 'Guest', body.text || '', body.id);
    if (!msg) {
      res.status(400).json({ error: 'Message text required.' });
      return;
    }
    res.json({ message: msg });
  });

  app.post('/api/watch-party/:roomId/react', (req: Request, res: Response) => {
    const room = watchRooms.get(String(req.params.roomId || '').toUpperCase());
    if (!room) {
      res.status(404).json({ error: 'Watch Party room not found.' });
      return;
    }
    const body = (req.body || {}) as { id?: string; sender?: string; emoji?: string };
    const reaction = appendRoomReaction(room, body.sender || 'Guest', body.emoji || '🔥', body.id);
    res.json({ reaction });
  });

  const watchPartyWss = new WebSocketServer({ noServer: true });
  watchPartyWss.on('connection', (ws: WebSocket, req: http.IncomingMessage) => {
    try {
      const parsed = new URL(req.url || '/', 'http://localhost');
      const roomId = String(parsed.searchParams.get('roomId') || '').toUpperCase();
      const clientId = String(parsed.searchParams.get('clientId') || crypto.randomBytes(4).toString('hex'));
      const name = String(parsed.searchParams.get('name') || 'Guest').slice(0, 32);
      const room = watchRooms.get(roomId);
      if (!room) {
        ws.close(4004, 'Room not found');
        return;
      }
      const clientEntry: WsRoomClient = { ws, clientId, name };
      if (!room.participants.some((p) => p.clientId === clientId)) {
        room.participants.push({ clientId, name, joinedAt: Date.now() });
      }
      room.wsClients.add(clientEntry);
      ws.send(JSON.stringify({ type: 'sync', room: serializeRoom(room) }));
      broadcastRoomState(room);

      ws.on('message', (raw) => {
        try {
          const msg = JSON.parse(String(raw || '{}')) as {
            type?: string;
            id?: string;
            positionSec?: number;
            paused?: boolean;
            playbackRate?: number;
            mediaId?: string;
            mediaTitle?: string;
            text?: string;
            emoji?: string;
          };
          if (msg.type === 'sync') {
            applyRoomSync(room, {
              clientId,
              name,
              positionSec: msg.positionSec,
              paused: msg.paused,
              playbackRate: msg.playbackRate,
              mediaId: msg.mediaId,
              mediaTitle: msg.mediaTitle,
            });
          } else if (msg.type === 'chat') {
            appendRoomChat(room, name, msg.text || '', msg.id);
          } else if (msg.type === 'react') {
            appendRoomReaction(room, name, msg.emoji || '🔥', msg.id);
          }
        } catch {
          // Ignore malformed WS message
        }
      });

      ws.on('close', () => {
        room.wsClients.delete(clientEntry);
        room.participants = room.participants.filter((p) => p.clientId !== clientId);
        broadcastRoomState(room);
        if (room.clients.size === 0 && room.wsClients.size === 0 && Date.now() - room.updatedAt > 60 * 60 * 1000) {
          watchRooms.delete(room.roomId);
        }
      });
    } catch {
      ws.close();
    }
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
        if (body.musicRules !== undefined) existing.musicRules = body.musicRules;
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
      musicRules: body.musicRules,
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

  // ============================================================================
  // 14. SERVER-SYNCED TV SKIP INTRO MARKERS
  // ============================================================================
  app.get('/api/server/intro-markers', (_req: Request, res: Response) => {
    res.json({ markers: extraState.introMarkers || {} });
  });

  app.put('/api/server/intro-markers', (req: Request, res: Response) => {
    const body = (req.body || {}) as {
      seriesKey?: string;
      startSec?: number;
      endSec?: number;
    };
    const key = String(body.seriesKey || '').trim().toLowerCase().slice(0, 160);
    const startSec = Number(body.startSec ?? 0);
    const endSec = Number(body.endSec ?? 0);
    if (!key || !Number.isFinite(startSec) || !Number.isFinite(endSec) || endSec <= startSec + 2) {
      res.status(400).json({ error: 'Valid seriesKey, startSec, and endSec are required.' });
      return;
    }
    extraState.introMarkers = extraState.introMarkers || {};
    extraState.introMarkers[key] = {
      startSec: Math.max(0, Math.round(startSec)),
      endSec: Math.round(endSec),
      updatedAt: Date.now(),
    };
    saveExtraState();
    res.json({ ok: true, markers: extraState.introMarkers });
  });

  app.delete('/api/server/intro-markers/:key', (req: Request, res: Response) => {
    const key = decodeURIComponent(String(req.params.key || '')).trim().toLowerCase();
    if (extraState.introMarkers && key in extraState.introMarkers) {
      delete extraState.introMarkers[key];
      saveExtraState();
    }
    res.json({ ok: true, markers: extraState.introMarkers || {} });
  });

  // ============================================================================
  // 15. FOLLOWED / FAVORITE / AUTO-GRAB YOUTUBE CHANNELS PREFERENCES
  // ============================================================================
  app.get('/api/youtube/channels', (_req: Request, res: Response) => {
    res.json({ channels: extraState.youtubeChannels || [] });
  });

  app.put('/api/youtube/channels', (req: Request, res: Response) => {
    const list = Array.isArray((req.body as { channels?: unknown[] })?.channels)
      ? (req.body as { channels: StoredYouTubeChannelPref[] }).channels
      : null;
    if (!list) {
      res.status(400).json({ error: 'channels array is required.' });
      return;
    }
    extraState.youtubeChannels = list
      .filter((c) => c && typeof c.channelId === 'string' && c.channelId.trim().length > 0)
      .slice(0, 200)
      .map((c) => ({
        channelId: String(c.channelId).trim(),
        handle: String(c.handle || '').trim(),
        title: String(c.title || 'YouTube Channel').trim().slice(0, 120),
        url: String(c.url || '').trim(),
        avatarUrl: c.avatarUrl ? String(c.avatarUrl).trim() : undefined,
        bannerUrl: c.bannerUrl ? String(c.bannerUrl).trim() : undefined,
        subscriberText: c.subscriberText ? String(c.subscriberText).trim() : undefined,
        description: c.description ? String(c.description).slice(0, 400) : undefined,
        isFavorite: Boolean(c.isFavorite),
        isFollowing: c.isFollowing !== false,
        autoGrab: Boolean(c.autoGrab),
        updatedAt: c.updatedAt || new Date().toISOString(),
      }));
    saveExtraState();
    res.json({ ok: true, channels: extraState.youtubeChannels });
  });

  app.get('/api/shorts/feeds', (_req: Request, res: Response) => {
    res.json({ feeds: extraState.shortsCreatorFeeds || [] });
  });

  app.put('/api/shorts/feeds', (req: Request, res: Response) => {
    const list = Array.isArray((req.body as { feeds?: unknown[] })?.feeds)
      ? (req.body as { feeds: StoredShortsCreatorFeed[] }).feeds
      : null;
    if (!list) {
      res.status(400).json({ error: 'feeds array is required.' });
      return;
    }
    extraState.shortsCreatorFeeds = list
      .filter((f) => f && typeof f.id === 'string' && f.id.trim().length > 0)
      .slice(0, 120)
      .map((f) => ({
        id: String(f.id).trim(),
        platform: String(f.platform || 'youtube').trim(),
        channelId: f.channelId ? String(f.channelId).trim() : undefined,
        handle: String(f.handle || '').trim(),
        title: String(f.title || 'Creator Feed').trim().slice(0, 120),
        url: String(f.url || '').trim(),
        avatarUrl: f.avatarUrl ? String(f.avatarUrl).trim() : undefined,
        bannerUrl: f.bannerUrl ? String(f.bannerUrl).trim() : undefined,
        subscriberText: f.subscriberText ? String(f.subscriberText).trim() : undefined,
        description: f.description ? String(f.description).slice(0, 400) : undefined,
        shorts: Array.isArray(f.shorts) ? f.shorts.slice(0, 30) : [],
        updatedAt: f.updatedAt || new Date().toISOString(),
      }));
    saveExtraState();
    res.json({ ok: true, feeds: extraState.shortsCreatorFeeds });
  });

  // ============================================================================
  // 16. LAN UPNP / DLNA SMART TV DISCOVERY & SOAP CASTING
  // ============================================================================
  interface DiscoveredCastDevice {
    id: string;
    name: string;
    manufacturer?: string;
    modelName?: string;
    host: string;
    controlUrl: string;
    lastSeenAt: number;
  }

  const discoveredCastDevices = new Map<string, DiscoveredCastDevice>();

  function isSafeLanTargetHost(hostname: string): boolean {
    const host = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
    if (!host || host.startsWith('169.254.') || host === '127.0.0.1' || host === 'localhost') {
      return false;
    }
    if (host.endsWith('.local')) return true;
    const ipVer = net.isIP(host);
    if (ipVer !== 4) return false;
    const p = host.split('.').map(Number);
    if (p[0] === 10) return true;
    if (p[0] === 192 && p[1] === 168) return true;
    if (p[0] === 172 && p[1] >= 16 && p[1] <= 31) return true;
    if (p[0] === 100 && p[1] >= 64 && p[1] <= 127) return true;
    return false;
  }

  function escapeXml(raw: string): string {
    return raw
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&apos;');
  }

  function pickLanIpForTarget(targetHost: string): string {
    const ifaces = os.networkInterfaces();
    const candidates: string[] = [];
    for (const entries of Object.values(ifaces)) {
      for (const entry of entries || []) {
        if (entry.family === 'IPv4' && !entry.internal && !entry.address.startsWith('169.254.')) {
          candidates.push(entry.address);
        }
      }
    }
    const prefix3 = targetHost.split('.').slice(0, 3).join('.');
    const prefix2 = targetHost.split('.').slice(0, 2).join('.');
    return (
      candidates.find((ip) => ip.startsWith(`${prefix3}.`)) ||
      candidates.find((ip) => ip.startsWith(`${prefix2}.`)) ||
      candidates[0] ||
      '127.0.0.1'
    );
  }

  async function discoverSsdpRenderers(): Promise<DiscoveredCastDevice[]> {
    const locations = new Set<string>();
    await new Promise<void>((resolve) => {
      let closed = false;
      const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
      const finish = () => {
        if (closed) return;
        closed = true;
        try {
          socket.close();
        } catch {
          // Ignore close errors
        }
        resolve();
      };

      const msg = Buffer.from(
        [
          'M-SEARCH * HTTP/1.1',
          'HOST: 239.255.255.250:1900',
          'MAN: "ssdp:discover"',
          'MX: 1',
          'ST: urn:schemas-upnp-org:device:MediaRenderer:1',
          '',
          '',
        ].join('\r\n')
      );

      socket.on('message', (buf) => {
        const text = buf.toString('utf8');
        const locMatch = text.match(/^LOCATION:\s*(.+)$/im);
        if (locMatch?.[1]) {
          try {
            const parsed = new URL(locMatch[1].trim());
            if (parsed.protocol === 'http:' && isSafeLanTargetHost(parsed.hostname)) {
              locations.add(parsed.toString());
            }
          } catch {
            // Ignore invalid SSDP location
          }
        }
      });

      socket.on('error', finish);
      socket.bind(0, () => {
        try {
          socket.setBroadcast(true);
          socket.send(msg, 0, msg.length, 1900, '239.255.255.250');
        } catch {
          finish();
        }
      });
      setTimeout(finish, 1500);
    });

    const found: DiscoveredCastDevice[] = [];
    await Promise.all(
      Array.from(locations).slice(0, 12).map(async (locUrl) => {
        try {
          const parsedLoc = new URL(locUrl);
          if (!isSafeLanTargetHost(parsedLoc.hostname)) return;
          const descRes = await fetch(locUrl, { signal: AbortSignal.timeout(2200) });
          if (!descRes.ok) return;
          const xml = await descRes.text();
          const avMatch = xml.match(
            /<service\b[\s\S]*?<serviceType>[^<]*AVTransport:1<\/serviceType>[\s\S]*?<\/service>/i
          );
          if (!avMatch) return;
          const controlPath = extractXmlTag(avMatch[0], 'controlURL');
          if (!controlPath) return;
          const resolvedControl = new URL(controlPath, parsedLoc.origin);
          if (resolvedControl.protocol !== 'http:' || !isSafeLanTargetHost(resolvedControl.hostname)) {
            return;
          }
          const friendlyName =
            extractXmlTag(xml, 'friendlyName') || `Smart TV (${parsedLoc.hostname})`;
          const manufacturer = extractXmlTag(xml, 'manufacturer') || undefined;
          const modelName = extractXmlTag(xml, 'modelName') || undefined;
          const id = `cast_${crypto.createHash('sha1').update(locUrl).digest('hex').slice(0, 12)}`;
          const dev: DiscoveredCastDevice = {
            id,
            name: friendlyName,
            manufacturer,
            modelName,
            host: parsedLoc.hostname,
            controlUrl: resolvedControl.toString(),
            lastSeenAt: Date.now(),
          };
          discoveredCastDevices.set(id, dev);
          found.push(dev);
        } catch {
          // Ignore non-responsive renderer
        }
      })
    );

    const cutoff = Date.now() - 10 * 60 * 1000;
    for (const [k, d] of discoveredCastDevices.entries()) {
      if (d.lastSeenAt < cutoff) discoveredCastDevices.delete(k);
    }

    return Array.from(discoveredCastDevices.values()).sort((a, b) => a.name.localeCompare(b.name));
  }

  app.get('/api/server/cast/devices', async (_req: Request, res: Response) => {
    try {
      const devices = await discoverSsdpRenderers();
      res.json({
        devices: devices.map((d) => ({
          id: d.id,
          name: d.name,
          manufacturer: d.manufacturer,
          modelName: d.modelName,
          host: d.host,
        })),
      });
    } catch {
      res.json({ devices: [] });
    }
  });

  app.post('/api/server/cast/play', async (req: Request, res: Response) => {
    await ensureServerIndexPopulated();
    const body = (req.body || {}) as { deviceId?: string; mediaId?: string; title?: string };
    const deviceId = String(body.deviceId || '').trim();
    const mediaId = String(body.mediaId || '').trim();
    const device = discoveredCastDevices.get(deviceId);
    if (!device || !isSafeLanTargetHost(device.host)) {
      res.status(404).json({ error: 'Selected TV/DLNA receiver was not found on your LAN. Scan again.' });
      return;
    }
    const entry = serverFileIndex.get(mediaId);
    if (!entry || !fs.existsSync(entry.filePath)) {
      res.status(404).json({ error: 'Media item not found on server.' });
      return;
    }

    const lanIp = pickLanIpForTarget(device.host);
    const port = req.socket.localPort || Number(process.env.PORT) || 3000;
    const ext = entry.extension.toLowerCase();
    const needsMp4Transcode = ext === '.mkv' || ext === '.avi' || ext === '.wmv' || ext === '.flv';
    const streamUrl = needsMp4Transcode
      ? `http://${lanIp}:${port}/api/server/transcode?id=${encodeURIComponent(mediaId)}&quality=720p`
      : `http://${lanIp}:${port}/api/server/stream?id=${encodeURIComponent(mediaId)}`;
    const mediaTitle = String(body.title || entry.title || 'OmniGrid Stream').slice(0, 120);
    const protocolInfo = needsMp4Transcode || ext === '.mp4' ? 'http-get:*:video/mp4:*' : 'http-get:*:video/*:*';

    const didl = `<DIDL-Lite xmlns="urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:upnp="urn:schemas-upnp-org:metadata-1-0/upnp/"><item id="${escapeXml(mediaId)}" parentID="0" restricted="1"><dc:title>${escapeXml(mediaTitle)}</dc:title><upnp:class>object.item.videoItem</upnp:class><res protocolInfo="${protocolInfo}">${escapeXml(streamUrl)}</res></item></DIDL-Lite>`;

    const setUriEnvelope = `<?xml version="1.0" encoding="utf-8"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/"><s:Body><u:SetAVTransportURI xmlns:u="urn:schemas-upnp-org:service:AVTransport:1"><InstanceID>0</InstanceID><CurrentURI>${escapeXml(streamUrl)}</CurrentURI><CurrentURIMetaData>${escapeXml(didl)}</CurrentURIMetaData></u:SetAVTransportURI></s:Body></s:Envelope>`;
    const playEnvelope = `<?xml version="1.0" encoding="utf-8"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/"><s:Body><u:Play xmlns:u="urn:schemas-upnp-org:service:AVTransport:1"><InstanceID>0</InstanceID><Speed>1</Speed></u:Play></s:Body></s:Envelope>`;

    try {
      const setRes = await fetch(device.controlUrl, {
        method: 'POST',
        signal: AbortSignal.timeout(5000),
        headers: {
          'Content-Type': 'text/xml; charset="utf-8"',
          SOAPACTION: '"urn:schemas-upnp-org:service:AVTransport:1#SetAVTransportURI"',
        },
        body: setUriEnvelope,
      });
      if (!setRes.ok) {
        res.status(502).json({ error: `${device.name} rejected stream URI (${setRes.status}).` });
        return;
      }

      await fetch(device.controlUrl, {
        method: 'POST',
        signal: AbortSignal.timeout(4000),
        headers: {
          'Content-Type': 'text/xml; charset="utf-8"',
          SOAPACTION: '"urn:schemas-upnp-org:service:AVTransport:1#Play"',
        },
        body: playEnvelope,
      });

      res.json({ ok: true, deviceName: device.name, streamUrl });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : `Unable to reach ${device.name} on LAN.`,
      });
    }
  });

  return {
    attachWatchPartyWebSocket: (httpServer: http.Server) => {
      httpServer.on('upgrade', (req, socket, head) => {
        try {
          const parsed = new URL(req.url || '/', 'http://localhost');
          if (parsed.pathname === '/api/watch-party/ws') {
            watchPartyWss.handleUpgrade(req, socket, head, (ws) => {
              watchPartyWss.emit('connection', ws, req);
            });
          }
        } catch {
          socket.destroy();
        }
      });
    },
  };
}
