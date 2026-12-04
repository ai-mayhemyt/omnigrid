import {
  BridgeSettings,
  BridgeVerifyResponse,
  CatalogResponse,
  CbzPagesResponse,
  EpubChaptersResponse,
  GrabRequest,
  MediaItem,
  RadioNowPlaying,
  ServerBrowseResponse,
  ServerCatalogResponse,
  ServerConfigResponse,
  ServerDirectoryConfig,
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
  musicDir: '',
  comicsDir: '',
  booksDir: '',
  audiobooksDir: '',
  liveTvM3uUrl: '',
  liveTvEpgUrl: '',
};

export function normalizeServerUrl(url: string): string {
  return url.trim().replace(/\/+$/, '');
}

export function resolveBridgeUrl(serverUrl: string, pathOrUrl: string): string {
  if (!pathOrUrl) return '';
  if (
    pathOrUrl.startsWith('/api/server/') ||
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

async function bridgeFetch<T>(
  settings: BridgeSettings,
  pathOrUrl: string,
  init?: RequestInit
): Promise<T> {
  if (pathOrUrl.startsWith('/api/server/')) {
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

  const endpoint = settings.useRelay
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

export async function fetchServerConfig(): Promise<ServerConfigResponse> {
  const res = await fetch('/api/server/config');
  if (!res.ok) throw new Error(`Failed to fetch server config (${res.status})`);
  return (await res.json()) as ServerConfigResponse;
}

export async function saveServerConfig(
  config: ServerDirectoryConfig
): Promise<{ ok: boolean; config: ServerDirectoryConfig; catalog: ServerCatalogResponse }> {
  const res = await fetch('/api/server/config', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(config),
  });
  if (!res.ok) throw new Error(`Failed to save server config (${res.status})`);
  return (await res.json()) as {
    ok: boolean;
    config: ServerDirectoryConfig;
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
    streamUrl: resolveBridgeUrl(settings.serverUrl, item.streamUrl),
    downloadUrl: item.downloadUrl ? resolveBridgeUrl(settings.serverUrl, item.downloadUrl) : undefined,
    artworkUrl: item.artworkUrl ? resolveBridgeUrl(settings.serverUrl, item.artworkUrl) : undefined,
    subtitleUrl: item.subtitleUrl ? resolveBridgeUrl(settings.serverUrl, item.subtitleUrl) : undefined,
    lyricsUrl: item.lyricsUrl ? resolveBridgeUrl(settings.serverUrl, item.lyricsUrl) : undefined,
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
    const directUrl = parsed.toString();
    return settings.useRelay
      ? `/api/bridge/relay?target=${encodeURIComponent(directUrl)}`
      : directUrl;
  } catch {
    return '';
  }
}

export async function fetchLyricsText(
  settings: BridgeSettings,
  item: MediaItem
): Promise<string | null> {
  if (item.localLyricsText) return item.localLyricsText;
  if (!item.lyricsUrl) return null;

  if (item.lyricsUrl.startsWith('/api/server/')) {
    const res = await fetch(item.lyricsUrl);
    if (!res.ok) return null;
    return await res.text();
  }

  const targetUrl = resolveBridgeUrl(settings.serverUrl, item.lyricsUrl);
  const endpoint = settings.useRelay
    ? `/api/bridge/relay?target=${encodeURIComponent(targetUrl)}`
    : targetUrl;

  const headers: Record<string, string> = {};
  if (settings.token.trim()) {
    headers.Authorization = `Bearer ${settings.token.trim()}`;
  }
  const res = await fetch(endpoint, { headers });
  if (!res.ok) return null;
  return await res.text();
}
