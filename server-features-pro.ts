import { spawn } from 'child_process';
import crypto from 'crypto';
import express from 'express';
import type { Request, Response } from 'express';
import fs from 'fs';
import net from 'net';
import os from 'os';
import path from 'path';
import type { FeatureRoutesContext, ServerIndexedEntry } from './server-features';

interface ProStateFile {
  bookmarks: Array<{
    id: string;
    mediaId: string;
    profileId: string;
    positionSec: number;
    label: string;
    createdAt: number;
  }>;
  liveTvPrefs: {
    favoriteChannelIds: string[];
    hiddenChannelIds: string[];
  };
  grabberSchedules: Array<{
    id: string;
    url: string;
    label: string;
    preset: 'best-mp4' | 'audio-mp3' | 'shorts-vertical';
    targetLibrary: 'youtube' | 'gallery' | 'music';
    intervalHours: number;
    enabled: boolean;
    lastRunAt: number | null;
    lastStatus?: string;
    createdAt: number;
  }>;
  webhooks: {
    enabled: boolean;
    url: string;
    events: {
      dvrComplete: boolean;
      grabComplete: boolean;
      shortsOrganized: boolean;
    };
    lastSentAt: number | null;
    lastError?: string;
  };
  radioRecordings: Array<{
    id: string;
    stationId: string;
    stationName: string;
    filePath: string;
    status: 'recording' | 'completed' | 'failed';
    startedAt: number;
    stoppedAt?: number;
    fileSizeBytes?: number;
    error?: string;
  }>;
  virtualChannels: Array<{
    id: string;
    name: string;
    sourceLibrary: 'movies' | 'tv' | 'youtube' | 'music';
    itemIds: string[];
    looping: boolean;
    createdAt: number;
  }>;
  watchlist: Array<{
    id: string;
    title: string;
    mediaType: 'movie' | 'tv' | 'anime';
    year?: string;
    posterUrl?: string;
    overview?: string;
    addedAt: number;
    status: 'planned' | 'grabbed';
  }>;
  shares: Array<{
    token: string;
    targetType: 'item' | 'collection';
    targetId: string;
    title: string;
    createdAt: number;
    expiresAt: number;
  }>;
  grabJobs?: Array<{
    id: string;
    url: string;
    title: string;
    mode: 'video' | 'audio' | 'direct';
    formatPreset: 'best-mp4' | '1080p-mp4' | '720p-mp4' | 'audio-mp3' | 'shorts-vertical' | 'direct-file';
    targetLibrary: 'youtube' | 'gallery' | 'music' | 'movies' | 'books';
    engine: 'direct' | 'yt-dlp' | 'bridge';
    status: 'queued' | 'downloading' | 'processing' | 'completed' | 'failed' | 'cancelled';
    progressPct: number;
    downloadedBytes: number;
    totalBytes?: number;
    speedText?: string;
    etaText?: string;
    filename?: string;
    targetDir?: string;
    error?: string;
    createdAt: number;
    updatedAt: number;
  }>;
}

const DEFAULT_PRO_STATE: ProStateFile = {
  bookmarks: [],
  liveTvPrefs: { favoriteChannelIds: [], hiddenChannelIds: [] },
  grabberSchedules: [],
  webhooks: {
    enabled: false,
    url: '',
    events: { dvrComplete: true, grabComplete: true, shortsOrganized: false },
    lastSentAt: null,
  },
  radioRecordings: [],
  virtualChannels: [],
  watchlist: [],
  shares: [],
  grabJobs: [],
};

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
  if (host.startsWith('169.254.') || host.startsWith('fe80:')) return true;
  if (allowLanStreams) return false;
  if (host === 'localhost' || host === '::1' || host.endsWith('.localhost')) return true;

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
    throw new Error('Only http and https URLs are allowed.');
  }
  if (isPrivateOrBlockedHost(parsed.hostname, allowLanStreams)) {
    throw new Error('Blocked internal or metadata host address.');
  }
  return parsed;
}

function getAllLibraryRootEntries(config: any): Array<{ library: string; path: string }> {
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
    const rawArr: string[] = Array.isArray(config?.[arrKey]) ? config[arrKey] : [];
    const single = typeof config?.[singleKey] === 'string' ? config[singleKey] : '';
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
    const targetParent = fs.existsSync(candidatePath)
      ? fs.realpathSync(candidatePath)
      : path.join(fs.realpathSync(path.dirname(candidatePath)), path.basename(candidatePath));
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

function sanitizeFilenameSegment(raw: string): string {
  return (
    path
      .basename(raw)
      .replace(/[<>:"/\\|?*\x00-\x1F]+/g, ' ')
      .replace(/\.\.+/g, '.')
      .replace(/^\.+/, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 140) || `upload_${Date.now()}`
  );
}

function runProcessCapture(
  binary: string,
  args: string[],
  timeoutMs = 15000
): Promise<{ stdout: string; stderr: string; code: number | null }> {
  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let settled = false;
    const child = spawn(binary, args, { shell: false, stdio: ['ignore', 'pipe', 'pipe'] });
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        child.kill('SIGKILL');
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

function cleanMediaTitleGuess(filename: string): { title: string; year?: string; season?: number; episode?: number } {
  const base = path.basename(filename, path.extname(filename));
  const tvMatch = base.match(/^(.*?)[.\s_-]+[sS](\d{1,2})[.\s_-]*[eE](\d{1,3})/);
  if (tvMatch) {
    const show = tvMatch[1]
      .replace(/[._]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    return {
      title: show || base,
      season: Number(tvMatch[2]),
      episode: Number(tvMatch[3]),
    };
  }
  const yearMatch = base.match(/\b(19\d{2}|20\d{2})\b/);
  const year = yearMatch ? yearMatch[1] : undefined;
  let cleaned = base;
  if (yearMatch && typeof yearMatch.index === 'number') {
    cleaned = base.slice(0, yearMatch.index);
  }
  cleaned = cleaned
    .replace(/\b(2160p|1080p|720p|480p|4k|web-?dl|webrip|bluray|bdrip|x264|x265|hevc|aac|dts|hdr|remux|yify|rarbg)\b.*/i, '')
    .replace(/[._]+/g, ' ')
    .replace(/[\[\]()-]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return { title: cleaned || base, year };
}

function getMimeTypeForShare(ext: string): string {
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
    case '.mp3':
      return 'audio/mpeg';
    case '.flac':
      return 'audio/flac';
    case '.m4a':
    case '.m4b':
      return 'audio/mp4';
    case '.ogg':
    case '.opus':
      return 'audio/ogg';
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

export function registerOmniGridProRoutes(ctx: FeatureRoutesContext) {
  const {
    app,
    DATA_DIR,
    writeJsonAtomic,
    loadServerConfig,
    saveServerConfig,
    resolveBinaryPath,
    scanAllServerLibraries,
    ensureServerIndexPopulated,
    serverFileIndex,
  } = ctx;

  const PRO_STATE_FILE = path.join(DATA_DIR, 'omnigrid-pro.json');
  const EXTRA_STATE_FILE = path.join(DATA_DIR, 'omnigrid-extra.json');
  const THUMBS_DIR = path.join(DATA_DIR, 'thumbs');
  if (!fs.existsSync(THUMBS_DIR)) fs.mkdirSync(THUMBS_DIR, { recursive: true });

  const loadProState = (): ProStateFile => {
    try {
      if (fs.existsSync(PRO_STATE_FILE)) {
        const parsed = JSON.parse(fs.readFileSync(PRO_STATE_FILE, 'utf8')) as Partial<ProStateFile>;
        const rawJobs = Array.isArray(parsed.grabJobs) ? parsed.grabJobs : [];
        const normalizedJobs = rawJobs.slice(0, 60).map((job) =>
          job.status === 'queued' || job.status === 'downloading' || job.status === 'processing'
            ? {
                ...job,
                status: 'failed' as const,
                error: job.error || 'Interrupted by server restart.',
                updatedAt: Date.now(),
              }
            : job
        );
        return {
          bookmarks: Array.isArray(parsed.bookmarks) ? parsed.bookmarks : [],
          liveTvPrefs: parsed.liveTvPrefs || DEFAULT_PRO_STATE.liveTvPrefs,
          grabberSchedules: Array.isArray(parsed.grabberSchedules) ? parsed.grabberSchedules : [],
          webhooks: { ...DEFAULT_PRO_STATE.webhooks, ...(parsed.webhooks || {}) },
          radioRecordings: Array.isArray(parsed.radioRecordings) ? parsed.radioRecordings : [],
          virtualChannels: Array.isArray(parsed.virtualChannels) ? parsed.virtualChannels : [],
          watchlist: Array.isArray(parsed.watchlist) ? parsed.watchlist : [],
          shares: Array.isArray(parsed.shares) ? parsed.shares : [],
          grabJobs: normalizedJobs,
        };
      }
    } catch {
      // fallback
    }
    return { ...DEFAULT_PRO_STATE, grabJobs: [] };
  };

  let proState = loadProState();
  if (!Array.isArray(proState.grabJobs)) proState.grabJobs = [];
  const persistProState = () => {
    if (proState.grabJobs && proState.grabJobs.length > 60) {
      proState.grabJobs = proState.grabJobs.slice(0, 60);
    }
    writeJsonAtomic(PRO_STATE_FILE, proState);
  };

  const chapterCache = new Map<string, Array<{ index: number; title: string; startSec: number; endSec: number; kind?: string }>>();
  const activeRadioRecProcesses = new Map<string, ReturnType<typeof spawn>>();
  const activeGrabControllers = new Map<string, { abort: () => void }>();
  let cachedYtDlp: { checkedAt: number; bin: string | null; prefixArgs: string[]; command: string | null } | null = null;

  const resolveYtDlpCommand = async (): Promise<{ bin: string | null; prefixArgs: string[]; command: string | null }> => {
    if (cachedYtDlp && Date.now() - cachedYtDlp.checkedAt < 60_000) {
      return cachedYtDlp;
    }
    const envBin = String(process.env.YTDLP_PATH || '').trim();
    const candidates: Array<{ bin: string; prefixArgs: string[]; label: string }> = [];
    const seen = new Set<string>();
    const add = (bin: string, prefixArgs: string[] = [], label?: string) => {
      const k = `${bin}::${prefixArgs.join(' ')}`;
      if (!bin || seen.has(k)) return;
      seen.add(k);
      candidates.push({ bin, prefixArgs, label: label || [bin, ...prefixArgs].join(' ') });
    };

    if (envBin) add(envBin);
    add('yt-dlp');
    add('/usr/local/bin/yt-dlp');
    add('/usr/bin/yt-dlp');
    add('/bin/yt-dlp');
    add('/snap/bin/yt-dlp');
    add('/opt/homebrew/bin/yt-dlp');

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

    for (const h of homeBases) {
      add(path.join(h, '.local/bin/yt-dlp'));
      add(path.join(h, '.local/pipx/venvs/yt-dlp/bin/yt-dlp'));
      add(path.join(h, '.local/share/pipx/venvs/yt-dlp/bin/yt-dlp'));
    }

    const appRoots = new Set<string>([process.cwd(), path.dirname(process.cwd()), '/opt', '/srv', '/app', ...homeBases]);
    const relVenvs = [
      'venv/bin/yt-dlp',
      '.venv/bin/yt-dlp',
      'mediagrabber/venv/bin/yt-dlp',
      'mediagrabber/.venv/bin/yt-dlp',
      'MediaGrabber/venv/bin/yt-dlp',
      'MediaGrabber/.venv/bin/yt-dlp',
    ];
    for (const rootDir of appRoots) {
      for (const rel of relVenvs) add(path.join(rootDir, rel));
      try {
        if (fs.existsSync(rootDir)) {
          for (const entry of fs.readdirSync(rootDir, { withFileTypes: true })) {
            if (!entry.isDirectory()) continue;
            const n = entry.name.toLowerCase();
            if (n.includes('mediagrab') || n.includes('yt-dlp') || n.includes('ytdlp') || n === 'venv' || n === '.venv') {
              const base = path.join(rootDir, entry.name);
              add(path.join(base, 'bin/yt-dlp'));
              add(path.join(base, 'venv/bin/yt-dlp'));
              add(path.join(base, '.venv/bin/yt-dlp'));
              add(path.join(base, 'bin/python3'), ['-m', 'yt_dlp']);
              add(path.join(base, 'venv/bin/python3'), ['-m', 'yt_dlp']);
            }
          }
        }
      } catch {
        // ignore
      }
    }

    add('python3', ['-m', 'yt_dlp']);
    add('/usr/bin/python3', ['-m', 'yt_dlp']);

    for (const c of candidates) {
      if (c.bin.startsWith('/') && !fs.existsSync(c.bin)) continue;
      const res = await runProcessCapture(c.bin, [...c.prefixArgs, '--version'], 4000);
      if (res.code === 0 && res.stdout.trim()) {
        cachedYtDlp = { checkedAt: Date.now(), bin: c.bin, prefixArgs: c.prefixArgs, command: c.label };
        return cachedYtDlp;
      }
    }
    cachedYtDlp = { checkedAt: Date.now(), bin: null, prefixArgs: [], command: null };
    return cachedYtDlp;
  };

  type GrabLib = 'youtube' | 'gallery' | 'music' | 'movies' | 'books';
  type GrabPreset = 'best-mp4' | '1080p-mp4' | '720p-mp4' | 'audio-mp3' | 'shorts-vertical' | 'direct-file';

  const LIBRARY_CONFIG_KEY_MAP: Record<GrabLib, { arrKey: string; singleKey: string }> = {
    youtube: { arrKey: 'youtubeDirs', singleKey: 'youtubeDir' },
    gallery: { arrKey: 'galleryDirs', singleKey: 'galleryDir' },
    music: { arrKey: 'musicDirs', singleKey: 'musicDir' },
    movies: { arrKey: 'moviesDirs', singleKey: 'moviesDir' },
    books: { arrKey: 'booksDirs', singleKey: 'booksDir' },
  };

  const resolveGrabTargetDir = (targetLibrary: GrabLib): string => {
    const cfg = loadServerConfig();
    const roots = getAllLibraryRootEntries(cfg);
    const existing = roots.find((r) => r.library === targetLibrary);
    if (existing) {
      if (!fs.existsSync(existing.path)) {
        fs.mkdirSync(existing.path, { recursive: true });
      }
      return existing.path;
    }
    const managedDir = path.resolve(path.join(DATA_DIR, 'downloads', targetLibrary));
    if (!fs.existsSync(managedDir)) {
      fs.mkdirSync(managedDir, { recursive: true });
    }
    const keyMeta = LIBRARY_CONFIG_KEY_MAP[targetLibrary];
    if (saveServerConfig && keyMeta) {
      try {
        saveServerConfig({
          [keyMeta.singleKey]: managedDir,
          [keyMeta.arrKey]: [managedDir],
        });
      } catch {
        // non-fatal
      }
    }
    return managedDir;
  };

  const isDirectMediaUrl = (rawUrl: string, mode?: string, preset?: string): boolean => {
    if (mode === 'direct' || preset === 'direct-file') return true;
    try {
      const u = new URL(rawUrl);
      const p = u.pathname.toLowerCase();
      return /\.(mp4|m4v|mkv|webm|mov|avi|mp3|m4a|m4b|flac|ogg|opus|wav|aac|epub|pdf|cbz|cbr|jpg|jpeg|png|webp)$/i.test(
        p
      );
    } catch {
      return false;
    }
  };

  const inferExtensionFromContentType = (ct: string | null, fallbackMode: 'video' | 'audio' | 'direct'): string => {
    const lower = String(ct || '').toLowerCase();
    if (lower.includes('audio/mpeg')) return '.mp3';
    if (lower.includes('audio/mp4') || lower.includes('audio/aac')) return '.m4a';
    if (lower.includes('audio/flac')) return '.flac';
    if (lower.includes('audio/ogg')) return '.ogg';
    if (lower.includes('audio/wav')) return '.wav';
    if (lower.includes('video/mp4')) return '.mp4';
    if (lower.includes('video/webm')) return '.webm';
    if (lower.includes('video/x-matroska')) return '.mkv';
    if (lower.includes('video/quicktime')) return '.mov';
    if (lower.includes('application/epub+zip')) return '.epub';
    if (lower.includes('application/pdf')) return '.pdf';
    if (lower.includes('image/jpeg')) return '.jpg';
    if (lower.includes('image/png')) return '.png';
    if (lower.includes('image/webp')) return '.webp';
    return fallbackMode === 'audio' ? '.mp3' : '.mp4';
  };

  const executeDirectGrabJob = async (
    job: NonNullable<ProStateFile['grabJobs']>[number],
    targetDir: string,
    signal: AbortSignal
  ) => {
    let currentUrl = assertSafeExternalUrl(job.url, false).toString();
    let response: globalThis.Response | null = null;
    for (let hop = 0; hop < 6; hop += 1) {
      const res = await fetch(currentUrl, {
        method: 'GET',
        redirect: 'manual',
        signal,
        headers: {
          'User-Agent': 'OmniGrid-MediaServer/1.0',
        },
      });
      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get('location');
        if (!loc) throw new Error(`Redirect (${res.status}) missing Location header.`);
        const nextResolved = new URL(loc, currentUrl).toString();
        currentUrl = assertSafeExternalUrl(nextResolved, false).toString();
        continue;
      }
      response = res;
      break;
    }
    if (!response) throw new Error('Too many redirects while downloading media.');
    if (!response.ok || !response.body) {
      throw new Error(`Remote server returned HTTP ${response.status}`);
    }

    const totalBytes = Number(response.headers.get('content-length') || 0) || undefined;
    const contentDisposition = response.headers.get('content-disposition') || '';
    const cdMatch = contentDisposition.match(/filename\*?=(?:UTF-8'')?["']?([^"';\n]+)["']?/i);
    const urlPathName = path.basename(new URL(currentUrl).pathname || '');
    const rawName = cdMatch?.[1]
      ? decodeURIComponent(cdMatch[1])
      : urlPathName || job.title || `grab_${job.id}`;
    let safeName = sanitizeFilenameSegment(rawName);
    if (!path.extname(safeName)) {
      safeName += inferExtensionFromContentType(response.headers.get('content-type'), job.mode);
    }

    let finalPath = path.resolve(targetDir, safeName);
    if (!isRealPathInsideRoots(finalPath, [targetDir])) {
      throw new Error('Blocked unsafe download path outside library root.');
    }
    if (fs.existsSync(finalPath)) {
      const ext = path.extname(safeName);
      const base = path.basename(safeName, ext);
      finalPath = path.resolve(targetDir, `${base}_${Date.now().toString().slice(-5)}${ext}`);
      if (!isRealPathInsideRoots(finalPath, [targetDir])) {
        throw new Error('Blocked unsafe download path outside library root.');
      }
    }

    const partPath = `${finalPath}.part`;
    job.filename = path.basename(finalPath);
    job.totalBytes = totalBytes;
    job.status = 'downloading';
    job.updatedAt = Date.now();
    persistProState();

    const writeStream = fs.createWriteStream(partPath);
    const reader = response.body.getReader();
    let downloaded = 0;
    let lastPersistAt = Date.now();

    try {
      while (true) {
        if (signal.aborted) {
          throw new Error('Cancelled by user.');
        }
        const { done, value } = await reader.read();
        if (done) break;
        if (value && value.byteLength > 0) {
          await new Promise<void>((resolve, reject) => {
            writeStream.write(Buffer.from(value), (err) => (err ? reject(err) : resolve()));
          });
          downloaded += value.byteLength;
          job.downloadedBytes = downloaded;
          if (totalBytes && totalBytes > 0) {
            job.progressPct = Math.min(99, Math.round((downloaded / totalBytes) * 100));
          } else {
            job.progressPct = Math.min(95, Math.max(5, Math.round(Math.log10(downloaded + 10) * 12)));
          }
          if (Date.now() - lastPersistAt > 900) {
            job.updatedAt = Date.now();
            persistProState();
            lastPersistAt = Date.now();
          }
        }
      }
      await new Promise<void>((resolve, reject) => {
        writeStream.end((err?: Error | null) => (err ? reject(err) : resolve()));
      });
      fs.renameSync(partPath, finalPath);
    } catch (err) {
      try {
        writeStream.destroy();
      } catch {
        // ignore
      }
      try {
        if (fs.existsSync(partPath)) fs.unlinkSync(partPath);
      } catch {
        // ignore
      }
      throw err;
    }
  };

  const enqueueServerGrab = async (params: {
    url: string;
    title?: string;
    mode?: 'video' | 'audio' | 'direct';
    formatPreset?: GrabPreset;
    targetLibrary?: GrabLib;
    embedSubtitles?: boolean;
    sponsorblock?: boolean;
    playlistMode?: 'single' | 'playlist';
  }) => {
    const safeUrl = assertSafeExternalUrl(params.url, false).toString();
    const targetLibrary: GrabLib = params.targetLibrary || 'youtube';
    const mode: 'video' | 'audio' | 'direct' =
      params.mode || (params.formatPreset === 'audio-mp3' ? 'audio' : 'video');
    const formatPreset: GrabPreset =
      params.formatPreset || (mode === 'audio' ? 'audio-mp3' : mode === 'direct' ? 'direct-file' : 'best-mp4');

    const targetDir = resolveGrabTargetDir(targetLibrary);
    const directCandidate = isDirectMediaUrl(safeUrl, mode, formatPreset);
    const ytDlpCmd = directCandidate ? null : await resolveYtDlpCommand();

    let engine: 'direct' | 'yt-dlp' | 'bridge' = directCandidate
      ? 'direct'
      : ytDlpCmd?.bin
      ? 'yt-dlp'
      : 'direct';

    const cfg = loadServerConfig();
    const bridgeUrl = String(cfg.bridgeUrl || '').trim().replace(/\/+$/, '');
    if (!directCandidate && !ytDlpCmd?.bin && bridgeUrl) {
      engine = 'bridge';
    }

    const jobTitle =
      String(params.title || '').trim().slice(0, 120) ||
      (() => {
        try {
          const u = new URL(safeUrl);
          const base = path.basename(u.pathname);
          return base && base !== '/' ? decodeURIComponent(base).slice(0, 90) : u.hostname;
        } catch {
          return 'Grab Job';
        }
      })();

    const job: NonNullable<ProStateFile['grabJobs']>[number] = {
      id: `grab_${crypto.randomBytes(5).toString('hex')}`,
      url: safeUrl,
      title: jobTitle,
      mode,
      formatPreset,
      targetLibrary,
      engine,
      status: 'queued',
      progressPct: 0,
      downloadedBytes: 0,
      targetDir,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };

    proState.grabJobs = [job, ...(proState.grabJobs || [])].slice(0, 60);
    persistProState();

    // Launch background worker
    void (async () => {
      const controller = new AbortController();
      let activeChild: ReturnType<typeof spawn> | null = null;
      activeGrabControllers.set(job.id, {
        abort: () => {
          controller.abort();
          if (activeChild && !activeChild.killed) {
            activeChild.kill('SIGTERM');
          }
        },
      });

      try {
        if (engine === 'direct') {
          if (!directCandidate && !ytDlpCmd?.bin) {
            throw new Error(
              'Install yt-dlp on the host server or connect MediaGrabber Bridge in Settings to grab video pages (direct .mp4/.mp3/.epub/.pdf URLs work natively).'
            );
          }
          await executeDirectGrabJob(job, targetDir, controller.signal);
          job.status = 'completed';
          job.progressPct = 100;
          job.updatedAt = Date.now();
          persistProState();
          await scanAllServerLibraries(loadServerConfig()).catch(() => {});
          if (proState.webhooks.events.grabComplete) {
            void fireWebhook('Server Grab Complete', `${job.filename || job.title} → ${job.targetLibrary}`);
          }
        } else if (engine === 'bridge') {
          job.status = 'processing';
          job.updatedAt = Date.now();
          persistProState();
          const targetBridge = assertSafeExternalUrl(`${bridgeUrl}/api/omnigrid/grab`, true);
          const headers: Record<string, string> = { 'Content-Type': 'application/json' };
          if (cfg.bridgeToken) headers.Authorization = `Bearer ${cfg.bridgeToken}`;
          const apiRes = await fetch(targetBridge.toString(), {
            method: 'POST',
            signal: controller.signal,
            headers,
            body: JSON.stringify({
              url: job.url,
              mode: job.mode === 'audio' ? 'audio' : 'video',
              target_library: job.targetLibrary,
              options: {
                embed_subtitles: params.embedSubtitles !== false,
                sponsorblock: Boolean(params.sponsorblock),
                playlist_mode: params.playlistMode || 'single',
                target_library: job.targetLibrary,
                destination: job.targetLibrary,
                is_short: job.targetLibrary === 'gallery' || job.formatPreset === 'shorts-vertical',
              },
            }),
          });
          if (!apiRes.ok) {
            throw new Error(`MediaGrabber Bridge returned HTTP ${apiRes.status}`);
          }
          job.status = 'completed';
          job.progressPct = 100;
          job.updatedAt = Date.now();
          persistProState();
        } else if (ytDlpCmd?.bin) {
          job.status = 'downloading';
          job.updatedAt = Date.now();
          persistProState();

          const ffmpegResolved = await resolveBinaryPath(cfg.transcoding?.ffmpegPath || 'ffmpeg', 'ffmpeg');
          const outTemplate = path.join(targetDir, '%(title).100B [%(id)s].%(ext)s');
          const ytArgs: string[] = [
            ...ytDlpCmd.prefixArgs,
            '--newline',
            '--progress',
            '--no-mtime',
            '--restrict-filenames',
            params.playlistMode === 'playlist' ? '--yes-playlist' : '--no-playlist',
            '-o',
            outTemplate,
          ];
          if (ffmpegResolved.path) {
            ytArgs.push('--ffmpeg-location', path.dirname(ffmpegResolved.path));
          }
          if (job.formatPreset === 'audio-mp3' || job.mode === 'audio') {
            ytArgs.push('-x', '--audio-format', 'mp3', '--audio-quality', '0');
          } else if (job.formatPreset === '1080p-mp4') {
            ytArgs.push(
              '-f',
              'bestvideo[height<=1080]+bestaudio/best[height<=1080]/best',
              '--merge-output-format',
              'mp4'
            );
          } else if (job.formatPreset === '720p-mp4') {
            ytArgs.push(
              '-f',
              'bestvideo[height<=720]+bestaudio/best[height<=720]/best',
              '--merge-output-format',
              'mp4'
            );
          } else {
            ytArgs.push(
              '-f',
              'bestvideo[ext=mp4]+bestaudio[ext=m4a]/best[ext=mp4]/best',
              '--merge-output-format',
              'mp4'
            );
            if (params.embedSubtitles) {
              ytArgs.push('--embed-subs');
            }
          }
          if (params.sponsorblock) {
            ytArgs.push('--sponsorblock-remove', 'sponsor');
          }
          ytArgs.push(job.url);

          await new Promise<void>((resolve, reject) => {
            const child = spawn(ytDlpCmd.bin!, ytArgs, {
              shell: false,
              stdio: ['ignore', 'pipe', 'pipe'],
            });
            activeChild = child;
            let stderrBuf = '';
            let lastUpdate = Date.now();

            const parseOutputLine = (line: string) => {
              const progMatch = line.match(/\[download\]\s+(\d+(?:\.\d+)?)%(?:\s+of\s+~?\s*([^\s]+))?(?:\s+at\s+([^\s]+))?(?:\s+ETA\s+([^\s]+))?/);
              if (progMatch) {
                job.progressPct = Math.min(99, Math.round(Number(progMatch[1]) || 0));
                if (progMatch[3]) job.speedText = progMatch[3];
                if (progMatch[4]) job.etaText = progMatch[4];
              }
              const destMatch = line.match(/\[(?:download|Merger|ExtractAudio)\]\s+Destination:\s+(.+)/);
              if (destMatch && destMatch[1]) {
                const candidate = path.basename(destMatch[1].trim());
                if (candidate) job.filename = candidate;
              }
              const mergeMatch = line.match(/\[Merger\]\s+Merging formats into\s+"([^"]+)"/);
              if (mergeMatch && mergeMatch[1]) {
                job.filename = path.basename(mergeMatch[1].trim());
                job.status = 'processing';
              }
              if (Date.now() - lastUpdate > 900) {
                job.updatedAt = Date.now();
                persistProState();
                lastUpdate = Date.now();
              }
            };

            child.stdout?.on('data', (chunk) => {
              const lines = chunk.toString().split(/\r?\n/);
              for (const l of lines) if (l.trim()) parseOutputLine(l);
            });
            child.stderr?.on('data', (chunk) => {
              const text = chunk.toString();
              if (stderrBuf.length < 16384) stderrBuf += text;
              for (const l of text.split(/\r?\n/)) if (l.trim()) parseOutputLine(l);
            });
            child.on('error', (err) => reject(err));
            child.on('close', (code) => {
              if (controller.signal.aborted) {
                reject(new Error('Cancelled by user.'));
              } else if (code === 0) {
                resolve();
              } else {
                const lastLine =
                  stderrBuf
                    .split(/\r?\n/)
                    .map((s) => s.trim())
                    .filter(Boolean)
                    .slice(-1)[0] || `yt-dlp exited with code ${code}`;
                reject(new Error(lastLine));
              }
            });
          });

          job.status = 'completed';
          job.progressPct = 100;
          job.etaText = undefined;
          job.updatedAt = Date.now();
          persistProState();
          await scanAllServerLibraries(loadServerConfig()).catch(() => {});
          if (proState.webhooks.events.grabComplete) {
            void fireWebhook('Server Grab Complete', `${job.filename || job.title} → ${job.targetLibrary}`);
          }
        }
      } catch (err) {
        if (controller.signal.aborted || job.status === 'cancelled') {
          job.status = 'cancelled';
          job.error = undefined;
        } else {
          job.status = 'failed';
          job.error = err instanceof Error ? err.message : 'Grab failed.';
        }
        job.updatedAt = Date.now();
        persistProState();
      } finally {
        activeGrabControllers.delete(job.id);
      }
    })();

    return job;
  };

  const fireWebhook = async (eventTitle: string, message: string) => {
    if (!proState.webhooks.enabled || !proState.webhooks.url.trim()) return;
    try {
      const safeUrl = assertSafeExternalUrl(proState.webhooks.url, false);
      const isDiscord = safeUrl.hostname.includes('discord.com');
      const body = isDiscord
        ? JSON.stringify({ content: `**OmniGrid — ${eventTitle}**\n${message}` })
        : JSON.stringify({ title: `OmniGrid: ${eventTitle}`, message, timestamp: new Date().toISOString() });
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      const res = await fetch(safeUrl.toString(), {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          Title: `OmniGrid: ${eventTitle}`,
        },
        body,
      });
      clearTimeout(timer);
      proState.webhooks.lastSentAt = Date.now();
      proState.webhooks.lastError = res.ok ? undefined : `HTTP ${res.status}`;
      persistProState();
    } catch (err) {
      proState.webhooks.lastError = err instanceof Error ? err.message : 'Webhook failed';
      persistProState();
    }
  };

  // ==========================================================================
  // 1. VIDEO / AUDIOBOOK CHAPTERS & SKIP INTRO MARKERS
  // ==========================================================================
  app.get('/api/server/chapters', async (req: Request, res: Response) => {
    const id = String(req.query.id || '').trim();
    if (!id) {
      res.status(400).json({ error: 'id parameter required' });
      return;
    }
    await ensureServerIndexPopulated();
    const entry = serverFileIndex.get(id);
    if (!entry) {
      res.json({ chapters: [] });
      return;
    }
    const cached = chapterCache.get(id);
    if (cached) {
      res.json({ chapters: cached });
      return;
    }

    const cfg = loadServerConfig();
    const probeBin = await resolveBinaryPath(cfg.transcoding?.ffprobePath || '', 'ffprobe');
    if (!probeBin.path) {
      res.json({ chapters: [] });
      return;
    }

    const { stdout } = await runProcessCapture(
      probeBin.path,
      ['-v', 'quiet', '-print_format', 'json', '-show_chapters', entry.filePath],
      10000
    );
    try {
      const parsed = JSON.parse(stdout || '{}') as {
        chapters?: Array<{
          id?: number;
          start_time?: string;
          end_time?: string;
          tags?: { title?: string };
        }>;
      };
      const chapters = (parsed.chapters || []).map((ch, idx) => {
        const title = (ch.tags?.title || `Chapter ${idx + 1}`).trim();
        const lower = title.toLowerCase();
        const kind =
          lower.includes('intro') || lower.includes('opening') || lower === 'op'
            ? 'intro'
            : lower.includes('recap') || lower.includes('previously')
            ? 'recap'
            : lower.includes('credit') || lower.includes('ending') || lower === 'ed'
            ? 'credits'
            : 'chapter';
        return {
          index: idx,
          title,
          startSec: Math.max(0, Number(ch.start_time || 0)),
          endSec: Math.max(0, Number(ch.end_time || 0)),
          kind,
        };
      });
      chapterCache.set(id, chapters);
      res.json({ chapters });
    } catch {
      res.json({ chapters: [] });
    }
  });

  // ==========================================================================
  // 2. HARDWARE TRANSCODE CAPABILITY PROBE
  // ==========================================================================
  app.get('/api/admin/transcoding/hw-probe', async (_req: Request, res: Response) => {
    const cfg = loadServerConfig();
    const ff = await resolveBinaryPath(cfg.transcoding?.ffmpegPath || '', 'ffmpeg');
    const driDevices: string[] = [];
    try {
      if (fs.existsSync('/dev/dri')) {
        for (const name of fs.readdirSync('/dev/dri')) {
          if (name.startsWith('render') || name.startsWith('card')) driDevices.push(`/dev/dri/${name}`);
        }
      }
    } catch {
      // non-linux
    }
    if (!ff.path) {
      res.json({
        ffmpegAvailable: false,
        recommendedEncoder: 'none',
        encoders: { vaapi: false, qsv: false, nvenc: false, videotoolbox: false, libx264: false },
        driDevices,
      });
      return;
    }

    const { stdout } = await runProcessCapture(ff.path, ['-hide_banner', '-encoders'], 8000);
    const vaapi = /h264_vaapi/.test(stdout) && driDevices.length > 0;
    const qsv = /h264_qsv/.test(stdout) && driDevices.length > 0;
    const nvenc = /h264_nvenc/.test(stdout);
    const videotoolbox = /h264_videotoolbox/.test(stdout);
    const libx264 = /libx264/.test(stdout);
    const recommendedEncoder = qsv
      ? 'h264_qsv'
      : vaapi
      ? 'h264_vaapi'
      : nvenc
      ? 'h264_nvenc'
      : videotoolbox
      ? 'h264_videotoolbox'
      : libx264
      ? 'libx264'
      : 'copy';

    res.json({
      ffmpegAvailable: true,
      recommendedEncoder,
      encoders: { vaapi, qsv, nvenc, videotoolbox, libx264 },
      driDevices,
    });
  });

  // ==========================================================================
  // 3. SEEK BAR SPRITE THUMBNAILS + WEBVTT
  // ==========================================================================
  const ensureSpriteForId = async (entry: ServerIndexedEntry, durationSec: number): Promise<string | null> => {
    const safeId = entry.id.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64);
    const spritePath = path.join(THUMBS_DIR, `${safeId}.jpg`);
    if (fs.existsSync(spritePath) && fs.statSync(spritePath).size > 256) {
      return spritePath;
    }
    const cfg = loadServerConfig();
    const ff = await resolveBinaryPath(cfg.transcoding?.ffmpegPath || '', 'ffmpeg');
    if (!ff.path) return null;

    const totalFrames = 20; // 5x4 grid
    const interval = Math.max(2, Math.floor(Math.max(40, durationSec) / totalFrames));
    await runProcessCapture(
      ff.path,
      [
        '-y',
        '-i',
        entry.filePath,
        '-vf',
        `fps=1/${interval},scale=160:90:force_original_aspect_ratio=decrease,pad=160:90:(ow-iw)/2:(oh-ih)/2,tile=5x4`,
        '-frames:v',
        '1',
        '-q:v',
        '6',
        spritePath,
      ],
      20000
    );
    return fs.existsSync(spritePath) ? spritePath : null;
  };

  app.get('/api/server/thumbnails/sprite', async (req: Request, res: Response) => {
    const id = String(req.query.id || '').trim();
    const durationSec = Math.max(20, Number(req.query.duration || 1200));
    await ensureServerIndexPopulated();
    const entry = serverFileIndex.get(id);
    if (!entry) {
      res.status(404).end();
      return;
    }
    const sprite = await ensureSpriteForId(entry, durationSec);
    if (!sprite) {
      res.status(404).end();
      return;
    }
    res.setHeader('Content-Type', 'image/jpeg');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    fs.createReadStream(sprite).pipe(res);
  });

  app.get('/api/server/thumbnails/cues', async (req: Request, res: Response) => {
    const id = String(req.query.id || '').trim();
    const durationSec = Math.max(20, Number(req.query.duration || 1200));
    await ensureServerIndexPopulated();
    const entry = serverFileIndex.get(id);
    if (!entry) {
      res.json({ spriteUrl: '', cues: [] });
      return;
    }
    const sprite = await ensureSpriteForId(entry, durationSec);
    if (!sprite) {
      res.json({ spriteUrl: '', cues: [] });
      return;
    }
    const totalFrames = 20;
    const interval = Math.max(2, Math.floor(Math.max(40, durationSec) / totalFrames));
    const cues = Array.from({ length: totalFrames }, (_, idx) => ({
      startSec: idx * interval,
      endSec: (idx + 1) * interval,
      x: (idx % 5) * 160,
      y: Math.floor(idx / 5) * 90,
      w: 160,
      h: 90,
    }));
    res.json({
      spriteUrl: `/api/server/thumbnails/sprite?id=${encodeURIComponent(id)}&duration=${durationSec}`,
      cues,
    });
  });

  // ==========================================================================
  // 4. TIMESTAMP BOOKMARKS
  // ==========================================================================
  app.get('/api/server/bookmarks', (req: Request, res: Response) => {
    const mediaId = String(req.query.mediaId || '').trim();
    const profileId = String(req.query.profileId || 'default').trim();
    const filtered = proState.bookmarks.filter(
      (b) => (!mediaId || b.mediaId === mediaId) && b.profileId === profileId
    );
    res.json({ bookmarks: filtered });
  });

  app.post('/api/server/bookmarks', (req: Request, res: Response) => {
    const body = (req.body || {}) as {
      mediaId?: string;
      profileId?: string;
      positionSec?: number;
      label?: string;
    };
    const mediaId = String(body.mediaId || '').trim();
    if (!mediaId) {
      res.status(400).json({ error: 'mediaId required' });
      return;
    }
    const entry = {
      id: `bm_${crypto.randomBytes(5).toString('hex')}`,
      mediaId,
      profileId: String(body.profileId || 'default').trim(),
      positionSec: Math.max(0, Number(body.positionSec || 0)),
      label: String(body.label || 'Bookmark').trim().slice(0, 80) || 'Bookmark',
      createdAt: Date.now(),
    };
    proState.bookmarks.unshift(entry);
    persistProState();
    res.json({
      bookmark: entry,
      bookmarks: proState.bookmarks.filter(
        (b) => b.mediaId === mediaId && b.profileId === entry.profileId
      ),
    });
  });

  app.delete('/api/server/bookmarks/:id', (req: Request, res: Response) => {
    const id = String(req.params.id || '').trim();
    proState.bookmarks = proState.bookmarks.filter((b) => b.id !== id);
    persistProState();
    res.json({ ok: true });
  });

  // ==========================================================================
  // 5. LIVE TV FAVORITES & HIDDEN CHANNEL PREFS
  // ==========================================================================
  app.get('/api/server/livetv/prefs', (_req: Request, res: Response) => {
    res.json({ prefs: proState.liveTvPrefs });
  });

  app.put('/api/server/livetv/prefs', (req: Request, res: Response) => {
    const body = (req.body || {}) as {
      favoriteChannelIds?: string[];
      hiddenChannelIds?: string[];
    };
    proState.liveTvPrefs = {
      favoriteChannelIds: Array.isArray(body.favoriteChannelIds)
        ? body.favoriteChannelIds.map(String)
        : proState.liveTvPrefs.favoriteChannelIds,
      hiddenChannelIds: Array.isArray(body.hiddenChannelIds)
        ? body.hiddenChannelIds.map(String)
        : proState.liveTvPrefs.hiddenChannelIds,
    };
    persistProState();
    res.json({ prefs: proState.liveTvPrefs });
  });

  // ==========================================================================
  // 5B. BUILT-IN SERVER GRAB ENGINE (Direct Media + yt-dlp + Optional Bridge)
  // ==========================================================================
  app.get('/api/server/grab', async (_req: Request, res: Response) => {
    const cfg = loadServerConfig();
    const ytDlp = await resolveYtDlpCommand();
    const ffmpegResolved = await resolveBinaryPath(cfg.transcoding?.ffmpegPath || 'ffmpeg', 'ffmpeg');
    const roots = getAllLibraryRootEntries(cfg);
    const targetDirs: Partial<Record<GrabLib, string>> = {};
    for (const lib of ['youtube', 'gallery', 'music', 'movies', 'books'] as const) {
      targetDirs[lib] =
        roots.find((r) => r.library === lib)?.path ||
        path.resolve(path.join(DATA_DIR, 'downloads', lib));
    }
    res.json({
      jobs: proState.grabJobs || [],
      ytDlp: {
        available: Boolean(ytDlp.bin),
        command: ytDlp.command,
      },
      ffmpegAvailable: Boolean(ffmpegResolved.path),
      targetDirs,
      bridgeConfigured: Boolean(String(cfg.bridgeUrl || '').trim()),
    });
  });

  app.post('/api/server/grab', async (req: Request, res: Response) => {
    const body = (req.body || {}) as {
      url?: string;
      urls?: string[];
      mode?: 'video' | 'audio' | 'direct';
      target_library?: GrabLib;
      format_preset?: GrabPreset;
      options?: {
        embed_subtitles?: boolean;
        sponsorblock?: boolean;
        playlist_mode?: 'single' | 'playlist';
        target_library?: GrabLib;
        destination?: GrabLib;
        is_short?: boolean;
        title?: string;
      };
    };

    const rawUrls = Array.isArray(body.urls)
      ? body.urls
      : body.url
      ? [body.url]
      : [];
    const cleanedUrls = rawUrls.map((u) => String(u || '').trim()).filter(Boolean);
    if (cleanedUrls.length === 0) {
      res.status(400).json({ error: 'At least one valid http(s) URL is required.' });
      return;
    }

    const allowedLibs = new Set<GrabLib>(['youtube', 'gallery', 'music', 'movies', 'books']);
    const requestedLib = (body.target_library || body.options?.target_library || body.options?.destination || 'youtube') as GrabLib;
    const targetLibrary: GrabLib = allowedLibs.has(requestedLib) ? requestedLib : 'youtube';

    const createdJobs: NonNullable<ProStateFile['grabJobs']> = [];
    for (const rawUrl of cleanedUrls.slice(0, 20)) {
      try {
        assertSafeExternalUrl(rawUrl, false);
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : `Invalid or blocked URL: ${rawUrl}`,
        });
        return;
      }
    }

    for (const rawUrl of cleanedUrls.slice(0, 20)) {
      const job = await enqueueServerGrab({
        url: rawUrl,
        title: body.options?.title,
        mode: body.mode,
        formatPreset: body.format_preset,
        targetLibrary,
        embedSubtitles: body.options?.embed_subtitles,
        sponsorblock: body.options?.sponsorblock,
        playlistMode: body.options?.playlist_mode,
      });
      createdJobs.push(job);
    }

    res.json({
      ok: true,
      jobs: createdJobs,
      queue: proState.grabJobs || [],
      message: `Queued ${createdJobs.length} grab job${createdJobs.length > 1 ? 's' : ''} → ${targetLibrary}`,
    });
  });

  app.post('/api/server/grab/:id/cancel', (req: Request, res: Response) => {
    const job = (proState.grabJobs || []).find((j) => j.id === req.params.id);
    if (!job) {
      res.status(404).json({ error: 'Grab job not found' });
      return;
    }
    const ctrl = activeGrabControllers.get(job.id);
    if (ctrl) {
      ctrl.abort();
    }
    job.status = 'cancelled';
    job.updatedAt = Date.now();
    persistProState();
    res.json({ ok: true, jobs: proState.grabJobs || [] });
  });

  app.delete('/api/server/grab/:id', (req: Request, res: Response) => {
    const ctrl = activeGrabControllers.get(req.params.id);
    if (ctrl) ctrl.abort();
    proState.grabJobs = (proState.grabJobs || []).filter((j) => j.id !== req.params.id);
    persistProState();
    res.json({ ok: true, jobs: proState.grabJobs || [] });
  });

  // ==========================================================================
  // 6. GRABBER SCHEDULES (Recurring Playlist / Channel Auto-Sync)
  // ==========================================================================
  app.get('/api/server/grabber-schedules', (_req: Request, res: Response) => {
    res.json({ schedules: proState.grabberSchedules });
  });

  app.post('/api/server/grabber-schedules', (req: Request, res: Response) => {
    const body = (req.body || {}) as {
      url?: string;
      label?: string;
      preset?: 'best-mp4' | 'audio-mp3' | 'shorts-vertical';
      targetLibrary?: 'youtube' | 'gallery' | 'music';
      intervalHours?: number;
    };
    const rawUrl = String(body.url || '').trim();
    try {
      assertSafeExternalUrl(rawUrl, false);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid URL' });
      return;
    }
    const sched = {
      id: `gsched_${crypto.randomBytes(5).toString('hex')}`,
      url: rawUrl,
      label: String(body.label || rawUrl).trim().slice(0, 80),
      preset: body.preset || 'best-mp4',
      targetLibrary: body.targetLibrary || 'youtube',
      intervalHours: Math.max(1, Math.min(168, Number(body.intervalHours || 24))),
      enabled: true,
      lastRunAt: null,
      createdAt: Date.now(),
    };
    proState.grabberSchedules.unshift(sched);
    persistProState();
    res.json({ schedules: proState.grabberSchedules });
  });

  app.post('/api/server/grabber-schedules/:id/run', async (req: Request, res: Response) => {
    const sched = proState.grabberSchedules.find((s) => s.id === req.params.id);
    if (!sched) {
      res.status(404).json({ error: 'Schedule not found' });
      return;
    }
    const cfg = loadServerConfig();
    const bridgeUrl = String(cfg.bridgeUrl || '').trim().replace(/\/+$/, '');
    if (!bridgeUrl) {
      try {
        const job = await enqueueServerGrab({
          url: sched.url,
          title: sched.label,
          mode: sched.preset === 'audio-mp3' ? 'audio' : 'video',
          formatPreset: sched.preset,
          targetLibrary: sched.targetLibrary,
          playlistMode: 'playlist',
        });
        sched.lastRunAt = Date.now();
        sched.lastStatus = `Queued on OmniGrid Server (${job.engine})`;
        persistProState();
        res.json({ ok: true, job, schedules: proState.grabberSchedules });
      } catch (err) {
        sched.lastRunAt = Date.now();
        sched.lastStatus = err instanceof Error ? err.message : 'Local server grab failed';
        persistProState();
        res.status(400).json({ error: sched.lastStatus, schedules: proState.grabberSchedules });
      }
      return;
    }
    try {
      const targetUrl = assertSafeExternalUrl(`${bridgeUrl}/api/omnigrid/grab`, true);
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (cfg.bridgeToken) headers.Authorization = `Bearer ${cfg.bridgeToken}`;
      const apiRes = await fetch(targetUrl.toString(), {
        method: 'POST',
        headers,
        body: JSON.stringify({
          url: sched.url,
          mode: sched.preset === 'audio-mp3' ? 'audio' : 'video',
          target_library: sched.targetLibrary,
          options: {
            playlist_mode: 'playlist',
            target_library: sched.targetLibrary,
            destination: sched.targetLibrary,
            is_short: sched.preset === 'shorts-vertical',
          },
        }),
      });
      sched.lastRunAt = Date.now();
      sched.lastStatus = apiRes.ok ? 'Queued on MediaGrabber Bridge' : `Bridge HTTP ${apiRes.status}`;
      persistProState();
      if (apiRes.ok && proState.webhooks.events.grabComplete) {
        void fireWebhook('Scheduled Grab Queued', `${sched.label} (${sched.preset})`);
      }
      res.json({ ok: apiRes.ok, schedules: proState.grabberSchedules });
    } catch (err) {
      sched.lastRunAt = Date.now();
      sched.lastStatus = err instanceof Error ? err.message : 'Grab failed';
      persistProState();
      res.status(502).json({ error: sched.lastStatus, schedules: proState.grabberSchedules });
    }
  });

  app.delete('/api/server/grabber-schedules/:id', (req: Request, res: Response) => {
    proState.grabberSchedules = proState.grabberSchedules.filter((s) => s.id !== req.params.id);
    persistProState();
    res.json({ schedules: proState.grabberSchedules });
  });

  // ==========================================================================
  // 7. DIRECT BROWSER FILE UPLOADER (Strict Path & Filename Confinement)
  // ==========================================================================
  app.post(
    '/api/server/upload',
    express.raw({ type: '*/*', limit: '512mb' }),
    async (req: Request, res: Response) => {
      const rawFilename = String(req.headers['x-upload-filename'] || '').trim();
      const targetLib = String(req.headers['x-upload-library'] || 'movies').trim().toLowerCase();
      if (!rawFilename || !Buffer.isBuffer(req.body) || req.body.length === 0) {
        res.status(400).json({ error: 'Missing file body or x-upload-filename header.' });
        return;
      }

      const config = loadServerConfig();
      const roots = getAllLibraryRootEntries(config);
      const matchingRoot = roots.find((r) => r.library === targetLib);
      if (!matchingRoot) {
        res.status(400).json({ error: `No directory configured for library "${targetLib}". Configure folders in Settings first.` });
        return;
      }
      if (!fs.existsSync(matchingRoot.path)) {
        fs.mkdirSync(matchingRoot.path, { recursive: true });
      }

      const safeFilename = sanitizeFilenameSegment(rawFilename);
      const destPath = path.resolve(matchingRoot.path, safeFilename);
      if (!isRealPathInsideRoots(destPath, [matchingRoot.path])) {
        res.status(403).json({ error: 'Blocked unsafe upload path outside library root.' });
        return;
      }

      try {
        fs.writeFileSync(destPath, req.body);
        const catalog = await scanAllServerLibraries(config);
        res.json({
          ok: true,
          filePath: destPath,
          filename: safeFilename,
          sizeBytes: req.body.length,
          catalog,
        });
      } catch (err) {
        res.status(500).json({ error: err instanceof Error ? err.message : 'Upload write failed' });
      }
    }
  );

  // ==========================================================================
  // 8. WEBHOOKS & PROFILE ANALYTICS
  // ==========================================================================
  app.get('/api/server/webhooks', (_req: Request, res: Response) => {
    res.json({ config: proState.webhooks });
  });

  app.post('/api/server/webhooks', (req: Request, res: Response) => {
    const body = (req.body || {}) as Partial<ProStateFile['webhooks']>;
    const nextUrl = typeof body.url === 'string' ? body.url.trim() : proState.webhooks.url;
    if (nextUrl) {
      try {
        assertSafeExternalUrl(nextUrl, false);
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Unsafe webhook URL' });
        return;
      }
    }
    proState.webhooks = {
      enabled: typeof body.enabled === 'boolean' ? body.enabled : proState.webhooks.enabled,
      url: nextUrl,
      events: {
        dvrComplete: body.events?.dvrComplete ?? proState.webhooks.events.dvrComplete,
        grabComplete: body.events?.grabComplete ?? proState.webhooks.events.grabComplete,
        shortsOrganized: body.events?.shortsOrganized ?? proState.webhooks.events.shortsOrganized,
      },
      lastSentAt: proState.webhooks.lastSentAt,
      lastError: proState.webhooks.lastError,
    };
    persistProState();
    res.json({ config: proState.webhooks });
  });

  app.post('/api/server/webhooks/test', async (_req: Request, res: Response) => {
    if (!proState.webhooks.url.trim()) {
      res.status(400).json({ error: 'Webhook URL is empty.' });
      return;
    }
    await fireWebhook('Test Notification', 'Your OmniGrid webhook connection is active.');
    res.json({ config: proState.webhooks });
  });

  app.get('/api/server/analytics', async (req: Request, res: Response) => {
    const profileId = String(req.query.profileId || 'default').trim();
    await ensureServerIndexPopulated();
    let profileState: any = { progressMap: {}, readingProgressMap: {}, favorites: [] };
    try {
      if (fs.existsSync(EXTRA_STATE_FILE)) {
        const extra = JSON.parse(fs.readFileSync(EXTRA_STATE_FILE, 'utf8')) as {
          profileStates?: Record<string, any>;
        };
        if (extra.profileStates?.[profileId]) {
          profileState = extra.profileStates[profileId];
        }
      }
    } catch {
      // default empty state
    }

    const progEntries = Object.values(profileState.progressMap || {}) as Array<{
      itemId: string;
      positionSec: number;
      durationSec: number;
      completed?: boolean;
      updatedAt?: number;
    }>;
    const readEntries = Object.values(profileState.readingProgressMap || {}) as Array<{
      pageIndex?: number;
      chapterIndex?: number;
    }>;

    let totalWatchSec = 0;
    let completedVideosCount = 0;
    let tracksPlayedCount = 0;
    const genreCounts = new Map<string, number>();
    const artistCounts = new Map<string, number>();

    for (const p of progEntries) {
      totalWatchSec += Number(p.positionSec || 0);
      const idxItem = serverFileIndex.get(p.itemId) as any;
      if (idxItem) {
        if (idxItem.kind === 'music' || idxItem.kind === 'audiobook') tracksPlayedCount++;
        else if (p.completed) completedVideosCount++;
        for (const g of idxItem.genres || []) {
          genreCounts.set(g, (genreCounts.get(g) || 0) + 1);
        }
        if (idxItem.artist) {
          artistCounts.set(idxItem.artist, (artistCounts.get(idxItem.artist) || 0) + 1);
        }
      } else if (p.completed) {
        completedVideosCount++;
      }
    }

    const totalPagesRead = readEntries.reduce(
      (sum, r) => sum + Number(r.pageIndex || 0) + Number(r.chapterIndex || 0),
      0
    );

    res.json({
      summary: {
        profileId,
        totalWatchSec: Math.round(totalWatchSec),
        completedVideosCount,
        tracksPlayedCount,
        booksReadCount: readEntries.length,
        totalPagesRead,
        topGenres: Array.from(genreCounts.entries())
          .sort((a, b) => b[1] - a[1])
          .slice(0, 6)
          .map(([genre, count]) => ({ genre, count })),
        topArtists: Array.from(artistCounts.entries())
          .sort((a, b) => b[1] - a[1])
          .slice(0, 6)
          .map(([artist, count]) => ({ artist, count })),
        recentActivityCount: progEntries.length + readEntries.length,
      },
    });
  });

  // ==========================================================================
  // 9. LAN / TAILSCALE NETWORK INFO & CONFIG BACKUP/RESTORE
  // ==========================================================================
  app.get('/api/server/network-info', (req: Request, res: Response) => {
    const port = Number(process.env.PORT || (req.socket?.localPort || 3000));
    const ifaces = os.networkInterfaces();
    const localUrls: string[] = [];
    const tailscaleUrls: string[] = [];

    for (const [name, addrs] of Object.entries(ifaces)) {
      if (!addrs) continue;
      for (const addr of addrs) {
        if (addr.family !== 'IPv4' || addr.internal) continue;
        const url = `http://${addr.address}:${port}`;
        if (addr.address.startsWith('100.') || name.toLowerCase().includes('tailscale')) {
          tailscaleUrls.push(url);
        } else {
          localUrls.push(url);
        }
      }
    }
    res.json({
      info: {
        port,
        localUrls,
        tailscaleUrls,
        hostname: os.hostname(),
      },
    });
  });

  app.get('/api/server/backup/export', (_req: Request, res: Response) => {
    const serverConfig = loadServerConfig();
    let extra: unknown = {};
    try {
      if (fs.existsSync(EXTRA_STATE_FILE)) {
        extra = JSON.parse(fs.readFileSync(EXTRA_STATE_FILE, 'utf8'));
      }
    } catch {
      extra = {};
    }
    const payload = {
      exportedAt: new Date().toISOString(),
      version: 'omnigrid-backup-v1',
      serverConfig: {
        ...serverConfig,
        bridgeToken: serverConfig.bridgeToken ? '[REDACTED]' : '',
      },
      extraState: extra,
      proState: {
        ...proState,
        shares: [], // Never export active share tokens
      },
    };
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="omnigrid-backup.json"');
    res.send(JSON.stringify(payload, null, 2));
  });

  app.post('/api/server/backup/restore', (req: Request, res: Response) => {
    const body = (req.body || {}) as {
      version?: string;
      proState?: Partial<ProStateFile>;
      serverConfig?: Record<string, unknown>;
      extraState?: Record<string, unknown>;
    };
    if (!body || body.version !== 'omnigrid-backup-v1' || typeof body.proState !== 'object') {
      res.status(400).json({ error: 'Invalid OmniGrid backup archive format.' });
      return;
    }
    if (Array.isArray(body.proState.bookmarks)) proState.bookmarks = body.proState.bookmarks;
    if (body.proState.liveTvPrefs) proState.liveTvPrefs = body.proState.liveTvPrefs;
    if (Array.isArray(body.proState.grabberSchedules)) proState.grabberSchedules = body.proState.grabberSchedules;
    if (Array.isArray(body.proState.virtualChannels)) proState.virtualChannels = body.proState.virtualChannels;
    if (Array.isArray(body.proState.watchlist)) proState.watchlist = body.proState.watchlist;
    persistProState();

    if (body.extraState && typeof body.extraState === 'object' && !Array.isArray(body.extraState)) {
      try {
        writeJsonAtomic(EXTRA_STATE_FILE, body.extraState);
      } catch {
        // Non-fatal extra state restore issue
      }
    }

    if (saveServerConfig && body.serverConfig && typeof body.serverConfig === 'object' && !Array.isArray(body.serverConfig)) {
      const cfg = { ...body.serverConfig };
      const rawTok = typeof cfg.bridgeToken === 'string' ? cfg.bridgeToken.trim() : '';
      if (!rawTok || rawTok === '[REDACTED]' || /^[•*]+$/.test(rawTok)) {
        delete cfg.bridgeToken;
      }
      if (cfg.bridgeSettings && typeof cfg.bridgeSettings === 'object' && !Array.isArray(cfg.bridgeSettings)) {
        const bs = { ...(cfg.bridgeSettings as Record<string, unknown>) };
        const bsTok = typeof bs.token === 'string' ? bs.token.trim() : '';
        if (!bsTok || bsTok === '[REDACTED]' || /^[•*]+$/.test(bsTok)) {
          delete bs.token;
        }
        cfg.bridgeSettings = bs;
      }
      if (Array.isArray(cfg.plugins)) {
        cfg.plugins = cfg.plugins.map((p) => {
          if (!p || typeof p !== 'object') return p;
          const pl = { ...(p as Record<string, unknown>) };
          const pk = typeof pl.apiKey === 'string' ? pl.apiKey.trim() : '';
          if (pk === '[REDACTED]' || /^[•*]+$/.test(pk)) {
            delete pl.apiKey;
          }
          return pl;
        });
      }
      try {
        saveServerConfig(cfg);
      } catch {
        // Ignore invalid restored config keys
      }
    }

    res.json({ ok: true, restoredAt: Date.now() });
  });

  // ==========================================================================
  // 10. BATCH FILENAME CLEANER & TV SEASON SORTER
  // ==========================================================================
  app.post('/api/server/tools/rename-preview', async (_req: Request, res: Response) => {
    await ensureServerIndexPopulated();
    const config = loadServerConfig();
    const roots = getAllLibraryRootEntries(config);
    const rootByLib = new Map<string, string>();
    for (const r of roots) {
      if (!rootByLib.has(r.library)) rootByLib.set(r.library, r.path);
    }

    const items: Array<{
      id: string;
      currentPath: string;
      proposedPath: string;
      currentName: string;
      proposedName: string;
      library: string;
      category: 'movie' | 'tv';
      changed: boolean;
    }> = [];

    for (const entry of serverFileIndex.values()) {
      const lib = entry.libraryKey || entry.sourceLibrary || '';
      if (lib !== 'movies' && lib !== 'tv') continue;
      const libRoot = rootByLib.get(lib);
      if (!libRoot) continue;
      const parsed = cleanMediaTitleGuess(entry.filePath);
      const ext = path.extname(entry.filePath);
      let proposedPath = entry.filePath;
      let category: 'movie' | 'tv' = 'movie';

      if (lib === 'tv' && parsed.season !== undefined && parsed.episode !== undefined) {
        category = 'tv';
        const showDir = sanitizeFilenameSegment(parsed.title);
        const seasonStr = `Season ${String(parsed.season).padStart(2, '0')}`;
        const epCode = `S${String(parsed.season).padStart(2, '0')}E${String(parsed.episode).padStart(2, '0')}`;
        const fileName = sanitizeFilenameSegment(`${parsed.title} - ${epCode}`) + ext;
        proposedPath = path.join(libRoot, showDir, seasonStr, fileName);
      } else {
        const cleanTitle = sanitizeFilenameSegment(
          parsed.year ? `${parsed.title} (${parsed.year})` : parsed.title
        );
        proposedPath = path.join(libRoot, cleanTitle, `${cleanTitle}${ext}`);
      }

      if (!isRealPathInsideRoots(proposedPath, [libRoot])) continue;
      items.push({
        id: entry.id,
        currentPath: entry.filePath,
        proposedPath,
        currentName: path.basename(entry.filePath),
        proposedName: path.relative(libRoot, proposedPath),
        library: lib,
        category,
        changed: path.resolve(entry.filePath) !== path.resolve(proposedPath),
      });
    }

    res.json({ items: items.filter((i) => i.changed).slice(0, 120) });
  });

  app.post('/api/server/tools/rename-apply', async (req: Request, res: Response) => {
    const body = (req.body || {}) as { operations?: Array<{ currentPath: string; proposedPath: string }> };
    const ops = Array.isArray(body.operations) ? body.operations : [];
    const config = loadServerConfig();
    const roots = getAllLibraryRootEntries(config).map((r) => r.path);

    let renamedCount = 0;
    const errors: string[] = [];

    for (const op of ops) {
      const src = String(op.currentPath || '');
      const dest = String(op.proposedPath || '');
      if (!isRealPathInsideRoots(src, roots) || !isRealPathInsideRoots(dest, roots)) {
        errors.push(`Blocked path outside library directories: ${path.basename(src)}`);
        continue;
      }
      if (!fs.existsSync(src) || fs.existsSync(dest)) {
        errors.push(`Skipped missing or colliding file: ${path.basename(src)}`);
        continue;
      }
      try {
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.renameSync(src, dest);
        renamedCount++;
      } catch (err) {
        errors.push(`${path.basename(src)}: ${err instanceof Error ? err.message : 'Rename failed'}`);
      }
    }

    const catalog = await scanAllServerLibraries(config);
    res.json({ ok: true, renamedCount, errors, catalog });
  });

  // ==========================================================================
  // 11. METADATA & ARTWORK CANDIDATES PICKER
  // ==========================================================================
  app.get('/api/server/metadata/candidates', async (req: Request, res: Response) => {
    const q = String(req.query.q || '').trim();
    const kind = String(req.query.kind || 'cinema').trim();
    if (!q) {
      res.json({ candidates: [] });
      return;
    }

    const candidates: Array<{
      source: string;
      title: string;
      artist?: string;
      album?: string;
      year?: string;
      overview?: string;
      genres?: string[];
      posterUrl?: string;
      backdropUrl?: string;
    }> = [];

    try {
      const entity =
        kind === 'music' ? 'song' : kind === 'audiobook' ? 'audiobook' : 'movie';
      const url = `https://itunes.apple.com/search?term=${encodeURIComponent(q)}&entity=${entity}&limit=6`;
      const r = await fetch(url);
      if (r.ok) {
        const d = (await r.json()) as { results?: Array<Record<string, any>> };
        for (const item of d.results || []) {
          const art = typeof item.artworkUrl100 === 'string'
            ? item.artworkUrl100.replace('100x100bb', '600x600bb')
            : undefined;
          candidates.push({
            source: 'iTunes',
            title: String(item.trackName || item.collectionName || q),
            artist: item.artistName ? String(item.artistName) : undefined,
            album: item.collectionName ? String(item.collectionName) : undefined,
            year: item.releaseDate ? String(item.releaseDate).slice(0, 4) : undefined,
            overview: item.longDescription || item.shortDescription || item.description,
            genres: item.primaryGenreName ? [String(item.primaryGenreName)] : undefined,
            posterUrl: art,
            backdropUrl: art,
          });
        }
      }
    } catch {
      // ignore iTunes error
    }

    if (kind === 'book') {
      try {
        const olUrl = `https://openlibrary.org/search.json?q=${encodeURIComponent(q)}&limit=6`;
        const r = await fetch(olUrl);
        if (r.ok) {
          const d = (await r.json()) as { docs?: Array<Record<string, any>> };
          for (const doc of d.docs || []) {
            const coverId = doc.cover_i;
            candidates.push({
              source: 'OpenLibrary',
              title: String(doc.title || q),
              artist: Array.isArray(doc.author_name) ? String(doc.author_name[0] || '') : undefined,
              year: doc.first_publish_year ? String(doc.first_publish_year) : undefined,
              genres: Array.isArray(doc.subject) ? doc.subject.slice(0, 3).map(String) : undefined,
              posterUrl: coverId ? `https://covers.openlibrary.org/b/id/${coverId}-L.jpg` : undefined,
            });
          }
        }
      } catch {
        // ignore OpenLibrary error
      }
    }

    res.json({ candidates });
  });

  // ==========================================================================
  // 12. RADIO STREAM RECORDER & STREAM HEALTH CHECKER
  // ==========================================================================
  app.get('/api/server/radio/recordings', (_req: Request, res: Response) => {
    res.json({ recordings: proState.radioRecordings });
  });

  app.post('/api/server/radio/record/start', async (req: Request, res: Response) => {
    const body = (req.body || {}) as { stationId?: string; stationName?: string; url?: string };
    const stationId = String(body.stationId || '').trim();
    const stationName = String(body.stationName || 'Radio').trim();
    const rawUrl = String(body.url || '').trim();
    if (!stationId || !rawUrl) {
      res.status(400).json({ error: 'stationId and url required' });
      return;
    }
    try {
      assertSafeExternalUrl(rawUrl, true);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid stream URL' });
      return;
    }

    const cfg = loadServerConfig();
    const ff = await resolveBinaryPath(cfg.transcoding?.ffmpegPath || '', 'ffmpeg');
    if (!ff.path) {
      res.status(400).json({ error: 'FFmpeg binary not available for radio recording.' });
      return;
    }

    const musicRoot =
      (Array.isArray(cfg.musicDirs) && cfg.musicDirs[0]) ||
      cfg.musicDir ||
      path.join(DATA_DIR, 'radio-recordings');
    const outDir = path.join(musicRoot, 'Radio Recordings');
    if (!fs.existsSync(outDir)) fs.mkdirSync(outDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const outFile = path.join(outDir, `${sanitizeFilenameSegment(stationName)}_${stamp}.mp3`);

    const recId = `radrec_${crypto.randomBytes(5).toString('hex')}`;
    const entry = {
      id: recId,
      stationId,
      stationName,
      filePath: outFile,
      status: 'recording' as const,
      startedAt: Date.now(),
    };
    proState.radioRecordings.unshift(entry);
    persistProState();

    const child = spawn(
      ff.path,
      ['-y', '-t', '10800', '-i', rawUrl, '-c:a', 'libmp3lame', '-b:a', '192k', outFile],
      { shell: false, stdio: 'ignore' }
    );
    activeRadioRecProcesses.set(recId, child);
    child.on('close', (code) => {
      activeRadioRecProcesses.delete(recId);
      const target = proState.radioRecordings.find((r) => r.id === recId);
      if (target) {
        target.stoppedAt = Date.now();
        if (fs.existsSync(outFile)) {
          const st = fs.statSync(outFile);
          target.fileSizeBytes = st.size;
          target.status = st.size > 1024 ? 'completed' : 'failed';
        } else {
          target.status = code === 0 ? 'completed' : 'failed';
        }
        persistProState();
      }
      void scanAllServerLibraries(loadServerConfig());
    });

    res.json({ recording: entry, recordings: proState.radioRecordings });
  });

  app.post('/api/server/radio/record/stop', (req: Request, res: Response) => {
    const body = (req.body || {}) as { recordingId?: string };
    const id = String(body.recordingId || '').trim();
    const proc = activeRadioRecProcesses.get(id);
    if (proc) {
      proc.kill('SIGTERM');
    }
    res.json({ ok: true, recordings: proState.radioRecordings });
  });

  app.post('/api/server/health/check-streams', async (req: Request, res: Response) => {
    const body = (req.body || {}) as { streams?: Array<{ id: string; url: string }> };
    const streams = Array.isArray(body.streams) ? body.streams.slice(0, 40) : [];
    const results: Array<{ id: string; url: string; online: boolean; statusCode?: number; latencyMs: number }> = [];

    await Promise.all(
      streams.map(async (s) => {
        const started = Date.now();
        try {
          const safeUrl = assertSafeExternalUrl(s.url, true);
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 3500);
          const r = await fetch(safeUrl.toString(), {
            method: 'GET',
            signal: controller.signal,
            headers: { Range: 'bytes=0-64', 'User-Agent': 'OmniGrid/3.0' },
          });
          clearTimeout(timer);
          try {
            await r.body?.cancel();
          } catch {
            // ignore
          }
          results.push({
            id: s.id,
            url: s.url,
            online: r.ok || r.status === 206 || r.status === 302 || r.status === 405,
            statusCode: r.status,
            latencyMs: Date.now() - started,
          });
        } catch {
          results.push({
            id: s.id,
            url: s.url,
            online: false,
            latencyMs: Date.now() - started,
          });
        }
      })
    );

    res.json({ results });
  });

  // ==========================================================================
  // 13. CUSTOM M3U EXPORT & VIRTUAL 24/7 CHANNELS
  // ==========================================================================
  app.get('/api/server/export/playlist.m3u', async (req: Request, res: Response) => {
    const source = String(req.query.source || 'cinema').trim().toLowerCase();
    await ensureServerIndexPopulated();
    const baseOrigin = `${req.protocol}://${req.get('host') || 'localhost:3000'}`;
    const lines = ['#EXTM3U'];

    for (const entry of serverFileIndex.values()) {
      const lib = entry.libraryKey || entry.sourceLibrary || '';
      const matches =
        source === 'music'
          ? lib === 'music'
          : source === 'youtube'
          ? lib === 'youtube'
          : lib === 'movies' || lib === 'tv';
      if (!matches) continue;
      lines.push(`#EXTINF:-1 group-title="${lib.toUpperCase()}",${entry.title.replace(/[\r\n,]+/g, ' ')}`);
      lines.push(`${baseOrigin}/api/server/stream?id=${encodeURIComponent(entry.id)}`);
    }

    res.setHeader('Content-Type', 'audio/x-mpegurl; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="omnigrid-${source}.m3u"`);
    res.send(lines.join('\n'));
  });

  app.get('/api/server/virtual-channels', (_req: Request, res: Response) => {
    res.json({ channels: proState.virtualChannels });
  });

  app.post('/api/server/virtual-channels', async (req: Request, res: Response) => {
    const body = (req.body || {}) as {
      name?: string;
      sourceLibrary?: 'movies' | 'tv' | 'youtube' | 'music';
      itemIds?: string[];
    };
    const name = String(body.name || '').trim();
    if (!name) {
      res.status(400).json({ error: 'Channel name required' });
      return;
    }
    await ensureServerIndexPopulated();
    const sourceLibrary = body.sourceLibrary || 'movies';
    let itemIds = Array.isArray(body.itemIds) ? body.itemIds.map(String) : [];
    if (itemIds.length === 0) {
      itemIds = Array.from(serverFileIndex.values())
        .filter((e) => (e.libraryKey || e.sourceLibrary) === sourceLibrary)
        .slice(0, 50)
        .map((e) => e.id);
    }
    const ch = {
      id: `vchan_${crypto.randomBytes(5).toString('hex')}`,
      name: name.slice(0, 60),
      sourceLibrary,
      itemIds,
      looping: true,
      createdAt: Date.now(),
    };
    proState.virtualChannels.unshift(ch);
    persistProState();
    res.json({ channels: proState.virtualChannels });
  });

  app.delete('/api/server/virtual-channels/:id', (req: Request, res: Response) => {
    proState.virtualChannels = proState.virtualChannels.filter((c) => c.id !== req.params.id);
    persistProState();
    res.json({ channels: proState.virtualChannels });
  });

  app.get('/api/server/virtual-channels/:id/now', async (req: Request, res: Response) => {
    const ch = proState.virtualChannels.find((c) => c.id === req.params.id);
    if (!ch || ch.itemIds.length === 0) {
      res.status(404).json({ error: 'Virtual channel empty or not found' });
      return;
    }
    await ensureServerIndexPopulated();
    const slotDurationSec = 1800; // Deterministic 30-min rotation schedule when runtime unavailable
    const idx = Math.floor(Date.now() / 1000 / slotDurationSec) % ch.itemIds.length;
    const itemId = ch.itemIds[idx];
    const entry = serverFileIndex.get(itemId);
    res.json({
      channel: ch,
      currentItem: entry
        ? { id: entry.id, title: entry.title, streamUrl: `/api/server/stream?id=${encodeURIComponent(entry.id)}` }
        : null,
      offsetSec: Math.floor(Date.now() / 1000) % slotDurationSec,
    });
  });

  // ==========================================================================
  // 14. WATCHLIST
  // ==========================================================================
  app.get('/api/server/watchlist', (_req: Request, res: Response) => {
    res.json({ entries: proState.watchlist });
  });

  app.post('/api/server/watchlist', (req: Request, res: Response) => {
    const body = (req.body || {}) as {
      title?: string;
      mediaType?: 'movie' | 'tv' | 'anime';
      year?: string;
      posterUrl?: string;
      overview?: string;
      status?: 'planned' | 'grabbed';
      id?: string;
    };
    const title = String(body.title || '').trim();
    if (!title) {
      res.status(400).json({ error: 'title required' });
      return;
    }
    if (body.id) {
      const existing = proState.watchlist.find((w) => w.id === body.id);
      if (existing) {
        if (body.status) existing.status = body.status;
        persistProState();
        res.json({ entries: proState.watchlist });
        return;
      }
    }
    proState.watchlist.unshift({
      id: `wl_${crypto.randomBytes(5).toString('hex')}`,
      title: title.slice(0, 120),
      mediaType: body.mediaType || 'movie',
      year: body.year ? String(body.year).slice(0, 8) : undefined,
      posterUrl: body.posterUrl,
      overview: body.overview,
      addedAt: Date.now(),
      status: body.status || 'planned',
    });
    persistProState();
    res.json({ entries: proState.watchlist });
  });

  app.delete('/api/server/watchlist/:id', (req: Request, res: Response) => {
    proState.watchlist = proState.watchlist.filter((w) => w.id !== req.params.id);
    persistProState();
    res.json({ entries: proState.watchlist });
  });

  // ==========================================================================
  // 15. EXPIRING GUEST SHARE LINKS
  // ==========================================================================
  const pruneExpiredShares = () => {
    const now = Date.now();
    const before = proState.shares.length;
    proState.shares = proState.shares.filter((s) => s.expiresAt > now);
    if (proState.shares.length !== before) persistProState();
  };

  app.get('/api/server/shares', (_req: Request, res: Response) => {
    pruneExpiredShares();
    res.json({ shares: proState.shares });
  });

  app.post('/api/server/shares', (req: Request, res: Response) => {
    pruneExpiredShares();
    const body = (req.body || {}) as {
      targetType?: 'item' | 'collection';
      targetId?: string;
      title?: string;
      ttlHours?: number;
    };
    const targetId = String(body.targetId || '').trim();
    if (!targetId) {
      res.status(400).json({ error: 'targetId required' });
      return;
    }
    const ttlHours = Math.max(1, Math.min(720, Number(body.ttlHours || 24)));
    const share = {
      token: crypto.randomBytes(16).toString('hex'),
      targetType: (body.targetType === 'collection' ? 'collection' : 'item') as 'item' | 'collection',
      targetId,
      title: String(body.title || 'Shared Media').slice(0, 120),
      createdAt: Date.now(),
      expiresAt: Date.now() + ttlHours * 3600 * 1000,
    };
    proState.shares.unshift(share);
    persistProState();
    res.json({ share, shares: proState.shares });
  });

  app.delete('/api/server/shares/:token', (req: Request, res: Response) => {
    proState.shares = proState.shares.filter((s) => s.token !== req.params.token);
    persistProState();
    res.json({ shares: proState.shares });
  });

  const resolveSharedEntries = (share: ProStateFile['shares'][number]): ServerIndexedEntry[] => {
    if (share.targetType === 'item') {
      const e = serverFileIndex.get(share.targetId);
      return e ? [e] : [];
    }
    try {
      if (fs.existsSync(EXTRA_STATE_FILE)) {
        const extra = JSON.parse(fs.readFileSync(EXTRA_STATE_FILE, 'utf8')) as {
          collections?: Array<{ id: string; itemIds: string[] }>;
        };
        const col = (extra.collections || []).find((c) => c.id === share.targetId);
        if (col) {
          return (col.itemIds || [])
            .map((id) => serverFileIndex.get(id))
            .filter((x): x is ServerIndexedEntry => Boolean(x));
        }
      }
    } catch {
      // ignore
    }
    return [];
  };

  app.get('/api/share/:token', async (req: Request, res: Response) => {
    pruneExpiredShares();
    const share = proState.shares.find((s) => s.token === req.params.token);
    if (!share || share.expiresAt <= Date.now()) {
      res.status(404).json({ error: 'Share link expired or invalid.' });
      return;
    }
    await ensureServerIndexPopulated();
    const entries = resolveSharedEntries(share);
    res.json({
      share: {
        token: share.token,
        title: share.title,
        targetType: share.targetType,
        expiresAt: share.expiresAt,
      },
      items: entries.map((e) => ({
        id: e.id,
        title: e.title,
        extension: e.extension,
        streamUrl: `/api/share/${encodeURIComponent(share.token)}/stream/${encodeURIComponent(e.id)}`,
      })),
    });
  });

  app.get('/api/share/:token/stream/:mediaId', async (req: Request, res: Response) => {
    pruneExpiredShares();
    const share = proState.shares.find((s) => s.token === req.params.token);
    if (!share || share.expiresAt <= Date.now()) {
      res.status(403).json({ error: 'Share link expired or invalid.' });
      return;
    }
    await ensureServerIndexPopulated();
    const entries = resolveSharedEntries(share);
    const entry = entries.find((e) => e.id === req.params.mediaId);
    if (!entry || !fs.existsSync(entry.filePath)) {
      res.status(404).json({ error: 'Shared media item not found.' });
      return;
    }

    const stat = fs.statSync(entry.filePath);
    const mime = getMimeTypeForShare(entry.extension);
    const range = req.headers.range;
    if (range) {
      const m = range.match(/bytes=(\d+)-(\d*)/);
      if (m) {
        const start = Number(m[1]);
        const end = m[2] ? Math.min(stat.size - 1, Number(m[2])) : stat.size - 1;
        res.status(206);
        res.setHeader('Content-Range', `bytes ${start}-${end}/${stat.size}`);
        res.setHeader('Accept-Ranges', 'bytes');
        res.setHeader('Content-Length', end - start + 1);
        res.setHeader('Content-Type', mime);
        fs.createReadStream(entry.filePath, { start, end }).pipe(res);
        return;
      }
    }
    res.setHeader('Content-Length', stat.size);
    res.setHeader('Content-Type', mime);
    res.setHeader('Accept-Ranges', 'bytes');
    fs.createReadStream(entry.filePath).pipe(res);
  });
}
