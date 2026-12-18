import {
  AdminOverviewResponse,
  AniListMediaMatch,
  AutoWatchConfig,
  BridgeSettings,
  BridgeVerifyResponse,
  CatalogResponse,
  CbzPagesResponse,
  DiscoveredLibraryCandidate,
  DvrRecording,
  DvrSeriesPass,
  EpubChaptersResponse,
  GrabRequest,
  HealthAuditReport,
  HwAccelMode,
  MediaCollection,
  MediaItem,
  MediaProbeResponse,
  MetadataRecord,
  PluginConfig,
  PodcastFeed,
  ProfileState,
  RadioNowPlaying,
  RadioStation,
  RemoteSubtitleResult,
  ServerBrowseResponse,
  ServerCatalogResponse,
  ServerConfigResponse,
  ServerDirectoryConfig,
  ShortsCreatorFeed,
  ShortsDiscoverResponse,
  ShortsFeedVideo,
  TranscodeQuality,
  TranscodeTestResponse,
  TranscodingConfig,
  UserProfile,
  WatchPartyRoom,
  YouTubeChannel,
  YouTubeChannelSearchCandidate,
} from '../types/omnigrid';

export const DEFAULT_BRIDGE_SETTINGS: BridgeSettings = {
  serverUrl: 'http://127.0.0.1:3000',
  token: '',
  useRelay: false,
  autoConnect: true,
  radioPollIntervalSec: 12,
  youtubeFolderName: 'YouTube',
  liveTvM3uUrl: '',
  liveTvEpgUrl: '',
};

export const DEFAULT_SERVER_CONFIG: ServerDirectoryConfig = {
  moviesDir: '',
  tvDir: '',
  youtubeDir: '',
  galleryDir: '',
  musicDir: '',
  comicsDir: '',
  booksDir: '',
  audiobooksDir: '',
  moviesDirs: [],
  tvDirs: [],
  youtubeDirs: [],
  galleryDirs: [],
  musicDirs: [],
  comicsDirs: [],
  booksDirs: [],
  audiobooksDirs: [],
  libraryStates: {},
  customLibraries: [],
  liveTvM3uUrl: '',
  liveTvEpgUrl: '',
};

export function normalizeServerUrl(url: string): string {
  return url.trim().replace(/\/+$/, '');
}

function isLocalhostUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost';
  } catch {
    return false;
  }
}

function shouldRelayFetch(settings: BridgeSettings, targetUrl: string): boolean {
  if (settings.useRelay) return true;
  if (typeof window !== 'undefined') {
    const browserHost = window.location.hostname;
    const browserIsLocal = browserHost === '127.0.0.1' || browserHost === 'localhost';
    if (!browserIsLocal && isLocalhostUrl(targetUrl)) {
      return true;
    }
  }
  return false;
}

export function resolveBridgeUrl(serverUrl: string, pathOrUrl: string): string {
  if (!pathOrUrl) return '';
  if (
    pathOrUrl.startsWith('/api/server/') ||
    pathOrUrl.startsWith('/api/bridge/') ||
    /^https?:\/\//i.test(pathOrUrl) ||
    pathOrUrl.startsWith('blob:') ||
    pathOrUrl.startsWith('data:')
  ) {
    return pathOrUrl;
  }
  const base = normalizeServerUrl(serverUrl);
  if (!base) return pathOrUrl;
  return pathOrUrl.startsWith('/') ? `${base}${pathOrUrl}` : `${base}/${pathOrUrl}`;
}

export function buildBridgeMediaProxyUrl(serverUrl: string, pathOrUrl: string): string {
  if (!pathOrUrl) return '';
  if (
    pathOrUrl.startsWith('/api/server/') ||
    pathOrUrl.startsWith('/api/bridge/media') ||
    pathOrUrl.startsWith('blob:') ||
    pathOrUrl.startsWith('data:')
  ) {
    return pathOrUrl;
  }
  const params = new URLSearchParams();
  params.set('path', pathOrUrl);
  const cleanServer = normalizeServerUrl(serverUrl);
  if (cleanServer) {
    params.set('server', cleanServer);
  }
  return `/api/bridge/media?${params.toString()}`;
}

async function bridgeFetch<T>(
  settings: BridgeSettings,
  pathOrUrl: string,
  init?: RequestInit
): Promise<T> {
  if (pathOrUrl.startsWith('/api/server/') || pathOrUrl.startsWith('/api/admin/')) {
    const res = await fetch(pathOrUrl, init);
    if (!res.ok) {
      let msg = `Request failed (${res.status})`;
      try {
        const body = (await res.json()) as { error?: string };
        msg = body.error || msg;
      } catch {
        // Keep status message
      }
      throw new Error(msg);
    }
    return (await res.json()) as T;
  }

  const targetUrl = resolveBridgeUrl(settings.serverUrl, pathOrUrl);
  if (!targetUrl) {
    throw new Error('MediaGrabber server URL is not configured.');
  }

  const headers: Record<string, string> = {
    ...(init?.headers as Record<string, string>),
  };

  if (settings.token.trim()) {
    headers.Authorization = `Bearer ${settings.token.trim()}`;
  }

  const endpoint = shouldRelayFetch(settings, targetUrl)
    ? `/api/bridge/relay?target=${encodeURIComponent(targetUrl)}`
    : targetUrl;

  const response = await fetch(endpoint, {
    ...init,
    headers,
  });

  if (!response.ok) {
    let message = `Request failed (${response.status})`;
    try {
      const errBody = (await response.json()) as { error?: string; message?: string };
      message = errBody.error || errBody.message || message;
    } catch {
      // Keep status message
    }
    throw new Error(message);
  }

  return (await response.json()) as T;
}

export async function saveServerBridgeConfig(
  url: string,
  token?: string,
  options?: { clearToken?: boolean; bridgeSettings?: Partial<BridgeSettings> }
): Promise<void> {
  try {
    await fetch('/api/admin/bridge', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        url: normalizeServerUrl(url),
        ...(token !== undefined && token.trim() ? { token: token.trim() } : {}),
        ...(options?.clearToken ? { clearToken: true } : {}),
        ...(options?.bridgeSettings ? { bridgeSettings: options.bridgeSettings } : {}),
      }),
    });
  } catch {
    // Non-fatal if server not reachable
  }
}

export async function fetchServerConfig(): Promise<ServerConfigResponse> {
  const res = await fetch('/api/server/config');
  if (!res.ok) throw new Error(`Failed to fetch server config (${res.status})`);
  return (await res.json()) as ServerConfigResponse;
}

export async function saveServerConfig(
  config: Partial<ServerDirectoryConfig> & { clearBridgeToken?: boolean; skipScan?: boolean }
): Promise<{
  ok: boolean;
  config: ServerDirectoryConfig;
  configPath?: string;
  catalog: ServerCatalogResponse | null;
}> {
  const res = await fetch('/api/server/config', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(config),
  });
  if (!res.ok) {
    let message = `Failed to save server config (${res.status})`;
    try {
      const err = (await res.json()) as { error?: string };
      if (err.error) message = err.error;
    } catch {
      // Keep status message
    }
    throw new Error(message);
  }
  return (await res.json()) as {
    ok: boolean;
    config: ServerDirectoryConfig;
    configPath?: string;
    catalog: ServerCatalogResponse | null;
  };
}

export async function fetchServerCatalog(forceRefresh = false): Promise<ServerCatalogResponse> {
  const url = forceRefresh ? '/api/server/catalog?refresh=1' : '/api/server/catalog';
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Failed to scan server directories (${res.status})`);
  return (await res.json()) as ServerCatalogResponse;
}

export async function saveServerCatalogSnapshot(): Promise<{
  ok: boolean;
  savedAt: string;
  totalItems: number;
  counts: ServerCatalogResponse['counts'];
}> {
  const res = await fetch('/api/server/catalog/save', { method: 'POST' });
  if (!res.ok) throw new Error(`Failed to save library snapshot (${res.status})`);
  return (await res.json()) as {
    ok: boolean;
    savedAt: string;
    totalItems: number;
    counts: ServerCatalogResponse['counts'];
  };
}

export async function browseServerDirectory(dir?: string): Promise<ServerBrowseResponse> {
  const query = dir ? `?dir=${encodeURIComponent(dir)}` : '';
  const res = await fetch(`/api/server/browse${query}`);
  const data = (await res.json()) as ServerBrowseResponse;
  if (!res.ok && !data.roots) {
    throw new Error(data.error || `Unable to browse directory (${res.status})`);
  }
  return data;
}

export async function discoverServerLibraries(rootDir?: string): Promise<{
  scannedRoots: string[];
  candidates: DiscoveredLibraryCandidate[];
}> {
  const res = await fetch('/api/server/libraries/discover', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ rootDir: rootDir?.trim() || '' }),
  });
  if (!res.ok) {
    let msg = `Auto-detect failed (${res.status})`;
    try {
      const err = (await res.json()) as { error?: string };
      if (err.error) msg = err.error;
    } catch {
      // keep default
    }
    throw new Error(msg);
  }
  return (await res.json()) as {
    scannedRoots: string[];
    candidates: DiscoveredLibraryCandidate[];
  };
}

export async function verifyBridge(settings: BridgeSettings): Promise<BridgeVerifyResponse> {
  return bridgeFetch<BridgeVerifyResponse>(settings, '/api/omnigrid/verify');
}

function hydrateMediaItem(settings: BridgeSettings, item: MediaItem): MediaItem {
  return {
    ...item,
    originalStreamPath: item.originalStreamPath || item.streamUrl,
    streamUrl: buildBridgeMediaProxyUrl(settings.serverUrl, item.streamUrl),
    downloadUrl: item.downloadUrl
      ? buildBridgeMediaProxyUrl(settings.serverUrl, item.downloadUrl)
      : undefined,
    artworkUrl: item.artworkUrl
      ? buildBridgeMediaProxyUrl(settings.serverUrl, item.artworkUrl)
      : undefined,
    backdropUrl: item.backdropUrl
      ? buildBridgeMediaProxyUrl(settings.serverUrl, item.backdropUrl)
      : undefined,
    logoUrl: item.logoUrl
      ? buildBridgeMediaProxyUrl(settings.serverUrl, item.logoUrl)
      : undefined,
    subtitleUrl: item.subtitleUrl
      ? buildBridgeMediaProxyUrl(settings.serverUrl, item.subtitleUrl)
      : undefined,
    lyricsUrl: item.lyricsUrl
      ? buildBridgeMediaProxyUrl(settings.serverUrl, item.lyricsUrl)
      : undefined,
    chaptersUrl: item.chaptersUrl ? resolveBridgeUrl(settings.serverUrl, item.chaptersUrl) : undefined,
    pagesUrl: item.pagesUrl ? resolveBridgeUrl(settings.serverUrl, item.pagesUrl) : undefined,
  };
}

const BRIDGE_TV_SIGNAL_REGEX = /\b(s\d{1,2}e\d{1,3}|\d{1,2}x\d{2}|season\s*\d+|episode\s*\d+)\b/i;

export async function fetchCatalog(
  settings: BridgeSettings,
  library: 'all' | 'cinema' | 'music' | 'audiobooks' | 'books' | 'radio' = 'all',
  limit = 50000
): Promise<CatalogResponse> {
  const raw = await bridgeFetch<CatalogResponse & { totalMusic?: number; counts?: Record<string, number> }>(
    settings,
    `/api/omnigrid/catalog?library=${encodeURIComponent(library)}&limit=${limit}`
  );

  let rawMusic = Array.isArray(raw.music) ? [...raw.music] : [];
  const reportedMusicTotal = Number(raw.totalMusic || raw.counts?.music || 0);

  // Many MediaGrabber deployments clamp `library=all` (often at 1500 items per library).
  // Paginate `library=music` directly so large music collections never drop tracks or split albums in half.
  if (
    (library === 'all' || library === 'music') &&
    (reportedMusicTotal > rawMusic.length || rawMusic.length >= 250)
  ) {
    const seenIds = new Set(rawMusic.map((m) => m.id));
    let offset = 0;
    let page = 1;
    let usePageParam = false;

    for (let step = 0; step < 50; step += 1) {
      try {
        const qs = usePageParam
          ? `/api/omnigrid/catalog?library=music&limit=5000&page=${page}`
          : `/api/omnigrid/catalog?library=music&limit=10000&offset=${offset}`;
        const chunk = await bridgeFetch<CatalogResponse>(settings, qs);
        const batch = Array.isArray(chunk.music) ? chunk.music : [];
        if (batch.length === 0) break;

        let added = 0;
        for (const item of batch) {
          if (!seenIds.has(item.id)) {
            seenIds.add(item.id);
            rawMusic.push(item);
            added += 1;
          }
        }

        if (added === 0) {
          // If offset=0 returned the exact same tracks already in `raw.music`, try offset=rawMusic.length once, or switch to page=2
          if (!usePageParam && offset === 0) {
            offset = rawMusic.length;
            continue;
          }
          if (!usePageParam && step <= 2) {
            usePageParam = true;
            page = 2;
            continue;
          }
          break;
        }

        if (reportedMusicTotal > 0 && rawMusic.length >= reportedMusicTotal) break;
        if (batch.length < 250) break;

        if (usePageParam) {
          page += 1;
        } else {
          offset += batch.length;
        }
      } catch {
        break;
      }
    }
  }

  return {
    ...raw,
    cinema: (raw.cinema || []).map((i) => {
      const hydrated = hydrateMediaItem(settings, i);
      if (!hydrated.sourceLibrary) {
        const hasTvPattern =
          BRIDGE_TV_SIGNAL_REGEX.test(hydrated.filename || '') ||
          BRIDGE_TV_SIGNAL_REGEX.test(hydrated.relativePath || '');
        hydrated.sourceLibrary = hasTvPattern ? 'tv' : 'youtube';
      }
      return hydrated;
    }),
    music: rawMusic.map((i) => hydrateMediaItem(settings, i)),
    audiobooks: (raw.audiobooks || []).map((i) => hydrateMediaItem(settings, i)),
    books: (raw.books || []).map((i) => hydrateMediaItem(settings, i)),
    radio: raw.radio || [],
  };
}

export async function enrichMetadataBatch(
  items: MediaItem[]
): Promise<Record<string, MetadataRecord>> {
  if (items.length === 0) return {};
  const merged: Record<string, MetadataRecord> = {};
  const capped = items.slice(0, 240);
  for (let i = 0; i < capped.length; i += 60) {
    const chunk = capped.slice(i, i + 60);
    try {
      const res = await fetch('/api/metadata/enrich-batch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items: chunk.map((it) => ({
            id: it.id,
            kind: it.kind,
            sourceLibrary: it.sourceLibrary,
            title: it.title,
            artist: it.artist,
            album: it.album,
            year: it.year,
            relativePath: it.relativePath,
          })),
        }),
      });
      if (!res.ok) continue;
      const data = (await res.json()) as { enriched?: Record<string, MetadataRecord> };
      if (data.enriched) {
        Object.assign(merged, data.enriched);
      }
    } catch {
      // Keep partial batch enrichment on transient error
    }
  }
  return merged;
}

export async function refreshAllMetadata(
  force = false,
  clear = false
): Promise<{
  ok: boolean;
  refreshed: number;
  cachedTotal: number;
  catalog: ServerCatalogResponse;
}> {
  const res = await fetch('/api/metadata/refresh', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ force, clear }),
  });
  if (!res.ok) throw new Error(`Metadata refresh failed (${res.status})`);
  return (await res.json()) as {
    ok: boolean;
    refreshed: number;
    cachedTotal: number;
    catalog: ServerCatalogResponse;
  };
}

export async function identifyMetadata(payload: {
  kind: string;
  sourceLibrary?: string;
  title: string;
  artist?: string;
  album?: string;
  year?: string | number;
  relativePath?: string;
  searchQuery?: string;
}): Promise<{
  ok: boolean;
  record: MetadataRecord | null;
  catalog: ServerCatalogResponse;
}> {
  const res = await fetch('/api/metadata/identify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(`Identify metadata failed (${res.status})`);
  return (await res.json()) as {
    ok: boolean;
    record: MetadataRecord | null;
    catalog: ServerCatalogResponse;
  };
}

export async function editItemMetadata(payload: {
  id: string;
  kind: string;
  sourceLibrary?: string;
  title: string;
  artist?: string;
  album?: string;
  year?: string | number;
  relativePath?: string;
  overview?: string;
  tagline?: string;
  rating?: string;
  runtimeMin?: number;
  genres?: string[];
  cast?: string[];
  posterUrl?: string;
  backdropUrl?: string;
  logoUrl?: string;
}): Promise<{
  ok: boolean;
  record: MetadataRecord;
  catalog: ServerCatalogResponse;
}> {
  const res = await fetch('/api/metadata/edit', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    let msg = `Failed to save metadata (${res.status})`;
    try {
      const err = (await res.json()) as { error?: string };
      if (err.error) msg = err.error;
    } catch {
      // Keep status message
    }
    throw new Error(msg);
  }
  return (await res.json()) as {
    ok: boolean;
    record: MetadataRecord;
    catalog: ServerCatalogResponse;
  };
}

export async function fetchBridgeGallery(settings: BridgeSettings): Promise<MediaItem[]> {
  if (!settings.serverUrl.trim()) return [];
  const params = new URLSearchParams();
  params.set('server', normalizeServerUrl(settings.serverUrl));
  if (settings.token.trim()) {
    params.set('token', settings.token.trim());
  }
  try {
    const res = await fetch(`/api/bridge/gallery?${params.toString()}`);
    if (!res.ok) return [];
    const data = (await res.json()) as { items?: MediaItem[] };
    return (data.items || []).map((i) => hydrateMediaItem(settings, i));
  } catch {
    return [];
  }
}

export interface ServerRadioStateResponse {
  ok: boolean;
  customStations: RadioStation[];
  overrides: Record<string, Partial<RadioStation>>;
  hiddenIds: string[];
  bridgeStations?: RadioStation[];
}

export async function fetchServerRadio(
  settings?: BridgeSettings
): Promise<ServerRadioStateResponse> {
  const query = new URLSearchParams();
  if (settings?.serverUrl.trim()) {
    query.set('server', normalizeServerUrl(settings.serverUrl));
  }
  if (settings?.token.trim()) {
    query.set('token', settings.token.trim());
  }
  const qs = query.toString();
  const res = await fetch(`/api/server/radio${qs ? `?${qs}` : ''}`);
  if (!res.ok) throw new Error(`Failed to load radio stations (${res.status})`);
  return (await res.json()) as ServerRadioStateResponse;
}

export async function saveServerRadioStation(
  station: Partial<RadioStation> & { name: string; url: string },
  settings?: BridgeSettings
): Promise<ServerRadioStateResponse> {
  const res = await fetch('/api/server/radio', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      station,
      bridgeServer: settings?.serverUrl ? normalizeServerUrl(settings.serverUrl) : '',
      bridgeToken: settings?.token || '',
    }),
  });
  if (!res.ok) {
    let msg = `Failed to save station (${res.status})`;
    try {
      const err = (await res.json()) as { error?: string };
      if (err.error) msg = err.error;
    } catch {
      // Keep status message
    }
    throw new Error(msg);
  }
  return (await res.json()) as ServerRadioStateResponse;
}

export async function updateServerRadioStation(
  id: string,
  updates: Partial<RadioStation>,
  settings?: BridgeSettings
): Promise<ServerRadioStateResponse> {
  const res = await fetch(`/api/server/radio/${encodeURIComponent(id)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      updates,
      bridgeServer: settings?.serverUrl ? normalizeServerUrl(settings.serverUrl) : '',
      bridgeToken: settings?.token || '',
    }),
  });
  if (!res.ok) {
    let msg = `Failed to update station (${res.status})`;
    try {
      const err = (await res.json()) as { error?: string };
      if (err.error) msg = err.error;
    } catch {
      // Keep status message
    }
    throw new Error(msg);
  }
  return (await res.json()) as ServerRadioStateResponse;
}

export async function deleteServerRadioStation(
  id: string,
  settings?: BridgeSettings
): Promise<ServerRadioStateResponse> {
  const query = new URLSearchParams();
  if (settings?.serverUrl.trim()) query.set('bridgeServer', normalizeServerUrl(settings.serverUrl));
  if (settings?.token.trim()) query.set('bridgeToken', settings.token.trim());
  const qs = query.toString();
  const res = await fetch(
    `/api/server/radio/${encodeURIComponent(id)}${qs ? `?${qs}` : ''}`,
    { method: 'DELETE' }
  );
  if (!res.ok) throw new Error(`Failed to remove station (${res.status})`);
  return (await res.json()) as ServerRadioStateResponse;
}

export async function restoreServerRadioPresets(): Promise<ServerRadioStateResponse> {
  const res = await fetch('/api/server/radio/restore', { method: 'POST' });
  if (!res.ok) throw new Error(`Failed to restore presets (${res.status})`);
  return (await res.json()) as ServerRadioStateResponse;
}

export async function probeMediaItem(item: MediaItem): Promise<MediaProbeResponse | null> {
  if (item.isLocal) return null;
  try {
    const params = new URLSearchParams();
    if (item.streamUrl.startsWith('/api/server/')) {
      params.set('id', item.id);
    } else if (item.originalStreamPath) {
      params.set('bridgePath', item.originalStreamPath);
    } else {
      return null;
    }
    const res = await fetch(`/api/server/probe?${params.toString()}`);
    if (!res.ok) return null;
    return (await res.json()) as MediaProbeResponse;
  } catch {
    return null;
  }
}

export function buildTranscodeUrl(
  item: MediaItem,
  options?: {
    quality?: Exclude<TranscodeQuality, 'direct'>;
    kind?: 'video' | 'audio';
    startTimeSec?: number;
    audioStreamIndex?: number;
  }
): string {
  const params = new URLSearchParams();
  if (item.streamUrl.startsWith('/api/server/')) {
    params.set('id', item.id);
  } else if (item.originalStreamPath) {
    params.set('bridgePath', item.originalStreamPath);
  } else {
    return item.streamUrl;
  }
  if (options?.kind) params.set('kind', options.kind);
  if (options?.quality) params.set('quality', options.quality);
  if (options?.startTimeSec && options.startTimeSec > 0) {
    params.set('t', String(Math.floor(options.startTimeSec)));
  }
  if (options?.audioStreamIndex !== undefined && options.audioStreamIndex >= 0) {
    params.set('audioStream', String(options.audioStreamIndex));
  }
  return `/api/server/transcode?${params.toString()}`;
}

export function buildHlsTranscodeUrl(
  item: MediaItem,
  options?: {
    quality?: Exclude<TranscodeQuality, 'direct'>;
    startTimeSec?: number;
    audioStreamIndex?: number;
  }
): string {
  const params = new URLSearchParams();
  if (item.streamUrl.startsWith('/api/server/')) {
    params.set('id', item.id);
  } else if (item.originalStreamPath) {
    params.set('bridgePath', item.originalStreamPath);
  } else {
    return item.streamUrl;
  }
  if (options?.quality) params.set('quality', options.quality);
  if (options?.startTimeSec && options.startTimeSec > 0) {
    params.set('t', String(Math.floor(options.startTimeSec)));
  }
  if (options?.audioStreamIndex !== undefined && options.audioStreamIndex >= 0) {
    params.set('audioStream', String(options.audioStreamIndex));
  }
  return `/api/server/hls/playlist.m3u8?${params.toString()}`;
}

export function buildEmbeddedSubtitleUrl(item: MediaItem, streamIndex: number): string {
  const params = new URLSearchParams();
  if (item.streamUrl.startsWith('/api/server/')) {
    params.set('id', item.id);
  } else if (item.originalStreamPath) {
    params.set('bridgePath', item.originalStreamPath);
  }
  params.set('stream', String(streamIndex));
  return `/api/server/subtitle-track?${params.toString()}`;
}

export async function testTranscodingDiagnostics(params?: {
  ffmpegPath?: string;
  ffprobePath?: string;
  hwAccel?: HwAccelMode;
}): Promise<TranscodeTestResponse> {
  const query = new URLSearchParams();
  if (params?.ffmpegPath?.trim()) query.set('ffmpegPath', params.ffmpegPath.trim());
  if (params?.ffprobePath?.trim()) query.set('ffprobePath', params.ffprobePath.trim());
  if (params?.hwAccel) query.set('hwAccel', params.hwAccel);
  const qs = query.toString();
  const res = await fetch(`/api/admin/transcoding/test${qs ? `?${qs}` : ''}`);
  if (!res.ok) throw new Error(`FFmpeg test failed (${res.status})`);
  return (await res.json()) as TranscodeTestResponse;
}

export async function fetchAdminOverview(): Promise<AdminOverviewResponse> {
  const res = await fetch('/api/admin/overview');
  if (!res.ok) throw new Error(`Failed to load Admin Dashboard (${res.status})`);
  return (await res.json()) as AdminOverviewResponse;
}

export async function saveTranscodingConfig(
  transcoding: TranscodingConfig
): Promise<{ ok: boolean; transcoding: TranscodingConfig }> {
  const res = await fetch('/api/admin/transcoding', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(transcoding),
  });
  if (!res.ok) throw new Error(`Failed to save transcoding settings (${res.status})`);
  return (await res.json()) as { ok: boolean; transcoding: TranscodingConfig };
}

export async function savePluginConfig(
  plugin: Partial<PluginConfig> & { id: string }
): Promise<{ ok: boolean; plugins: PluginConfig[] }> {
  const res = await fetch('/api/admin/plugins', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(plugin),
  });
  if (!res.ok) throw new Error(`Failed to update plugin (${res.status})`);
  return (await res.json()) as { ok: boolean; plugins: PluginConfig[] };
}

export async function deleteCustomPlugin(
  id: string
): Promise<{ ok: boolean; plugins: PluginConfig[] }> {
  const res = await fetch(`/api/admin/plugins/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
  if (!res.ok) throw new Error(`Failed to delete plugin (${res.status})`);
  return (await res.json()) as { ok: boolean; plugins: PluginConfig[] };
}

export async function killActiveSession(id: string): Promise<void> {
  await fetch(`/api/admin/sessions/${encodeURIComponent(id)}/kill`, { method: 'POST' });
}

export async function fetchRadioNowPlaying(
  settings: BridgeSettings,
  isConnected: boolean,
  params: {
    url?: string;
    station_id?: string;
    name?: string;
    favicon?: string;
    refresh?: boolean;
  }
): Promise<RadioNowPlaying> {
  const query = new URLSearchParams();
  if (params.url) query.set('url', params.url);
  if (params.station_id) query.set('station_id', params.station_id);
  if (params.name) query.set('name', params.name);
  if (params.favicon) query.set('favicon', params.favicon);
  if (params.refresh) query.set('refresh', '1');

  if (isConnected && settings.serverUrl.trim()) {
    try {
      return await bridgeFetch<RadioNowPlaying>(
        settings,
        `/api/omnigrid/radio/now-playing?${query.toString()}`
      );
    } catch {
      // Fall back to OmniGrid's built-in Express ICY prober if MediaGrabber endpoint is unreachable
    }
  }

  const res = await fetch(`/api/radio/now-playing?${query.toString()}`);
  if (!res.ok) {
    throw new Error(`Unable to fetch live radio metadata (${res.status})`);
  }
  return (await res.json()) as RadioNowPlaying;
}

export async function grabMedia(
  settings: BridgeSettings,
  payload: GrabRequest
): Promise<Record<string, unknown>> {
  const engine = payload.destination_engine || 'auto';
  const hasBridge = Boolean(settings.serverUrl?.trim());

  const runBuiltInServerGrab = async () => {
    const res = await fetch('/api/server/grab', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown> & { error?: string };
    if (!res.ok) {
      throw new Error(data.error || `Server grab failed (${res.status})`);
    }
    return data;
  };

  if (engine === 'server' || !hasBridge) {
    return runBuiltInServerGrab();
  }

  if (engine === 'bridge') {
    return bridgeFetch<Record<string, unknown>>(settings, '/api/omnigrid/grab', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });
  }

  try {
    return await bridgeFetch<Record<string, unknown>>(settings, '/api/omnigrid/grab', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });
  } catch {
    return runBuiltInServerGrab();
  }
}

export interface OrganizeShortsResponse {
  ok: boolean;
  movedCount: number;
  skippedCount: number;
  movedFiles: Array<{ from: string; to: string; title: string }>;
  errors: string[];
  targetDir: string;
  catalog: ServerCatalogResponse;
}

export async function organizeShortsToGallery(): Promise<OrganizeShortsResponse> {
  const res = await fetch('/api/server/organize-shorts', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
  });
  const data = (await res.json().catch(() => ({}))) as Partial<OrganizeShortsResponse> & {
    error?: string;
  };
  if (!res.ok) {
    throw new Error(data.error || `Failed to organize Shorts into Gallery (${res.status})`);
  }
  return data as OrganizeShortsResponse;
}

export async function fetchEpubChapters(
  settings: BridgeSettings,
  item: MediaItem
): Promise<EpubChaptersResponse> {
  if (!item.chaptersUrl) {
    throw new Error('This EPUB item does not provide a chapters endpoint.');
  }
  return bridgeFetch<EpubChaptersResponse>(settings, item.chaptersUrl);
}

export async function fetchCbzPages(
  settings: BridgeSettings,
  item: MediaItem
): Promise<CbzPagesResponse> {
  if (!item.pagesUrl) {
    throw new Error('This comic item does not provide a pages endpoint.');
  }
  return bridgeFetch<CbzPagesResponse>(settings, item.pagesUrl);
}

export function buildCbzPageImageUrl(
  settings: BridgeSettings,
  item: MediaItem,
  pageIndex: number
): string {
  if (!item.pagesUrl) return '';
  if (item.pagesUrl.startsWith('/api/server/')) {
    return `${item.pagesUrl.replace('/cbz/pages', '/cbz/page')}&page=${pageIndex}`;
  }
  try {
    const parsed = new URL(resolveBridgeUrl(settings.serverUrl, item.pagesUrl));
    parsed.pathname = parsed.pathname.replace(/\/pages\/?$/, '/page');
    parsed.searchParams.set('page', String(pageIndex));
    return buildBridgeMediaProxyUrl(settings.serverUrl, parsed.toString());
  } catch {
    return '';
  }
}

export async function fetchLyricsText(
  settings: BridgeSettings,
  item: MediaItem
): Promise<string | null> {
  if (item.localLyricsText) return item.localLyricsText;

  const lookupViaLrclib = async (): Promise<string | null> => {
    if (item.kind !== 'music' || !item.title.trim()) return null;
    try {
      const q = new URLSearchParams({ title: item.title });
      if (item.artist && item.artist !== 'Unknown Artist') q.set('artist', item.artist);
      if (item.album && item.album !== 'Single' && item.album !== 'Singles') {
        q.set('album', item.album);
      }
      const res = await fetch(`/api/lyrics/lookup?${q.toString()}`);
      if (!res.ok) return null;
      const text = await res.text();
      return text.trim() ? text : null;
    } catch {
      return null;
    }
  };

  if (!item.lyricsUrl) {
    return await lookupViaLrclib();
  }

  if (item.lyricsUrl.startsWith('/api/server/') || item.lyricsUrl.startsWith('/api/bridge/media')) {
    try {
      const res = await fetch(item.lyricsUrl);
      if (res.ok) {
        const text = await res.text();
        if (text.trim()) return text;
      }
    } catch {
      // Fall through to LRCLIB lookup
    }
    return await lookupViaLrclib();
  }

  try {
    const targetUrl = resolveBridgeUrl(settings.serverUrl, item.lyricsUrl);
    const endpoint = shouldRelayFetch(settings, targetUrl)
      ? `/api/bridge/relay?target=${encodeURIComponent(targetUrl)}`
      : targetUrl;

    const headers: Record<string, string> = {};
    if (settings.token.trim()) {
      headers.Authorization = `Bearer ${settings.token.trim()}`;
    }
    const res = await fetch(endpoint, { headers });
    if (res.ok) {
      const text = await res.text();
      if (text.trim()) return text;
    }
  } catch {
    // Fall through to LRCLIB lookup
  }

  return await lookupViaLrclib();
}

// --- Multi-User Profiles ---
export async function fetchServerProfiles(): Promise<UserProfile[]> {
  const res = await fetch('/api/server/profiles');
  if (!res.ok) throw new Error(`Failed to load profiles (${res.status})`);
  const data = (await res.json()) as { profiles: UserProfile[] };
  return data.profiles || [];
}

export async function createServerProfile(payload: {
  name: string;
  avatarColor?: string;
  avatarEmoji?: string;
  pin?: string;
  kidSafe?: boolean;
  allowedLibraries?: string[];
}): Promise<UserProfile> {
  const res = await fetch('/api/server/profiles', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = (await res.json().catch(() => ({}))) as { profile?: UserProfile; error?: string };
  if (!res.ok || !data.profile) {
    throw new Error(data.error || `Failed to create profile (${res.status})`);
  }
  return data.profile;
}

export async function verifyServerProfilePin(profileId: string, pin: string): Promise<boolean> {
  const res = await fetch(`/api/server/profiles/${encodeURIComponent(profileId)}/verify-pin`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pin }),
  });
  if (!res.ok) return false;
  const data = (await res.json()) as { valid?: boolean };
  return Boolean(data.valid);
}

export async function deleteServerProfile(profileId: string): Promise<void> {
  const res = await fetch(`/api/server/profiles/${encodeURIComponent(profileId)}`, {
    method: 'DELETE',
  });
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(data.error || `Failed to delete profile (${res.status})`);
  }
}

export async function fetchProfileState(profileId: string): Promise<ProfileState> {
  const res = await fetch(`/api/server/profiles/${encodeURIComponent(profileId)}/state`);
  if (!res.ok) throw new Error(`Failed to load profile state (${res.status})`);
  const data = (await res.json()) as { state: ProfileState };
  return data.state;
}

export async function saveProfileState(
  profileId: string,
  state: Partial<ProfileState>
): Promise<ProfileState> {
  const res = await fetch(`/api/server/profiles/${encodeURIComponent(profileId)}/state`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(state),
  });
  if (!res.ok) throw new Error(`Failed to save profile state (${res.status})`);
  const data = (await res.json()) as { state: ProfileState };
  return data.state;
}

// --- Auto-Watch & Auto-Organize Scheduler ---
export async function fetchAutoWatchConfig(): Promise<AutoWatchConfig> {
  const res = await fetch('/api/server/auto-watch');
  if (!res.ok) throw new Error(`Failed to load auto-watch settings (${res.status})`);
  const data = (await res.json()) as { config: AutoWatchConfig };
  return data.config;
}

export async function saveAutoWatchConfig(
  patch: Partial<AutoWatchConfig>
): Promise<AutoWatchConfig> {
  const res = await fetch('/api/server/auto-watch', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
  if (!res.ok) throw new Error(`Failed to save auto-watch settings (${res.status})`);
  const data = (await res.json()) as { config: AutoWatchConfig };
  return data.config;
}

export async function triggerAutoWatchRun(): Promise<{
  ok: boolean;
  config: AutoWatchConfig;
  movedShorts: number;
  newFilesCount: number;
}> {
  const res = await fetch('/api/server/auto-watch/run', { method: 'POST' });
  if (!res.ok) throw new Error(`Auto-watch scan failed (${res.status})`);
  return (await res.json()) as {
    ok: boolean;
    config: AutoWatchConfig;
    movedShorts: number;
    newFilesCount: number;
  };
}

// --- Subtitle Search & Sidecar Downloader ---
export async function searchRemoteSubtitles(
  query: string,
  language = 'en'
): Promise<RemoteSubtitleResult[]> {
  const params = new URLSearchParams({ q: query, lang: language });
  const res = await fetch(`/api/server/subtitles/search?${params.toString()}`);
  if (!res.ok) throw new Error(`Subtitle search failed (${res.status})`);
  const data = (await res.json()) as { results?: RemoteSubtitleResult[] };
  return data.results || [];
}

export async function downloadSubtitleToMedia(payload: {
  mediaId: string;
  downloadUrl: string;
  format?: 'srt' | 'vtt';
  language?: string;
}): Promise<{ ok: boolean; subtitleUrl: string }> {
  const res = await fetch('/api/server/subtitles/download', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    subtitleUrl?: string;
    error?: string;
  };
  if (!res.ok || !data.subtitleUrl) {
    throw new Error(data.error || `Failed to save subtitle (${res.status})`);
  }
  return { ok: true, subtitleUrl: data.subtitleUrl };
}

// --- Live TV DVR ---
export async function fetchDvrRecordings(): Promise<DvrRecording[]> {
  const res = await fetch('/api/server/dvr');
  if (!res.ok) throw new Error(`Failed to load DVR schedule (${res.status})`);
  const data = (await res.json()) as { recordings?: DvrRecording[] };
  return data.recordings || [];
}

export async function scheduleDvrRecording(payload: {
  channelId: string;
  channelName: string;
  streamUrl: string;
  title: string;
  startMs?: number;
  durationMin: number;
  padBeforeMin?: number;
  padAfterMin?: number;
  seriesPassId?: string;
  programKey?: string;
}): Promise<DvrRecording> {
  const res = await fetch('/api/server/dvr', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = (await res.json().catch(() => ({}))) as {
    recording?: DvrRecording;
    error?: string;
  };
  if (!res.ok || !data.recording) {
    throw new Error(data.error || `Failed to schedule DVR recording (${res.status})`);
  }
  return data.recording;
}

export async function cancelOrDeleteDvrRecording(id: string): Promise<void> {
  const res = await fetch(`/api/server/dvr/${encodeURIComponent(id)}`, { method: 'DELETE' });
  if (!res.ok) throw new Error(`Failed to remove DVR job (${res.status})`);
}

export async function fetchDvrSeriesPasses(): Promise<DvrSeriesPass[]> {
  try {
    const res = await fetch('/api/server/dvr/passes');
    if (!res.ok) return [];
    const data = (await res.json()) as { passes?: DvrSeriesPass[] };
    return data.passes || [];
  } catch {
    return [];
  }
}

export async function createDvrSeriesPass(payload: {
  seriesTitle: string;
  channelId: string;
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
}): Promise<{ pass: DvrSeriesPass; passes: DvrSeriesPass[]; newlyScheduled: DvrRecording[] }> {
  const res = await fetch('/api/server/dvr/passes', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = (await res.json().catch(() => ({}))) as {
    pass?: DvrSeriesPass;
    passes?: DvrSeriesPass[];
    newlyScheduled?: DvrRecording[];
    error?: string;
  };
  if (!res.ok || !data.pass) {
    throw new Error(data.error || `Failed to create series pass (${res.status})`);
  }
  return {
    pass: data.pass,
    passes: data.passes || [],
    newlyScheduled: data.newlyScheduled || [],
  };
}

export async function updateDvrSeriesPass(
  id: string,
  patch: Partial<Pick<DvrSeriesPass, 'enabled' | 'padBeforeMin' | 'padAfterMin' | 'keepMaxEpisodes'>>
): Promise<DvrSeriesPass[]> {
  const res = await fetch(`/api/server/dvr/passes/${encodeURIComponent(id)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
  const data = (await res.json().catch(() => ({}))) as { passes?: DvrSeriesPass[] };
  return data.passes || [];
}

export async function deleteDvrSeriesPass(id: string): Promise<DvrSeriesPass[]> {
  const res = await fetch(`/api/server/dvr/passes/${encodeURIComponent(id)}`, { method: 'DELETE' });
  const data = (await res.json().catch(() => ({}))) as { passes?: DvrSeriesPass[] };
  return data.passes || [];
}

export async function matchDvrSeriesPasses(
  programs: Array<{
    id?: string;
    channelId?: string;
    channelName?: string;
    streamUrl?: string;
    title?: string;
    startMs?: number;
    stopMs?: number;
  }>
): Promise<{ newlyScheduled: DvrRecording[]; recordings: DvrRecording[]; passes: DvrSeriesPass[] }> {
  const res = await fetch('/api/server/dvr/passes/match', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ programs }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    newlyScheduled?: DvrRecording[];
    recordings?: DvrRecording[];
    passes?: DvrSeriesPass[];
  };
  return {
    newlyScheduled: data.newlyScheduled || [],
    recordings: data.recordings || [],
    passes: data.passes || [],
  };
}

// --- Watch-Together Rooms ---
export async function createWatchPartyRoom(payload: {
  hostName: string;
  mediaId: string;
  mediaTitle: string;
  positionSec?: number;
  paused?: boolean;
}): Promise<WatchPartyRoom> {
  const res = await fetch('/api/watch-party', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(`Failed to create Watch Party (${res.status})`);
  const data = (await res.json()) as { room: WatchPartyRoom };
  return data.room;
}

export async function fetchWatchPartyRoom(roomId: string): Promise<WatchPartyRoom> {
  const res = await fetch(`/api/watch-party/${encodeURIComponent(roomId)}`);
  if (!res.ok) throw new Error(`Watch Party room not found (${res.status})`);
  const data = (await res.json()) as { room: WatchPartyRoom };
  return data.room;
}

export async function syncWatchPartyState(
  roomId: string,
  payload: {
    clientId: string;
    name: string;
    positionSec?: number;
    paused?: boolean;
    playbackRate?: number;
    mediaId?: string;
    mediaTitle?: string;
  }
): Promise<WatchPartyRoom> {
  const res = await fetch(`/api/watch-party/${encodeURIComponent(roomId)}/sync`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(`Watch Party sync failed (${res.status})`);
  const data = (await res.json()) as { room: WatchPartyRoom };
  return data.room;
}

// --- Smart Collections & Custom Playlists ---
export async function fetchCollections(): Promise<MediaCollection[]> {
  const res = await fetch('/api/server/collections');
  if (!res.ok) throw new Error(`Failed to load collections (${res.status})`);
  const data = (await res.json()) as { collections?: MediaCollection[] };
  return data.collections || [];
}

export async function saveCollection(
  collection: Partial<MediaCollection> & { name: string }
): Promise<MediaCollection[]> {
  const res = await fetch('/api/server/collections', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(collection),
  });
  if (!res.ok) throw new Error(`Failed to save collection (${res.status})`);
  const data = (await res.json()) as { collections: MediaCollection[] };
  return data.collections || [];
}

export async function deleteCollection(id: string): Promise<MediaCollection[]> {
  const res = await fetch(`/api/server/collections/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
  if (!res.ok) throw new Error(`Failed to delete collection (${res.status})`);
  const data = (await res.json()) as { collections: MediaCollection[] };
  return data.collections || [];
}

// --- Podcasts & RSS Feeds ---
export async function fetchPodcastFeeds(): Promise<PodcastFeed[]> {
  const res = await fetch('/api/server/podcasts');
  if (!res.ok) throw new Error(`Failed to load podcasts (${res.status})`);
  const data = (await res.json()) as { feeds?: PodcastFeed[] };
  return data.feeds || [];
}

export async function subscribePodcastFeed(feedUrl: string): Promise<PodcastFeed[]> {
  const res = await fetch('/api/server/podcasts', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ feedUrl }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    feeds?: PodcastFeed[];
    error?: string;
  };
  if (!res.ok || !data.feeds) {
    throw new Error(data.error || `Failed to subscribe podcast (${res.status})`);
  }
  return data.feeds;
}

export async function refreshPodcastFeed(id: string): Promise<PodcastFeed[]> {
  const res = await fetch(`/api/server/podcasts/${encodeURIComponent(id)}/refresh`, {
    method: 'POST',
  });
  if (!res.ok) throw new Error(`Failed to refresh podcast (${res.status})`);
  const data = (await res.json()) as { feeds: PodcastFeed[] };
  return data.feeds || [];
}

export async function deletePodcastFeed(id: string): Promise<PodcastFeed[]> {
  const res = await fetch(`/api/server/podcasts/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
  if (!res.ok) throw new Error(`Failed to unsubscribe podcast (${res.status})`);
  const data = (await res.json()) as { feeds: PodcastFeed[] };
  return data.feeds || [];
}

// --- Library Health & Cleaner ---
export async function fetchHealthAudit(): Promise<HealthAuditReport> {
  const res = await fetch('/api/server/health-audit');
  if (!res.ok) throw new Error(`Health audit failed (${res.status})`);
  return (await res.json()) as HealthAuditReport;
}

export async function cleanHealthFiles(
  filePaths: string[]
): Promise<{ ok: boolean; deletedCount: number; errors: string[]; report: HealthAuditReport }> {
  const res = await fetch('/api/server/health-audit/clean', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ filePaths }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    deletedCount?: number;
    errors?: string[];
    report?: HealthAuditReport;
    error?: string;
  };
  if (!res.ok || !data.report) {
    throw new Error(data.error || `Clean operation failed (${res.status})`);
  }
  return {
    ok: true,
    deletedCount: data.deletedCount || 0,
    errors: data.errors || [],
    report: data.report,
  };
}

// --- Anime / Manga AniList Sync ---
export async function searchAniList(
  query: string,
  type: 'ANIME' | 'MANGA' = 'MANGA'
): Promise<AniListMediaMatch[]> {
  const params = new URLSearchParams({ q: query, type });
  const res = await fetch(`/api/server/anilist/search?${params.toString()}`);
  if (!res.ok) throw new Error(`AniList search failed (${res.status})`);
  const data = (await res.json()) as { results?: AniListMediaMatch[] };
  return data.results || [];
}

export async function fetchShortsCreatorFeed(
  query: string,
  refresh = false,
  platform?: 'youtube' | 'tiktok' | 'instagram' | 'reddit' | 'vimeo' | 'rss'
): Promise<ShortsCreatorFeed> {
  const params = new URLSearchParams({ q: query });
  if (refresh) params.set('refresh', '1');
  if (platform) params.set('platform', platform);
  const res = await fetch(`/api/shorts/feed?${params.toString()}`);
  const data = (await res.json().catch(() => ({}))) as ShortsCreatorFeed & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || `Could not load Shorts feed (${res.status})`);
  }
  return data;
}

export async function fetchServerShortsFeeds(): Promise<ShortsCreatorFeed[]> {
  try {
    const res = await fetch('/api/shorts/feeds');
    if (!res.ok) return [];
    const data = (await res.json()) as { feeds?: ShortsCreatorFeed[] };
    return Array.isArray(data.feeds) ? data.feeds : [];
  } catch {
    return [];
  }
}

export async function syncServerShortsFeeds(feeds: ShortsCreatorFeed[]): Promise<void> {
  try {
    await fetch('/api/shorts/feeds', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ feeds }),
    });
  } catch {
    // Offline fallback stays in localStorage
  }
}

export async function resolveOnlineShortUrl(url: string): Promise<{
  video: ShortsFeedVideo;
  creatorName: string;
  creatorHandle: string;
}> {
  const res = await fetch(`/api/shorts/resolve-url?url=${encodeURIComponent(url.trim())}`);
  const data = (await res.json().catch(() => ({}))) as Partial<ShortsFeedVideo> & {
    video?: ShortsFeedVideo;
    creatorName?: string;
    creatorHandle?: string;
    error?: string;
  };
  const resolvedVideo: ShortsFeedVideo | null =
    data.video ||
    (data.videoId && data.url
      ? {
          videoId: data.videoId,
          title: data.title || 'Online Short',
          thumbnailUrl: data.thumbnailUrl || '',
          url: data.url,
          platform: data.platform || 'gallery',
          streamUrl: data.streamUrl,
          embedUrl: data.embedUrl,
        }
      : null);
  if (!res.ok || !resolvedVideo) {
    throw new Error(data.error || `Could not resolve Short/Reel URL (${res.status})`);
  }
  return {
    video: resolvedVideo,
    creatorName: data.creatorName || 'Social Creator',
    creatorHandle: data.creatorHandle || '@creator',
  };
}

export async function fetchServerYouTubeChannels(): Promise<YouTubeChannel[]> {
  try {
    const res = await fetch('/api/youtube/channels');
    if (!res.ok) return [];
    const data = (await res.json()) as { channels?: YouTubeChannel[] };
    return Array.isArray(data.channels) ? data.channels : [];
  } catch {
    return [];
  }
}

export async function syncServerYouTubeChannels(channels: YouTubeChannel[]): Promise<void> {
  try {
    await fetch('/api/youtube/channels', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        channels: channels.map((c) => ({
          channelId: c.channelId,
          handle: c.handle,
          title: c.title,
          url: c.url,
          avatarUrl: c.avatarUrl,
          bannerUrl: c.bannerUrl,
          subscriberText: c.subscriberText,
          description: c.description,
          isFavorite: Boolean(c.isFavorite),
          isFollowing: c.isFollowing !== false,
          autoGrab: Boolean(c.autoGrab),
          updatedAt: c.updatedAt,
        })),
      }),
    });
  } catch {
    // Offline fallback stays in localStorage
  }
}

export type YouTubeChannelSearchMatch = YouTubeChannelSearchCandidate;

export async function searchYouTubeChannels(query: string): Promise<YouTubeChannelSearchMatch[]> {
  const q = query.trim();
  if (!q) return [];
  const res = await fetch(`/api/youtube/search?q=${encodeURIComponent(q)}`);
  if (!res.ok) return [];
  const data = (await res.json()) as { results?: YouTubeChannelSearchMatch[] };
  return Array.isArray(data.results) ? data.results : [];
}

export async function fetchDiscoveredShorts(options: {
  topics: string[];
  platforms: string[];
  q?: string;
  refresh?: boolean;
}): Promise<ShortsDiscoverResponse> {
  const params = new URLSearchParams();
  if (options.topics.length > 0) {
    params.set('topics', options.topics.join(','));
  }
  if (options.platforms.length > 0) {
    params.set('platforms', options.platforms.join(','));
  }
  if (options.q?.trim()) {
    params.set('q', options.q.trim());
  }
  if (options.refresh) {
    params.set('refresh', '1');
  }
  const res = await fetch(`/api/shorts/discover?${params.toString()}`);
  const data = (await res.json().catch(() => ({}))) as ShortsDiscoverResponse & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || `Could not discover Shorts (${res.status})`);
  }
  return data;
}

export async function fetchDiscoverShorts(
  platform: 'all' | 'youtube' | 'tiktok' | 'instagram' | 'reddit' = 'all',
  refresh = false
) {
  const platforms = platform === 'all' ? ['youtube', 'tiktok', 'instagram', 'reddit'] : [platform];
  const res = await fetchDiscoveredShorts({
    topics: ['TV Show Clips', 'Movie Scenes'],
    platforms,
    refresh,
  });
  return Array.isArray(res.items) ? res.items : [];
}

export async function fetchShortsStreamCapabilities(): Promise<{ ytDlpAvailable: boolean }> {
  try {
    const res = await fetch('/api/shorts/capabilities');
    if (!res.ok) return { ytDlpAvailable: false };
    const data = (await res.json()) as { ytDlpAvailable?: boolean };
    return { ytDlpAvailable: Boolean(data.ytDlpAvailable) };
  } catch {
    return { ytDlpAvailable: false };
  }
}

export async function warmShortDirectStream(
  url: string
): Promise<{ ready: boolean; streamUrl?: string }> {
  try {
    const res = await fetch(`/api/shorts/warm-stream?url=${encodeURIComponent(url.trim())}`);
    if (!res.ok) return { ready: false };
    const data = (await res.json()) as { ready?: boolean; streamUrl?: string };
    return {
      ready: Boolean(data.ready),
      streamUrl: data.ready ? data.streamUrl : undefined,
    };
  } catch {
    return { ready: false };
  }
}

