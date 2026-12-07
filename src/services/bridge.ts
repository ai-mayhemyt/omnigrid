import {
  AdminOverviewResponse,
  BridgeSettings,
  BridgeVerifyResponse,
  CatalogResponse,
  CbzPagesResponse,
  EpubChaptersResponse,
  GrabRequest,
  HwAccelMode,
  MediaItem,
  MediaProbeResponse,
  MetadataRecord,
  PluginConfig,
  RadioNowPlaying,
  RadioStation,
  ServerBrowseResponse,
  ServerCatalogResponse,
  ServerConfigResponse,
  ServerDirectoryConfig,
  TranscodeQuality,
  TranscodeTestResponse,
  TranscodingConfig,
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

export async function saveServerBridgeConfig(url: string, token?: string): Promise<void> {
  try {
    await fetch('/api/admin/bridge', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        url: normalizeServerUrl(url),
        ...(token !== undefined && token.trim() ? { token: token.trim() } : {}),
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
  config: Partial<ServerDirectoryConfig>
): Promise<{
  ok: boolean;
  config: ServerDirectoryConfig;
  configPath?: string;
  catalog: ServerCatalogResponse;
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
    catalog: ServerCatalogResponse;
  };
}

export async function fetchServerCatalog(): Promise<ServerCatalogResponse> {
  const res = await fetch('/api/server/catalog');
  if (!res.ok) throw new Error(`Failed to scan server directories (${res.status})`);
  return (await res.json()) as ServerCatalogResponse;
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

export async function fetchCatalog(
  settings: BridgeSettings,
  library: 'all' | 'cinema' | 'music' | 'audiobooks' | 'books' | 'radio' = 'all',
  limit = 250
): Promise<CatalogResponse> {
  const raw = await bridgeFetch<CatalogResponse>(
    settings,
    `/api/omnigrid/catalog?library=${encodeURIComponent(library)}&limit=${limit}`
  );
  return {
    ...raw,
    cinema: (raw.cinema || []).map((i) => hydrateMediaItem(settings, i)),
    music: (raw.music || []).map((i) => hydrateMediaItem(settings, i)),
    audiobooks: (raw.audiobooks || []).map((i) => hydrateMediaItem(settings, i)),
    books: (raw.books || []).map((i) => hydrateMediaItem(settings, i)),
    radio: raw.radio || [],
  };
}

export async function enrichMetadataBatch(
  items: MediaItem[]
): Promise<Record<string, MetadataRecord>> {
  if (items.length === 0) return {};
  try {
    const res = await fetch('/api/metadata/enrich-batch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        items: items.slice(0, 60).map((i) => ({
          id: i.id,
          kind: i.kind,
          sourceLibrary: i.sourceLibrary,
          title: i.title,
          artist: i.artist,
          album: i.album,
          year: i.year,
          relativePath: i.relativePath,
        })),
      }),
    });
    if (!res.ok) return {};
    const data = (await res.json()) as { enriched?: Record<string, MetadataRecord> };
    return data.enriched || {};
  } catch {
    return {};
  }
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
  return `/api/server/transcode?${params.toString()}`;
}

export function buildHlsTranscodeUrl(
  item: MediaItem,
  options?: {
    quality?: Exclude<TranscodeQuality, 'direct'>;
    startTimeSec?: number;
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
  return `/api/server/hls/playlist.m3u8?${params.toString()}`;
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
  return bridgeFetch<Record<string, unknown>>(settings, '/api/omnigrid/grab', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });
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
