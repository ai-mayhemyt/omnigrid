import {
  CastDeviceInfo,
  GrabberSchedule,
  GuestShareLink,
  HardwareTranscodeProbe,
  LiveTvPreferences,
  MediaBookmark,
  MediaChapter,
  MetadataCandidate,
  ProfileAnalyticsSummary,
  RadioRecordingEntry,
  RenamePreviewItem,
  ServerCatalogResponse,
  ServerGrabJob,
  ServerGrabStatusResponse,
  ServerNetworkInfo,
  StreamHealthResult,
  VirtualChannel,
  WatchlistEntry,
  WebhookConfig,
} from '../types/omnigrid';

// 1. Video & Audiobook Chapters
export async function fetchMediaChapters(mediaId: string): Promise<MediaChapter[]> {
  try {
    const res = await fetch(`/api/server/chapters?id=${encodeURIComponent(mediaId)}`);
    if (!res.ok) return [];
    const data = (await res.json()) as { chapters?: MediaChapter[] };
    return data.chapters || [];
  } catch {
    return [];
  }
}

// 2. Hardware Transcode Probe
export async function fetchHardwareTranscodeProbe(): Promise<HardwareTranscodeProbe | null> {
  try {
    const res = await fetch('/api/admin/transcoding/hw-probe');
    if (!res.ok) return null;
    return (await res.json()) as HardwareTranscodeProbe;
  } catch {
    return null;
  }
}

// 3. Seek Bar Thumbnail Sprite Cues
export interface ThumbnailCue {
  startSec: number;
  endSec: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

export async function fetchThumbnailCues(
  mediaId: string,
  durationSec: number
): Promise<{ spriteUrl: string; cues: ThumbnailCue[] }> {
  try {
    const res = await fetch(
      `/api/server/thumbnails/cues?id=${encodeURIComponent(mediaId)}&duration=${Math.round(durationSec || 1200)}`
    );
    if (!res.ok) return { spriteUrl: '', cues: [] };
    return (await res.json()) as { spriteUrl: string; cues: ThumbnailCue[] };
  } catch {
    return { spriteUrl: '', cues: [] };
  }
}

// 4. Timestamp Bookmarks
export async function fetchBookmarks(mediaId: string, profileId: string): Promise<MediaBookmark[]> {
  try {
    const res = await fetch(
      `/api/server/bookmarks?mediaId=${encodeURIComponent(mediaId)}&profileId=${encodeURIComponent(profileId)}`
    );
    if (!res.ok) return [];
    const data = (await res.json()) as { bookmarks?: MediaBookmark[] };
    return data.bookmarks || [];
  } catch {
    return [];
  }
}

export async function createBookmark(payload: {
  mediaId: string;
  profileId: string;
  positionSec: number;
  label: string;
}): Promise<MediaBookmark[]> {
  const res = await fetch('/api/server/bookmarks', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error('Failed to save bookmark');
  const data = (await res.json()) as { bookmarks?: MediaBookmark[] };
  return data.bookmarks || [];
}

export async function deleteBookmark(id: string): Promise<void> {
  await fetch(`/api/server/bookmarks/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

// 5. Live TV Preferences
export async function fetchLiveTvPrefs(): Promise<LiveTvPreferences> {
  try {
    const res = await fetch('/api/server/livetv/prefs');
    if (!res.ok) return { favoriteChannelIds: [], hiddenChannelIds: [] };
    const data = (await res.json()) as { prefs?: LiveTvPreferences };
    return data.prefs || { favoriteChannelIds: [], hiddenChannelIds: [] };
  } catch {
    return { favoriteChannelIds: [], hiddenChannelIds: [] };
  }
}

export async function saveLiveTvPrefs(prefs: LiveTvPreferences): Promise<LiveTvPreferences> {
  const res = await fetch('/api/server/livetv/prefs', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(prefs),
  });
  if (!res.ok) throw new Error('Failed to save Live TV channel preferences');
  const data = (await res.json()) as { prefs: LiveTvPreferences };
  return data.prefs;
}

// 6. Grabber Schedules
export async function fetchGrabberSchedules(): Promise<GrabberSchedule[]> {
  const res = await fetch('/api/server/grabber-schedules');
  if (!res.ok) return [];
  const data = (await res.json()) as { schedules?: GrabberSchedule[] };
  return data.schedules || [];
}

export async function createGrabberSchedule(payload: {
  url: string;
  label: string;
  preset: 'best-mp4' | 'audio-mp3' | 'shorts-vertical';
  targetLibrary: 'youtube' | 'gallery' | 'music';
  intervalHours: number;
}): Promise<GrabberSchedule[]> {
  const res = await fetch('/api/server/grabber-schedules', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = (await res.json().catch(() => ({}))) as { schedules?: GrabberSchedule[]; error?: string };
  if (!res.ok) throw new Error(data.error || 'Failed to add schedule');
  return data.schedules || [];
}

export async function runGrabberScheduleNow(id: string): Promise<GrabberSchedule[]> {
  const res = await fetch(`/api/server/grabber-schedules/${encodeURIComponent(id)}/run`, {
    method: 'POST',
  });
  const data = (await res.json().catch(() => ({}))) as { schedules?: GrabberSchedule[]; error?: string };
  if (!res.ok) throw new Error(data.error || 'Failed to run schedule');
  return data.schedules || [];
}

export async function deleteGrabberSchedule(id: string): Promise<GrabberSchedule[]> {
  const res = await fetch(`/api/server/grabber-schedules/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
  const data = (await res.json()) as { schedules?: GrabberSchedule[] };
  return data.schedules || [];
}

// 7. Browser Upload
export async function uploadFileToServerLibrary(
  file: File,
  library: string,
  onProgress?: (pct: number) => void
): Promise<{ ok: boolean; filePath: string; catalog?: ServerCatalogResponse }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/server/upload');
    xhr.setRequestHeader('X-Upload-Filename', file.name);
    xhr.setRequestHeader('X-Upload-Library', library);
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');
    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable && onProgress) {
        onProgress(Math.round((ev.loaded / ev.total) * 100));
      }
    };
    xhr.onload = () => {
      try {
        const parsed = JSON.parse(xhr.responseText || '{}') as {
          ok?: boolean;
          filePath?: string;
          catalog?: ServerCatalogResponse;
          error?: string;
        };
        if (xhr.status >= 200 && xhr.status < 300 && parsed.ok) {
          resolve({ ok: true, filePath: parsed.filePath || file.name, catalog: parsed.catalog });
        } else {
          reject(new Error(parsed.error || `Upload failed (${xhr.status})`));
        }
      } catch {
        reject(new Error(`Upload failed (${xhr.status})`));
      }
    };
    xhr.onerror = () => reject(new Error('Network error during upload'));
    xhr.send(file);
  });
}

// 8. Webhooks & Analytics
export async function fetchWebhookConfig(): Promise<WebhookConfig> {
  const res = await fetch('/api/server/webhooks');
  if (!res.ok) throw new Error('Failed to load webhook settings');
  const data = (await res.json()) as { config: WebhookConfig };
  return data.config;
}

export async function saveWebhookConfig(patch: Partial<WebhookConfig>): Promise<WebhookConfig> {
  const res = await fetch('/api/server/webhooks', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
  const data = (await res.json().catch(() => ({}))) as { config?: WebhookConfig; error?: string };
  if (!res.ok || !data.config) throw new Error(data.error || 'Failed to save webhook');
  return data.config;
}

export async function testWebhookConfig(): Promise<WebhookConfig> {
  const res = await fetch('/api/server/webhooks/test', { method: 'POST' });
  const data = (await res.json().catch(() => ({}))) as { config?: WebhookConfig; error?: string };
  if (!res.ok || !data.config) throw new Error(data.error || 'Webhook test failed');
  return data.config;
}

export async function fetchProfileAnalytics(profileId: string): Promise<ProfileAnalyticsSummary> {
  const res = await fetch(`/api/server/analytics?profileId=${encodeURIComponent(profileId)}`);
  if (!res.ok) throw new Error('Failed to load analytics');
  const data = (await res.json()) as { summary: ProfileAnalyticsSummary };
  return data.summary;
}

// 9. Network QR Info & Backup/Restore
export async function fetchServerNetworkInfo(): Promise<ServerNetworkInfo> {
  const res = await fetch('/api/server/network-info');
  if (!res.ok) throw new Error('Failed to inspect network interfaces');
  const data = (await res.json()) as { info: ServerNetworkInfo };
  return data.info;
}

export async function restoreBackupArchive(archive: unknown): Promise<void> {
  const res = await fetch('/api/server/backup/restore', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(archive),
  });
  const data = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) throw new Error(data.error || 'Backup restore failed');
}

// 10. Batch Rename Cleaner
export async function fetchRenamePreview(): Promise<RenamePreviewItem[]> {
  const res = await fetch('/api/server/tools/rename-preview', { method: 'POST' });
  if (!res.ok) throw new Error('Failed to scan rename candidates');
  const data = (await res.json()) as { items?: RenamePreviewItem[] };
  return data.items || [];
}

export async function applyBatchRename(
  operations: Array<{ currentPath: string; proposedPath: string }>
): Promise<{ renamedCount: number; errors: string[]; catalog?: ServerCatalogResponse }> {
  const res = await fetch('/api/server/tools/rename-apply', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ operations }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    renamedCount?: number;
    errors?: string[];
    catalog?: ServerCatalogResponse;
    error?: string;
  };
  if (!res.ok) throw new Error(data.error || 'Batch rename failed');
  return {
    renamedCount: data.renamedCount || 0,
    errors: data.errors || [],
    catalog: data.catalog,
  };
}

// 11. Metadata Candidates Picker
export async function fetchMetadataCandidates(
  query: string,
  kind: string
): Promise<MetadataCandidate[]> {
  const res = await fetch(
    `/api/server/metadata/candidates?q=${encodeURIComponent(query)}&kind=${encodeURIComponent(kind)}`
  );
  if (!res.ok) return [];
  const data = (await res.json()) as { candidates?: MetadataCandidate[] };
  return data.candidates || [];
}

// 12. Radio Recording & Stream Health
export async function fetchRadioRecordings(): Promise<RadioRecordingEntry[]> {
  const res = await fetch('/api/server/radio/recordings');
  if (!res.ok) return [];
  const data = (await res.json()) as { recordings?: RadioRecordingEntry[] };
  return data.recordings || [];
}

export async function startRadioRecording(payload: {
  stationId: string;
  stationName: string;
  url: string;
}): Promise<{ recording: RadioRecordingEntry; recordings: RadioRecordingEntry[] }> {
  const res = await fetch('/api/server/radio/record/start', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = (await res.json().catch(() => ({}))) as {
    recording?: RadioRecordingEntry;
    recordings?: RadioRecordingEntry[];
    error?: string;
  };
  if (!res.ok || !data.recording) throw new Error(data.error || 'Failed to start radio recording');
  return { recording: data.recording, recordings: data.recordings || [] };
}

export async function stopRadioRecording(recordingId: string): Promise<RadioRecordingEntry[]> {
  const res = await fetch('/api/server/radio/record/stop', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ recordingId }),
  });
  const data = (await res.json()) as { recordings?: RadioRecordingEntry[] };
  return data.recordings || [];
}

export async function checkStreamsHealth(
  streams: Array<{ id: string; url: string }>
): Promise<StreamHealthResult[]> {
  const res = await fetch('/api/server/health/check-streams', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ streams }),
  });
  if (!res.ok) throw new Error('Stream health check failed');
  const data = (await res.json()) as { results?: StreamHealthResult[] };
  return data.results || [];
}

// 13. Virtual 24/7 Channels & M3U Export
export async function fetchVirtualChannels(): Promise<VirtualChannel[]> {
  const res = await fetch('/api/server/virtual-channels');
  if (!res.ok) return [];
  const data = (await res.json()) as { channels?: VirtualChannel[] };
  return data.channels || [];
}

export async function createVirtualChannel(payload: {
  name: string;
  sourceLibrary: 'movies' | 'tv' | 'youtube' | 'music';
  itemIds?: string[];
}): Promise<VirtualChannel[]> {
  const res = await fetch('/api/server/virtual-channels', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = (await res.json().catch(() => ({}))) as { channels?: VirtualChannel[]; error?: string };
  if (!res.ok) throw new Error(data.error || 'Failed to create virtual channel');
  return data.channels || [];
}

export async function deleteVirtualChannel(id: string): Promise<VirtualChannel[]> {
  const res = await fetch(`/api/server/virtual-channels/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
  const data = (await res.json()) as { channels?: VirtualChannel[] };
  return data.channels || [];
}

export async function tuneVirtualChannelNow(
  id: string
): Promise<{ currentItem: { id: string; title: string; streamUrl: string } | null; offsetSec: number }> {
  const res = await fetch(`/api/server/virtual-channels/${encodeURIComponent(id)}/now`);
  if (!res.ok) throw new Error('Virtual channel is empty');
  return (await res.json()) as {
    currentItem: { id: string; title: string; streamUrl: string } | null;
    offsetSec: number;
  };
}

// 14. Watchlist
export async function fetchWatchlist(): Promise<WatchlistEntry[]> {
  const res = await fetch('/api/server/watchlist');
  if (!res.ok) return [];
  const data = (await res.json()) as { entries?: WatchlistEntry[] };
  return data.entries || [];
}

export async function addToWatchlist(payload: {
  title: string;
  mediaType?: 'movie' | 'tv' | 'anime';
  year?: string;
  posterUrl?: string;
  overview?: string;
  id?: string;
  status?: 'planned' | 'grabbed';
}): Promise<WatchlistEntry[]> {
  const res = await fetch('/api/server/watchlist', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = (await res.json().catch(() => ({}))) as { entries?: WatchlistEntry[]; error?: string };
  if (!res.ok) throw new Error(data.error || 'Failed to save watchlist entry');
  return data.entries || [];
}

export async function removeFromWatchlist(id: string): Promise<WatchlistEntry[]> {
  const res = await fetch(`/api/server/watchlist/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
  const data = (await res.json()) as { entries?: WatchlistEntry[] };
  return data.entries || [];
}

// 15. Expiring Guest Share Links
export async function fetchShareLinks(): Promise<GuestShareLink[]> {
  const res = await fetch('/api/server/shares');
  if (!res.ok) return [];
  const data = (await res.json()) as { shares?: GuestShareLink[] };
  return data.shares || [];
}

export async function createShareLink(payload: {
  targetType: 'item' | 'collection';
  targetId: string;
  title: string;
  ttlHours: number;
}): Promise<{ share: GuestShareLink; shares: GuestShareLink[] }> {
  const res = await fetch('/api/server/shares', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = (await res.json().catch(() => ({}))) as {
    share?: GuestShareLink;
    shares?: GuestShareLink[];
    error?: string;
  };
  if (!res.ok || !data.share) throw new Error(data.error || 'Failed to create share link');
  return { share: data.share, shares: data.shares || [] };
}

export async function revokeShareLink(token: string): Promise<GuestShareLink[]> {
  const res = await fetch(`/api/server/shares/${encodeURIComponent(token)}`, {
    method: 'DELETE',
  });
  const data = (await res.json()) as { shares?: GuestShareLink[] };
  return data.shares || [];
}

export async function fetchPublicSharePayload(token: string): Promise<{
  share: { token: string; title: string; targetType: 'item' | 'collection'; expiresAt: number };
  items: Array<{ id: string; title: string; extension: string; streamUrl: string }>;
}> {
  const res = await fetch(`/api/share/${encodeURIComponent(token)}`);
  const data = (await res.json().catch(() => ({}))) as {
    share?: { token: string; title: string; targetType: 'item' | 'collection'; expiresAt: number };
    items?: Array<{ id: string; title: string; extension: string; streamUrl: string }>;
    error?: string;
  };
  if (!res.ok || !data.share) throw new Error(data.error || 'Share link invalid or expired');
  return { share: data.share, items: data.items || [] };
}

// 16. Server-Synced Skip Intro Markers
export interface IntroMarkerRecord {
  startSec: number;
  endSec: number;
  updatedAt?: number;
}

export async function fetchIntroMarkers(): Promise<Record<string, IntroMarkerRecord>> {
  try {
    const res = await fetch('/api/server/intro-markers');
    if (!res.ok) return {};
    const data = (await res.json()) as { markers?: Record<string, IntroMarkerRecord> };
    return data.markers || {};
  } catch {
    return {};
  }
}

export async function saveIntroMarker(
  seriesKey: string,
  startSec: number,
  endSec: number
): Promise<Record<string, IntroMarkerRecord>> {
  const res = await fetch('/api/server/intro-markers', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ seriesKey, startSec, endSec }),
  });
  if (!res.ok) throw new Error('Failed to save intro marker');
  const data = (await res.json()) as { markers?: Record<string, IntroMarkerRecord> };
  return data.markers || {};
}

export async function deleteIntroMarker(
  seriesKey: string
): Promise<Record<string, IntroMarkerRecord>> {
  const res = await fetch(`/api/server/intro-markers/${encodeURIComponent(seriesKey)}`, {
    method: 'DELETE',
  });
  if (!res.ok) throw new Error('Failed to remove intro marker');
  const data = (await res.json()) as { markers?: Record<string, IntroMarkerRecord> };
  return data.markers || {};
}

// 17. LAN UPnP / DLNA Smart TV Casting
export async function fetchCastDevices(): Promise<CastDeviceInfo[]> {
  try {
    const res = await fetch('/api/server/cast/devices');
    if (!res.ok) return [];
    const data = (await res.json()) as { devices?: CastDeviceInfo[] };
    return Array.isArray(data.devices) ? data.devices : [];
  } catch {
    return [];
  }
}

export async function castToLanDevice(
  deviceId: string,
  mediaId: string,
  title?: string
): Promise<{ ok: boolean; deviceName: string; streamUrl: string }> {
  const res = await fetch('/api/server/cast/play', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ deviceId, mediaId, title }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    deviceName?: string;
    streamUrl?: string;
    error?: string;
  };
  if (!res.ok || !data.ok) {
    throw new Error(data.error || `Cast request failed (${res.status})`);
  }
  return {
    ok: true,
    deviceName: data.deviceName || 'Smart TV',
    streamUrl: data.streamUrl || '',
  };
}

// 18. Built-in Server Grab Queue
export async function fetchServerGrabQueue(): Promise<ServerGrabStatusResponse> {
  const res = await fetch('/api/server/grab');
  if (!res.ok) {
    throw new Error(`Failed to load server grab queue (${res.status})`);
  }
  return (await res.json()) as ServerGrabStatusResponse;
}

export async function submitServerGrab(payload: {
  url?: string;
  urls?: string[];
  mode?: 'video' | 'audio' | 'direct';
  target_library?: 'youtube' | 'gallery' | 'music' | 'movies' | 'books';
  format_preset?: 'best-mp4' | '1080p-mp4' | '720p-mp4' | 'audio-mp3' | 'shorts-vertical' | 'direct-file';
  options?: {
    embed_subtitles?: boolean;
    sponsorblock?: boolean;
    playlist_mode?: 'single' | 'playlist';
    target_library?: 'youtube' | 'gallery' | 'music' | 'movies' | 'books';
    destination?: 'youtube' | 'gallery' | 'music' | 'movies' | 'books';
    is_short?: boolean;
    title?: string;
  };
}): Promise<{ ok: boolean; jobs: ServerGrabJob[]; queue: ServerGrabJob[]; message: string }> {
  const res = await fetch('/api/server/grab', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    jobs?: ServerGrabJob[];
    queue?: ServerGrabJob[];
    message?: string;
    error?: string;
  };
  if (!res.ok || !data.ok) {
    throw new Error(data.error || `Server grab request failed (${res.status})`);
  }
  return {
    ok: true,
    jobs: data.jobs || [],
    queue: data.queue || [],
    message: data.message || 'Queued on OmniGrid server',
  };
}

export async function cancelServerGrabJob(id: string): Promise<ServerGrabJob[]> {
  const res = await fetch(`/api/server/grab/${encodeURIComponent(id)}/cancel`, {
    method: 'POST',
  });
  const data = (await res.json().catch(() => ({}))) as { jobs?: ServerGrabJob[]; error?: string };
  if (!res.ok) throw new Error(data.error || 'Failed to cancel grab job');
  return data.jobs || [];
}

export async function deleteServerGrabJob(id: string): Promise<ServerGrabJob[]> {
  const res = await fetch(`/api/server/grab/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
  const data = (await res.json().catch(() => ({}))) as { jobs?: ServerGrabJob[]; error?: string };
  if (!res.ok) throw new Error(data.error || 'Failed to remove grab job');
  return data.jobs || [];
}
