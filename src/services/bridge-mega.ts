import {
  ActorProfileSummary,
  ArtistProfileSummary,
  CalendarEventItem,
  HistoryImportResult,
  HouseholdRequestItem,
  LiveTvChannelOverride,
  MediaGallerySpecs,
  MissingEpisodeGap,
  ParentalPolicy,
  RadioDirectoryStation,
  RadioHistoryEntry,
  RadioIcyNowPlaying,
  RadioPresetSlot,
  RadioShowSchedule,
  RemoteControlCommand,
  RemoteDeviceSession,
  RetentionRule,
  ScrobbleConfig,
  StorageAnalyticsReport,
  UpdateChannel,
  UpdateCheckReport,
} from '../types/omnigrid';

// 1. Phone-to-TV Remote Control
export async function fetchRemoteDevices(): Promise<RemoteDeviceSession[]> {
  try {
    const res = await fetch('/api/server/remote/devices');
    if (!res.ok) return [];
    const data = (await res.json()) as { devices?: RemoteDeviceSession[] };
    return data.devices || [];
  } catch {
    return [];
  }
}

export async function sendRemoteHeartbeat(payload: Partial<RemoteDeviceSession> & { deviceId: string }): Promise<void> {
  try {
    await fetch('/api/server/remote/heartbeat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  } catch {
    // ignore
  }
}

export async function sendRemoteCommand(payload: {
  targetDeviceId: string;
  action: RemoteControlCommand['action'];
  value?: number;
  mediaId?: string;
  senderName?: string;
}): Promise<{ ok: boolean }> {
  const res = await fetch('/api/server/remote/command', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error('Target screen unavailable.');
  return (await res.json()) as { ok: boolean };
}

// 2. Watch Party Chat & Reactions
export async function sendWatchPartyChat(
  roomId: string,
  sender: string,
  text: string,
  id?: string
): Promise<void> {
  await fetch(`/api/watch-party/${encodeURIComponent(roomId)}/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id, sender, text }),
  });
}

export async function sendWatchPartyReaction(
  roomId: string,
  sender: string,
  emoji: string,
  id?: string
): Promise<void> {
  await fetch(`/api/watch-party/${encodeURIComponent(roomId)}/react`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id, sender, emoji }),
  });
}

// 3. Video Clip & GIF Exporter
export async function exportMediaClip(payload: {
  mediaId: string;
  startSec: number;
  endSec: number;
  format: 'mp4' | 'gif' | 'png';
  saveToGallery: boolean;
}): Promise<{ ok: boolean; fileName: string; savedToGallery: boolean; downloadUrl: string; catalog?: unknown }> {
  const res = await fetch('/api/server/clips/export', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = (await res.json()) as {
    ok?: boolean;
    fileName?: string;
    savedToGallery?: boolean;
    downloadUrl?: string;
    catalog?: unknown;
    error?: string;
  };
  if (!res.ok) throw new Error(data.error || 'Clip export failed');
  return {
    ok: Boolean(data.ok),
    fileName: data.fileName || 'clip',
    savedToGallery: Boolean(data.savedToGallery),
    downloadUrl: data.downloadUrl || '',
    catalog: data.catalog,
  };
}

// 4. Parental Controls
export async function fetchParentalPolicy(profileId: string): Promise<ParentalPolicy> {
  const res = await fetch(`/api/server/profiles/${encodeURIComponent(profileId)}/restrictions`);
  if (!res.ok) {
    return { profileId, maxAgeRating: 'ALL', blockedGenres: [], blockedLibraries: [], updatedAt: Date.now() };
  }
  const data = (await res.json()) as { policy: ParentalPolicy };
  return data.policy;
}

export async function saveParentalPolicy(
  profileId: string,
  payload: { pin?: string; maxAgeRating: ParentalPolicy['maxAgeRating']; blockedGenres: string[]; blockedLibraries: string[] }
): Promise<ParentalPolicy> {
  const res = await fetch(`/api/server/profiles/${encodeURIComponent(profileId)}/restrictions`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = (await res.json()) as { policy?: ParentalPolicy; error?: string };
  if (!res.ok || !data.policy) throw new Error(data.error || 'Failed to save parental controls');
  return data.policy;
}

// 5. Missing Episodes & Storage Analytics & Cache Clean
export async function fetchMissingEpisodes(): Promise<MissingEpisodeGap[]> {
  try {
    const res = await fetch('/api/server/tools/missing-episodes');
    if (!res.ok) return [];
    const data = (await res.json()) as { gaps?: MissingEpisodeGap[] };
    return data.gaps || [];
  } catch {
    return [];
  }
}

export async function fetchStorageAnalytics(): Promise<StorageAnalyticsReport | null> {
  try {
    const res = await fetch('/api/server/tools/storage-analytics');
    if (!res.ok) return null;
    const data = (await res.json()) as { report?: StorageAnalyticsReport };
    return data.report || null;
  } catch {
    return null;
  }
}

export async function cleanServerCaches(): Promise<{ reclaimedBytes: number }> {
  const res = await fetch('/api/server/tools/cache-clean', { method: 'POST' });
  const data = (await res.json()) as { reclaimedBytes?: number };
  return { reclaimedBytes: data.reclaimedBytes || 0 };
}

// 6. History Import & Scrobbling
export async function importWatchHistory(content: string, profileId: string): Promise<HistoryImportResult> {
  const res = await fetch('/api/server/history/import', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ content, profileId }),
  });
  const data = (await res.json()) as { result?: HistoryImportResult; error?: string };
  if (!res.ok || !data.result) throw new Error(data.error || 'Import failed');
  return data.result;
}

export async function fetchScrobbleConfig(): Promise<ScrobbleConfig> {
  const res = await fetch('/api/server/scrobble/config');
  if (!res.ok) return { enabled: false, traktUsername: '', autoMarkCompleteAtPercent: 90 };
  const data = (await res.json()) as { config: ScrobbleConfig };
  return data.config;
}

export async function saveScrobbleConfig(cfg: Partial<ScrobbleConfig>): Promise<ScrobbleConfig> {
  const res = await fetch('/api/server/scrobble/config', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(cfg),
  });
  const data = (await res.json()) as { config: ScrobbleConfig };
  return data.config;
}

// 7. Calendar
export async function fetchScheduleCalendar(): Promise<CalendarEventItem[]> {
  try {
    const res = await fetch('/api/server/calendar');
    if (!res.ok) return [];
    const data = (await res.json()) as { events?: CalendarEventItem[] };
    return data.events || [];
  } catch {
    return [];
  }
}

// 8. Kodi .NFO & Subtitle Sidecar Saver
export async function exportMetadataNfo(mediaId: string, metadata?: Record<string, unknown>): Promise<string> {
  const res = await fetch('/api/server/metadata/export-nfo', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ mediaId, metadata }),
  });
  const data = (await res.json()) as { nfoPath?: string; error?: string };
  if (!res.ok) throw new Error(data.error || 'Failed to export .nfo');
  return data.nfoPath || '';
}

export async function importMetadataNfo(mediaId: string): Promise<Record<string, unknown>> {
  const res = await fetch('/api/server/metadata/import-nfo', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ mediaId }),
  });
  const data = (await res.json()) as { metadata?: Record<string, unknown>; error?: string };
  if (!res.ok || !data.metadata) throw new Error(data.error || 'No .nfo sidecar found');
  return data.metadata;
}

export async function saveSubtitleSidecar(payload: {
  mediaId: string;
  rawText: string;
  format: 'vtt' | 'srt';
  offsetSec: number;
  lang: string;
}): Promise<{ sidecarPath: string; cueCount: number; catalog?: unknown }> {
  const res = await fetch('/api/server/subtitles/save-sidecar', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = (await res.json()) as { sidecarPath?: string; cueCount?: number; catalog?: unknown; error?: string };
  if (!res.ok) throw new Error(data.error || 'Failed to save subtitle sidecar');
  return {
    sidecarPath: data.sidecarPath || '',
    cueCount: data.cueCount || 0,
    catalog: data.catalog,
  };
}

// 9. Gallery Specs & Dictionary
export async function fetchGallerySpecs(mediaId: string): Promise<MediaGallerySpecs | null> {
  try {
    const res = await fetch(`/api/server/gallery/specs?id=${encodeURIComponent(mediaId)}`);
    if (!res.ok) return null;
    const data = (await res.json()) as { specs?: MediaGallerySpecs };
    return data.specs || null;
  } catch {
    return null;
  }
}

export async function lookupDictionaryWord(word: string): Promise<{
  word: string;
  phonetic: string;
  meanings: Array<{ partOfSpeech: string; definitions: Array<{ definition?: string; example?: string }> }>;
}> {
  const res = await fetch(`/api/server/dictionary?word=${encodeURIComponent(word)}`);
  const data = (await res.json()) as {
    word?: string;
    phonetic?: string;
    meanings?: Array<{ partOfSpeech: string; definitions: Array<{ definition?: string; example?: string }> }>;
    error?: string;
  };
  if (!res.ok) throw new Error(data.error || 'Word not found');
  return { word: data.word || word, phonetic: data.phonetic || '', meanings: data.meanings || [] };
}

// 10. Channel Overrides & Household Requests & ID3 & Retention
export async function fetchChannelOverrides(): Promise<LiveTvChannelOverride[]> {
  try {
    const res = await fetch('/api/server/livetv/channel-overrides');
    if (!res.ok) return [];
    const data = (await res.json()) as { overrides?: LiveTvChannelOverride[] };
    return data.overrides || [];
  } catch {
    return [];
  }
}

export async function saveChannelOverride(override: LiveTvChannelOverride): Promise<LiveTvChannelOverride[]> {
  const res = await fetch('/api/server/livetv/channel-overrides', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(override),
  });
  const data = (await res.json()) as { overrides?: LiveTvChannelOverride[]; error?: string };
  if (!res.ok) throw new Error(data.error || 'Failed to save channel override');
  return data.overrides || [];
}

export async function fetchHouseholdRequests(): Promise<HouseholdRequestItem[]> {
  try {
    const res = await fetch('/api/server/requests');
    if (!res.ok) return [];
    const data = (await res.json()) as { requests?: HouseholdRequestItem[] };
    return data.requests || [];
  } catch {
    return [];
  }
}

export async function createHouseholdRequest(payload: {
  title: string;
  mediaType: HouseholdRequestItem['mediaType'];
  requestedBy: string;
  note?: string;
}): Promise<HouseholdRequestItem[]> {
  const res = await fetch('/api/server/requests', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = (await res.json()) as { requests?: HouseholdRequestItem[] };
  return data.requests || [];
}

export async function updateHouseholdRequestStatus(
  id: string,
  status: HouseholdRequestItem['status']
): Promise<HouseholdRequestItem[]> {
  const res = await fetch(`/api/server/requests/${encodeURIComponent(id)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ status }),
  });
  const data = (await res.json()) as { requests?: HouseholdRequestItem[] };
  return data.requests || [];
}

export async function deleteHouseholdRequest(id: string): Promise<HouseholdRequestItem[]> {
  const res = await fetch(`/api/server/requests/${encodeURIComponent(id)}`, { method: 'DELETE' });
  const data = (await res.json()) as { requests?: HouseholdRequestItem[] };
  return data.requests || [];
}

export async function writeMusicId3Tags(payload: {
  mediaId: string;
  title?: string;
  artist?: string;
  album?: string;
  genre?: string;
  year?: string;
  track?: string;
}): Promise<{ ok: boolean; catalog?: unknown }> {
  const res = await fetch('/api/server/music/write-tags', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = (await res.json()) as { ok?: boolean; catalog?: unknown; error?: string };
  if (!res.ok) throw new Error(data.error || 'Failed to write audio tags');
  return { ok: true, catalog: data.catalog };
}

export async function fetchRetentionRules(): Promise<RetentionRule[]> {
  try {
    const res = await fetch('/api/server/retention-rules');
    if (!res.ok) return [];
    const data = (await res.json()) as { rules?: RetentionRule[] };
    return data.rules || [];
  } catch {
    return [];
  }
}

export async function createRetentionRule(payload: {
  name: string;
  target: RetentionRule['target'];
  maxAgeDays: number;
  watchedOnly: boolean;
}): Promise<RetentionRule[]> {
  const res = await fetch('/api/server/retention-rules', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = (await res.json()) as { rules?: RetentionRule[] };
  return data.rules || [];
}

export async function deleteRetentionRule(id: string): Promise<RetentionRule[]> {
  const res = await fetch(`/api/server/retention-rules/${encodeURIComponent(id)}`, { method: 'DELETE' });
  const data = (await res.json()) as { rules?: RetentionRule[] };
  return data.rules || [];
}

export async function runRetentionRulesNow(): Promise<{ deletedCount: number; rules: RetentionRule[]; catalog?: unknown }> {
  const res = await fetch('/api/server/retention-rules/run', { method: 'POST' });
  return (await res.json()) as { deletedCount: number; rules: RetentionRule[]; catalog?: unknown };
}

// 11. Artist & Actor Pages Hub
export async function fetchArtistProfile(artistName: string): Promise<ArtistProfileSummary> {
  const res = await fetch(`/api/server/artists/profile?name=${encodeURIComponent(artistName)}`);
  const data = (await res.json()) as { profile?: ArtistProfileSummary; error?: string };
  if (!res.ok || !data.profile) throw new Error(data.error || 'Artist unavailable');
  return data.profile;
}

export async function fetchActorProfile(actorName: string): Promise<ActorProfileSummary> {
  const res = await fetch(`/api/server/actors/profile?name=${encodeURIComponent(actorName)}`);
  const data = (await res.json()) as { profile?: ActorProfileSummary; error?: string };
  if (!res.ok || !data.profile) throw new Error(data.error || 'Actor unavailable');
  return data.profile;
}

// 12. Radio Pro (ICY, History, Directory, Presets, Schedules)
export async function fetchRadioIcyNowPlaying(
  url: string,
  stationId?: string,
  stationName?: string
): Promise<RadioIcyNowPlaying | null> {
  try {
    const qs = new URLSearchParams({ url });
    if (stationId) qs.set('stationId', stationId);
    if (stationName) qs.set('stationName', stationName);
    const res = await fetch(`/api/server/radio/icy?${qs.toString()}`);
    if (!res.ok) return null;
    const data = (await res.json()) as { nowPlaying?: RadioIcyNowPlaying };
    return data.nowPlaying || null;
  } catch {
    return null;
  }
}

export async function fetchRadioHistory(): Promise<RadioHistoryEntry[]> {
  try {
    const res = await fetch('/api/server/radio/history');
    if (!res.ok) return [];
    const data = (await res.json()) as { history?: RadioHistoryEntry[] };
    return data.history || [];
  } catch {
    return [];
  }
}

export async function searchRadioDirectory(params: {
  q?: string;
  country?: string;
  tag?: string;
}): Promise<RadioDirectoryStation[]> {
  const qs = new URLSearchParams();
  if (params.q) qs.set('q', params.q);
  if (params.country) qs.set('country', params.country);
  if (params.tag) qs.set('tag', params.tag);
  const res = await fetch(`/api/server/radio/directory?${qs.toString()}`);
  const data = (await res.json()) as { stations?: RadioDirectoryStation[]; error?: string };
  if (!res.ok) throw new Error(data.error || 'Radio directory search failed');
  return data.stations || [];
}

export async function fetchRadioPresets(): Promise<RadioPresetSlot[]> {
  try {
    const res = await fetch('/api/server/radio/presets');
    if (!res.ok) return [];
    const data = (await res.json()) as { presets?: RadioPresetSlot[] };
    return data.presets || [];
  } catch {
    return [];
  }
}

export async function saveRadioPreset(slot: number, stationId: string): Promise<RadioPresetSlot[]> {
  const res = await fetch('/api/server/radio/presets', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ slot, stationId }),
  });
  const data = (await res.json()) as { presets?: RadioPresetSlot[] };
  return data.presets || [];
}

export async function fetchRadioSchedules(): Promise<RadioShowSchedule[]> {
  try {
    const res = await fetch('/api/server/radio/schedules');
    if (!res.ok) return [];
    const data = (await res.json()) as { schedules?: RadioShowSchedule[] };
    return data.schedules || [];
  } catch {
    return [];
  }
}

export async function createRadioSchedule(payload: {
  stationId: string;
  stationName: string;
  streamUrl: string;
  showTitle: string;
  dayOfWeek: number;
  hour: number;
  minute: number;
  durationMinutes: number;
  autoSplitBySong: boolean;
}): Promise<RadioShowSchedule[]> {
  const res = await fetch('/api/server/radio/schedules', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = (await res.json()) as { schedules?: RadioShowSchedule[]; error?: string };
  if (!res.ok) throw new Error(data.error || 'Failed to save radio schedule');
  return data.schedules || [];
}

export async function deleteRadioSchedule(id: string): Promise<RadioShowSchedule[]> {
  const res = await fetch(`/api/server/radio/schedules/${encodeURIComponent(id)}`, { method: 'DELETE' });
  const data = (await res.json()) as { schedules?: RadioShowSchedule[] };
  return data.schedules || [];
}

// 13. Full Release & Nightly Update Checker
export async function checkForUpdates(repo?: string): Promise<UpdateCheckReport> {
  const qs = repo ? `?repo=${encodeURIComponent(repo)}` : '';
  const res = await fetch(`/api/server/updates${qs}`);
  if (!res.ok) throw new Error('Update check failed.');
  return (await res.json()) as UpdateCheckReport;
}

export async function saveUpdateChannelConfig(
  preferredChannel: UpdateChannel,
  repo?: string
): Promise<{ preferredChannel: UpdateChannel; repo: string }> {
  const res = await fetch('/api/server/updates/config', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ preferredChannel, ...(repo ? { repo } : {}) }),
  });
  const data = (await res.json()) as { preferredChannel?: UpdateChannel; repo?: string; error?: string };
  if (!res.ok) throw new Error(data.error || 'Failed to save update channel');
  return {
    preferredChannel: data.preferredChannel || 'release',
    repo: data.repo || 'ai-mayhemyt/omnigrid',
  };
}

export interface UpdateApplyResult {
  ok: boolean;
  applied: boolean;
  restartRequired: boolean;
  newCommit?: string;
  message: string;
  steps: Array<{ label: string; ok: boolean; detail: string }>;
}

export async function applyServerUpdate(
  preferredChannel: UpdateChannel,
  repo?: string
): Promise<UpdateApplyResult> {
  const res = await fetch('/api/server/updates/apply', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ preferredChannel, ...(repo ? { repo } : {}) }),
  });
  const data = (await res.json()) as UpdateApplyResult & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || 'Failed to apply server update.');
  }
  return data;
}
