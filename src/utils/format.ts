import { LrcLine, MediaItem, MusicReleaseType, PlaybackProgress } from '../types/omnigrid';

export function isMediaWatched(prog?: PlaybackProgress): boolean {
  if (!prog) return false;
  if (prog.completed) return true;
  if (prog.durationSec > 0 && prog.positionSec >= prog.durationSec * 0.9) return true;
  return false;
}

export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const idx = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / Math.pow(1024, idx);
  return `${value >= 10 || idx === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[idx]}`;
}

export function stripExtension(filename: string): string {
  return filename.replace(/\.[^/.]+$/, '');
}

export function getParentFolder(relativePath: string): string {
  const normalized = relativePath.replace(/\\/g, '/');
  const parts = normalized.split('/').filter(Boolean);
  if (parts.length <= 1) return 'Library Root';
  return parts.slice(0, -1).join(' / ');
}

export function parseLrc(lrcContent: string): LrcLine[] {
  const lines: LrcLine[] = [];
  const rawLines = lrcContent.split(/\r?\n/);

  for (const raw of rawLines) {
    const matches = [...raw.matchAll(/\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g)];
    if (matches.length === 0) continue;
    const text = raw.replace(/\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g, '').trim();
    if (!text) continue;

    for (const m of matches) {
      const mins = parseInt(m[1], 10);
      const secs = parseInt(m[2], 10);
      const fracRaw = m[3] || '0';
      const frac = parseInt(fracRaw, 10) / Math.pow(10, fracRaw.length);
      lines.push({
        timeSec: mins * 60 + secs + frac,
        text,
      });
    }
  }

  return lines.sort((a, b) => a.timeSec - b.timeSec);
}

export interface CinemaGroup {
  folder: string;
  items: MediaItem[];
}

export function groupCinemaByFolder(items: MediaItem[]): CinemaGroup[] {
  const map = new Map<string, MediaItem[]>();
  for (const item of items) {
    const folder = getParentFolder(item.relativePath || item.filename);
    const list = map.get(folder) || [];
    list.push(item);
    map.set(folder, list);
  }
  return Array.from(map.entries())
    .map(([folder, groupItems]) => ({
      folder,
      items: groupItems.sort((a, b) => a.title.localeCompare(b.title, undefined, { numeric: true })),
    }))
    .sort((a, b) => a.folder.localeCompare(b.folder));
}

export type MusicReleaseBucket = 'album' | 'single' | 'ep' | 'other';

export const MUSIC_RELEASE_TYPE_LABELS: Record<MusicReleaseType, string> = {
  album: 'Album',
  single: 'Single',
  ep: 'EP',
  compilation: 'Compilation',
  live: 'Live',
  soundtrack: 'Soundtrack',
  remix: 'Remix',
  other: 'Other Release',
};

export function getReleaseTypeLabel(type?: MusicReleaseType): string {
  return type ? MUSIC_RELEASE_TYPE_LABELS[type] || 'Release' : 'Album';
}

export function getReleaseBucket(type?: MusicReleaseType): MusicReleaseBucket {
  if (type === 'single') return 'single';
  if (type === 'ep') return 'ep';
  if (type === 'compilation' || type === 'live' || type === 'soundtrack' || type === 'remix' || type === 'other') {
    return 'other';
  }
  return 'album';
}

export function classifyReleaseTokens(
  rawValues: string[],
  isCompilation?: boolean
): MusicReleaseType | undefined {
  const tokens = rawValues
    .flatMap((v) => String(v || '').split(/[;,/|]+/))
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);

  if (tokens.some((t) => /\b(soundtrack|ost|score)\b/.test(t))) return 'soundtrack';
  if (tokens.some((t) => /\blive\b/.test(t))) return 'live';
  if (tokens.some((t) => /\bremix(es)?\b/.test(t))) return 'remix';
  if (tokens.some((t) => /\bcompilation\b/.test(t))) return 'compilation';
  if (tokens.some((t) => /^ep$|\bextended\s*play\b|\bep\b/.test(t)) && !tokens.some((t) => /\b(album|lp)\b/.test(t))) return 'ep';
  if (tokens.some((t) => /\bsingle\b/.test(t)) && !tokens.some((t) => /\b(album|lp)\b/.test(t))) return 'single';
  if (tokens.some((t) => /\b(mixtape|dj-mix|dj mix|broadcast|demo|spokenword|interview|audiobook|other)\b/.test(t))) {
    return 'other';
  }
  if (tokens.some((t) => /\b(album|lp)\b/.test(t))) return 'album';
  if (isCompilation) return 'compilation';
  return undefined;
}

export function extractReleaseMetadataFromTags(
  meta: {
    common?: {
      releaseType?: string[];
      releaseStatus?: string;
      compilation?: boolean;
      trackTotal?: number;
      discTotal?: number;
    };
    native?: Record<string, Array<{ id?: string; value?: unknown }>>;
  },
  fallbackContext?: {
    album?: string;
    albumArtist?: string;
    relativePath?: string;
    trackNumber?: number;
    trackTotal?: number;
  }
): {
  releaseType?: MusicReleaseType;
  releaseTypesRaw?: string[];
  releaseStatus?: string;
  isCompilation?: boolean;
  releaseTypeSource?: 'tag' | 'inferred';
} {
  const rawSet = new Map<string, string>();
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
  const nativeMaps = meta.native ? Object.values(meta.native) : [];
  for (const tagList of nativeMaps) {
    if (!Array.isArray(tagList)) continue;
    for (const tag of tagList) {
      const id = String(tag?.id || '').trim();
      if (!id) continue;
      if (
        /^(?:TXXX:(?:MusicBrainz Album Type|RELEASETYPE|RELEASE\s*TYPE|ALBUMTYPE|ALBUM\s*TYPE)|RELEASETYPE|RELEASE\s*TYPE|MUSICBRAINZ_ALBUMTYPE|MusicBrainz\/Album Type|----:com\.apple\.iTunes:MusicBrainz Album Type|ALBUMTYPE)$/i.test(
          id
        )
      ) {
        addRaw(tag.value);
      } else if (/^(?:TCMP|cpil|COMPILATION)$/i.test(id)) {
        const strVal = String(tag.value ?? '').trim().toLowerCase();
        if (tag.value === true || tag.value === 1 || strVal === '1' || strVal === 'true') {
          isCompilation = true;
        }
      }
    }
  }

  const releaseTypesRaw = Array.from(rawSet.values());
  const releaseStatus = meta.common?.releaseStatus?.trim() || undefined;
  const taggedType = classifyReleaseTokens(releaseTypesRaw, isCompilation);

  if (taggedType) {
    return {
      releaseType: taggedType,
      releaseTypesRaw: releaseTypesRaw.length > 0 ? releaseTypesRaw : undefined,
      releaseStatus,
      isCompilation,
      releaseTypeSource: 'tag',
    };
  }

  const inferred = inferReleaseTypeFromHints({
    album: fallbackContext?.album,
    albumArtist: fallbackContext?.albumArtist,
    relativePath: fallbackContext?.relativePath,
    trackNumber: fallbackContext?.trackNumber,
    trackTotal: fallbackContext?.trackTotal ?? meta.common?.trackTotal,
    discTotal: meta.common?.discTotal,
    isCompilation,
  });

  return {
    releaseType: inferred?.releaseType,
    releaseTypesRaw: releaseTypesRaw.length > 0 ? releaseTypesRaw : undefined,
    releaseStatus,
    isCompilation,
    releaseTypeSource: inferred ? 'inferred' : undefined,
  };
}

export function inferReleaseTypeFromHints(input: {
  album?: string;
  albumArtist?: string;
  relativePath?: string;
  trackNumber?: number;
  trackTotal?: number;
  discTotal?: number;
  trackCount?: number;
  isCompilation?: boolean;
}): { releaseType: MusicReleaseType; reason: string } | null {
  const album = (input.album || '').trim();
  const albumLower = album.toLowerCase();
  const relLower = (input.relativePath || '').replace(/\\/g, '/').toLowerCase();
  const artistLower = (input.albumArtist || '').trim().toLowerCase();
  const total = input.trackTotal;
  const discTotal = input.discTotal;
  const count = input.trackCount;
  const maxTrack = input.trackNumber;
  const hasRealAlbumTitle = Boolean(albumLower && albumLower !== 'single' && albumLower !== 'singles' && albumLower !== 'ep');
  const isAlbumLength =
    (typeof discTotal === 'number' && discTotal >= 2) ||
    (typeof count === 'number' && count >= 7) ||
    (typeof total === 'number' && total >= 7) ||
    (typeof maxTrack === 'number' && maxTrack >= 7);

  if (input.isCompilation || artistLower === 'various artists' || /\b(greatest hits|best of|anthology|compilation|complete collection)\b/i.test(album)) {
    return { releaseType: 'compilation', reason: input.isCompilation ? 'Compilation flag' : 'Inferred from compilation title/artist' };
  }
  if (/\b(soundtrack|original score|ost)\b/i.test(album) || /\/(?:soundtracks?|ost)\//.test(relLower)) {
    return { releaseType: 'soundtrack', reason: 'Inferred from soundtrack title/folder' };
  }
  if (/\b(live at|live in|live from|unplugged)\b|[\[(]live[\])]|\s[-–]\s*live\b/i.test(album) || /\/live\//.test(relLower)) {
    return { releaseType: 'live', reason: 'Inferred from live title/folder' };
  }
  if (/[\[(]remix(?:es)?[\])]|\bremixes\b/i.test(album) || /\/remixes?\//.test(relLower)) {
    return { releaseType: 'remix', reason: 'Inferred from remix title/folder' };
  }
  if (
    albumLower === 'ep' ||
    /[\[(]ep[\])]|\s[-–]\s*ep\b|\bep$/i.test(album) ||
    (!isAlbumLength && /\/eps?\//.test(relLower))
  ) {
    return { releaseType: 'ep', reason: 'Inferred from EP title/folder' };
  }
  if (
    albumLower === 'single' ||
    albumLower === 'singles' ||
    (!isAlbumLength && /[\[(]single[\])]|\s[-–]\s*single\b/i.test(album)) ||
    (!isAlbumLength && (!hasRealAlbumTitle || ((count === undefined || count <= 2) && (!maxTrack || maxTrack <= 2) && (!total || total <= 2))) && /\/singles?\//.test(relLower))
  ) {
    return { releaseType: 'single', reason: 'Inferred from single title/folder' };
  }

  if (typeof discTotal === 'number' && discTotal >= 2) {
    return { releaseType: 'album', reason: `Multi-disc release (${discTotal} discs)` };
  }
  if (typeof count === 'number' && count >= 7) {
    return { releaseType: 'album', reason: `${count} tracks in release` };
  }
  if (typeof total === 'number' && total >= 7) {
    return { releaseType: 'album', reason: `Track total tag: ${total} tracks` };
  }
  if (typeof maxTrack === 'number' && maxTrack >= 4) {
    return { releaseType: 'album', reason: `Track numbering reaches #${maxTrack}` };
  }
  if (typeof total === 'number' && total > 0) {
    if (total <= 2 && (count === undefined || count <= 2)) {
      return { releaseType: 'single', reason: `Track total tag: ${total} ${total === 1 ? 'track' : 'tracks'}` };
    }
    if (total >= 3 && total <= 6) {
      return { releaseType: 'ep', reason: `Track total tag: ${total} tracks (EP range)` };
    }
  }
  if (typeof count === 'number') {
    if (count >= 7) {
      return { releaseType: 'album', reason: `${count}-track album release` };
    }
    if (count >= 3 && (!maxTrack || maxTrack <= 6)) {
      return { releaseType: 'ep', reason: `${count}-track release (EP range)` };
    }
    if (count === 1 && (!maxTrack || maxTrack <= 1)) {
      return { releaseType: 'single', reason: 'Standalone 1-track release (no multi-track album tags)' };
    }
    if (count === 2 && (!maxTrack || maxTrack <= 2)) {
      return { releaseType: 'single', reason: '2-track release (A/B single length)' };
    }
    return { releaseType: 'album', reason: 'Partial multi-track album' };
  }
  return null;
}

export interface AlbumGroup {
  album: string;
  albumSort?: string;
  artist: string;
  artworkUrl?: string;
  year?: string | number;
  releaseType: MusicReleaseType;
  releaseTypesRaw: string[];
  releaseStatus?: string;
  isCompilation?: boolean;
  releaseTypeSource: 'tag' | 'inferred';
  releaseReason: string;
  trackTotal?: number;
  discTotal?: number;
  tracks: MediaItem[];
}

export function compareMusicTracksByMetadata(a: MediaItem, b: MediaItem): number {
  const discA = typeof a.discNumber === 'number' && a.discNumber > 0 ? a.discNumber : 1;
  const discB = typeof b.discNumber === 'number' && b.discNumber > 0 ? b.discNumber : 1;
  if (discA !== discB) return discA - discB;

  const hasTrackA = typeof a.trackNumber === 'number' && a.trackNumber > 0;
  const hasTrackB = typeof b.trackNumber === 'number' && b.trackNumber > 0;
  if (hasTrackA && hasTrackB && a.trackNumber !== b.trackNumber) {
    return a.trackNumber! - b.trackNumber!;
  }
  if (hasTrackA !== hasTrackB) {
    return hasTrackA ? -1 : 1;
  }

  return a.title.localeCompare(b.title, undefined, { numeric: true, sensitivity: 'base' });
}

export function compareLibraryTracksByMetadata(a: MediaItem, b: MediaItem): number {
  const artistA = (a.albumArtist || a.artist || '').trim();
  const artistB = (b.albumArtist || b.artist || '').trim();
  const artistCmp = artistA.localeCompare(artistB, undefined, { sensitivity: 'base' });
  if (artistCmp !== 0) return artistCmp;

  const albumA = (a.albumSort || a.album || '').trim();
  const albumB = (b.albumSort || b.album || '').trim();
  const albumCmp = albumA.localeCompare(albumB, undefined, { numeric: true, sensitivity: 'base' });
  if (albumCmp !== 0) return albumCmp;

  return compareMusicTracksByMetadata(a, b);
}

function getAlbumFolderKey(item: MediaItem): string {
  const rel = (item.relativePath || '').replace(/\\/g, '/');
  const parts = rel.split('/').filter(Boolean);
  if (parts.length <= 1) return '';
  const dirParts = parts.slice(0, -1);
  const lastDir = dirParts[dirParts.length - 1] || '';
  if (/^(?:cd|disc|disk|vol|volume)\s*0*\d+$/i.test(lastDir) && dirParts.length >= 2) {
    return dirParts.slice(0, -1).join('/').toLowerCase();
  }
  return dirParts.join('/').toLowerCase();
}

export function normalizeAlbumTitleForMatch(raw?: string): string {
  const cleaned = (raw || '')
    .trim()
    .replace(/\s*[\[(](?:disc|cd|disk)\s*0*\d+(?:\s*of\s*\d+)?[\])]\s*$/i, '')
    .replace(/\s*[-–:]\s*(?:disc|cd|disk)\s*0*\d+\s*$/i, '')
    .replace(/\s*[\[(](?:explicit|clean|remaster(?:ed)?(?:\s+\d{4})?|deluxe(?:\s+edition)?|super\s+deluxe|expanded(?:\s+edition)?|bonus\s+track(?:s)?(?:\s+edition)?|anniversary(?:\s+edition)?)[\])]\s*/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned;
}

const GENERIC_ALBUM_TITLES = new Set([
  'single',
  'singles',
  'greatest hits',
  'best of',
  'live',
  'unplugged',
  'soundtrack',
  'original soundtrack',
  'ost',
  'compilation',
  'hits',
  'ep',
  'vol. 1',
  'volume 1',
  'vol 1',
  'self-titled',
  'music',
  'downloads',
  'unknown album',
]);

function getArtistTokens(raw?: string): string[] {
  if (!raw) return [];
  const lower = raw
    .toLowerCase()
    .replace(/\((?:feat|ft|with)\.?\s+[^)]+\)/gi, '')
    .trim();
  if (!lower || lower === 'unknown artist' || lower === 'various artists') return [];
  const parts = lower
    .split(/\s*(?:,|&|;|\band\b|\bfeat\.?\b|\bft\.?\b|\bx\b|\/)\s*/i)
    .map((s) => s.trim())
    .filter((s) => s.length >= 2);
  return Array.from(new Set([lower, ...parts]));
}

export function groupMusicByAlbum(items: MediaItem[]): AlbumGroup[] {
  interface InternalGroup {
    group: AlbumGroup;
    albumLower: string;
    artistLower: string;
    folderKeys: Set<string>;
    artistTokens: Set<string>;
    years: Set<string>;
  }

  const bucketsByAlbum = new Map<string, InternalGroup[]>();

  const mergeGroups = (target: InternalGroup, source: InternalGroup) => {
    target.group.tracks.push(...source.group.tracks);
    for (const f of source.folderKeys) target.folderKeys.add(f);
    for (const t of source.artistTokens) target.artistTokens.add(t);
    for (const y of source.years) target.years.add(y);
    if (
      source.group.album.length < target.group.album.length &&
      normalizeAlbumTitleForMatch(source.group.album).toLowerCase() === target.albumLower
    ) {
      target.group.album = source.group.album;
    }
    if (target.group.artist === 'Unknown Artist' && source.group.artist !== 'Unknown Artist') {
      target.group.artist = source.group.artist;
      target.artistLower = source.group.artist.toLowerCase();
    } else if (
      source.group.artist !== 'Unknown Artist' &&
      source.group.artist.length < target.group.artist.length &&
      target.artistLower.includes(source.artistLower)
    ) {
      target.group.artist = source.group.artist;
      target.artistLower = source.artistLower;
    }
    if (!target.group.artworkUrl && source.group.artworkUrl) {
      target.group.artworkUrl = source.group.artworkUrl;
    }
    if (!target.group.year && source.group.year !== undefined) {
      target.group.year = source.group.year;
    }
    if (!target.group.albumSort && source.group.albumSort) {
      target.group.albumSort = source.group.albumSort;
    }
  };

  for (const item of items) {
    const rawAlbumTag = (item.album || '').trim();
    const rawAlbumLower = rawAlbumTag.toLowerCase();
    const isGenericLooseSingleTag =
      !rawAlbumTag ||
      rawAlbumLower === 'single' ||
      rawAlbumLower === 'singles' ||
      rawAlbumLower === 'unknown album' ||
      rawAlbumLower === 'downloads' ||
      rawAlbumLower === 'music';

    const parentFolder = getParentFolder(item.relativePath || item.filename);
    const parentLower = parentFolder.toLowerCase();
    const usableParentFolder =
      parentFolder &&
      parentLower !== 'library root' &&
      parentLower !== 'music' &&
      parentLower !== 'singles' &&
      parentLower !== 'single' &&
      parentLower !== 'downloads' &&
      parentLower !== 'unknown album'
        ? parentFolder
        : '';

    // Prevent unrelated loose tracks (e.g. multiple singles tagged Album="Single" or in root Music folder)
    // from collapsing into one giant "Single" album by splitting each standalone single by track title.
    const looseTrackTitle = (item.title || stripExtension(item.filename) || 'Single').trim();
    const rawAlbumName = isGenericLooseSingleTag
      ? usableParentFolder && !rawAlbumTag
        ? usableParentFolder
        : looseTrackTitle
      : rawAlbumTag;

    const cleanAlbumName = normalizeAlbumTitleForMatch(rawAlbumName) || rawAlbumName;
    const albumLower = cleanAlbumName.toLowerCase();
    const isGenericTitle = GENERIC_ALBUM_TITLES.has(albumLower);
    const rawArtist = (item.albumArtist || item.artist)?.trim() || 'Unknown Artist';
    const rawArtistLower = rawArtist.toLowerCase();
    const folderKey = getAlbumFolderKey(item);
    const tokens = getArtistTokens(
      [item.albumArtist, item.artist].filter(Boolean).join(', ') || rawArtist
    );
    const yearStr = item.year !== undefined && String(item.year).trim() ? String(item.year).trim() : '';

    const candidates = bucketsByAlbum.get(albumLower) || [];
    const matchedList: InternalGroup[] = [];

    for (const cand of candidates) {
      if (isGenericLooseSingleTag) {
        if (cand.artistLower === rawArtistLower) {
          matchedList.push(cand);
        }
        continue;
      }

      // 1. Exact artist/albumArtist match
      if (cand.artistLower === rawArtistLower) {
        matchedList.push(cand);
        continue;
      }
      // 2. Shared non-root album directory folder (including CD1 / Disc 1 stripping)
      if (folderKey && cand.folderKeys.has(folderKey)) {
        matchedList.push(cand);
        continue;
      }
      // 3. Shared primary/featured artist token or placeholder artist
      if (
        rawArtist === 'Unknown Artist' ||
        cand.group.artist === 'Unknown Artist' ||
        tokens.some((t) => cand.artistTokens.has(t))
      ) {
        matchedList.push(cand);
        continue;
      }
      // 4. Distinctive non-generic album title released in the exact same year
      if (!isGenericTitle && albumLower.length >= 8 && yearStr && cand.years.has(yearStr)) {
        matchedList.push(cand);
        continue;
      }
    }

    if (matchedList.length > 0) {
      const primary = matchedList[0];
      primary.group.tracks.push(item);
      if (folderKey) primary.folderKeys.add(folderKey);
      for (const t of tokens) primary.artistTokens.add(t);
      if (yearStr) primary.years.add(yearStr);
      if (cleanAlbumName.length < primary.group.album.length) {
        primary.group.album = cleanAlbumName;
      }
      if (primary.group.artist === 'Unknown Artist' && rawArtist !== 'Unknown Artist') {
        primary.group.artist = rawArtist;
        primary.artistLower = rawArtistLower;
      } else if (
        item.albumArtist?.trim() &&
        item.albumArtist.trim().length < primary.group.artist.length &&
        primary.artistLower.includes(item.albumArtist.trim().toLowerCase())
      ) {
        primary.group.artist = item.albumArtist.trim();
        primary.artistLower = primary.group.artist.toLowerCase();
      }
      if (!primary.group.artworkUrl && item.artworkUrl) {
        primary.group.artworkUrl = item.artworkUrl;
      }
      if (!primary.group.year && item.year !== undefined) {
        primary.group.year = item.year;
      }
      if (!primary.group.albumSort && item.albumSort) {
        primary.group.albumSort = item.albumSort;
      }

      if (matchedList.length > 1) {
        const extras = new Set(matchedList.slice(1));
        for (const extra of extras) {
          mergeGroups(primary, extra);
        }
        bucketsByAlbum.set(
          albumLower,
          candidates.filter((c) => !extras.has(c))
        );
      }
    } else {
      const created: InternalGroup = {
        group: {
          album: cleanAlbumName,
          albumSort: item.albumSort,
          artist: rawArtist,
          artworkUrl: item.artworkUrl,
          year: item.year,
          releaseType: 'album',
          releaseTypesRaw: [],
          releaseTypeSource: 'inferred',
          releaseReason: 'Album release',
          tracks: [item],
        },
        albumLower,
        artistLower: rawArtistLower,
        folderKeys: new Set(folderKey ? [folderKey] : []),
        artistTokens: new Set(tokens),
        years: new Set(yearStr ? [yearStr] : []),
      };
      candidates.push(created);
      bucketsByAlbum.set(albumLower, candidates);
    }
  }

  const groups: AlbumGroup[] = [];
  for (const list of bucketsByAlbum.values()) {
    for (const entry of list) {
      const g = entry.group;
      g.tracks.sort(compareMusicTracksByMetadata);
      if (!g.artworkUrl) {
        g.artworkUrl = g.tracks.find((t) => Boolean(t.artworkUrl))?.artworkUrl;
      }

      const rawTagSet = new Map<string, string>();
      const taggedTypeVotes = new Map<MusicReleaseType, number>();
      let releaseStatus: string | undefined;
      let isCompilation = false;
      let maxTrackTotal = 0;
      let maxDiscTotal = 0;
      let maxTrackNum = 0;

      for (const t of g.tracks) {
        if (t.releaseTypesRaw) {
          for (const raw of t.releaseTypesRaw) {
            if (!rawTagSet.has(raw.toLowerCase())) rawTagSet.set(raw.toLowerCase(), raw);
          }
        }
        if (t.releaseTypeSource === 'tag' && t.releaseType) {
          taggedTypeVotes.set(t.releaseType, (taggedTypeVotes.get(t.releaseType) || 0) + 1);
        }
        if (!releaseStatus && t.releaseStatus) releaseStatus = t.releaseStatus;
        if (t.isCompilation) isCompilation = true;
        if (typeof t.trackTotal === 'number' && t.trackTotal > maxTrackTotal) maxTrackTotal = t.trackTotal;
        if (typeof t.discTotal === 'number' && t.discTotal > maxDiscTotal) maxDiscTotal = t.discTotal;
        if (typeof t.trackNumber === 'number' && t.trackNumber > maxTrackNum) maxTrackNum = t.trackNumber;
      }

      g.releaseTypesRaw = Array.from(rawTagSet.values());
      g.releaseStatus = releaseStatus;
      g.isCompilation = isCompilation || undefined;
      g.trackTotal = maxTrackTotal > 0 ? maxTrackTotal : undefined;
      g.discTotal = maxDiscTotal > 0 ? maxDiscTotal : undefined;

      const samplePath = g.tracks.find((t) => Boolean(t.relativePath))?.relativePath;
      const hinted = inferReleaseTypeFromHints({
        album: g.album,
        albumArtist: g.artist,
        relativePath: samplePath,
        trackNumber: maxTrackNum > 0 ? maxTrackNum : undefined,
        trackTotal: g.trackTotal,
        discTotal: g.discTotal,
        trackCount: g.tracks.length,
        isCompilation,
      });

      if (taggedTypeVotes.size > 0) {
        let bestType: MusicReleaseType = 'album';
        let bestCount = -1;
        for (const [rt, cnt] of taggedTypeVotes.entries()) {
          if (cnt > bestCount) {
            bestType = rt;
            bestCount = cnt;
          }
        }
        const isGenericAlbumTag = bestType === 'album' && !isCompilation;
        const isExplicitTitleOrFolderSingle =
          /[\[(]single[\])]|\s[-–]\s*single\b/i.test(g.album) ||
          /\/singles?\//i.test((samplePath || '').replace(/\\/g, '/')) ||
          g.tracks.some((t) => {
            const alb = (t.album || '').trim().toLowerCase();
            return alb === 'single' || alb === 'singles';
          });
        const isStandaloneOneTrackSingle =
          g.tracks.length === 1 &&
          maxDiscTotal <= 1 &&
          maxTrackNum <= 1 &&
          (!maxTrackTotal || maxTrackTotal <= 2);
        const isTwoTrackSingle =
          g.tracks.length <= 2 &&
          maxDiscTotal <= 1 &&
          maxTrackNum <= 2 &&
          (!maxTrackTotal || maxTrackTotal <= 2) &&
          isExplicitTitleOrFolderSingle;
        const isExplicitEpOverride =
          isGenericAlbumTag &&
          hinted?.releaseType === 'ep' &&
          g.tracks.length >= 3 &&
          g.tracks.length <= 6 &&
          (!maxTrackTotal || maxTrackTotal <= 6) &&
          (/[\[(]ep[\])]|\s[-–]\s*ep\b|\bep$/i.test(g.album) || /\/eps?\//i.test((samplePath || '').replace(/\\/g, '/')));

        if (
          bestType === 'single' &&
          (g.tracks.length >= 5 || maxDiscTotal >= 2 || maxTrackTotal >= 7) &&
          (taggedTypeVotes.has('album') || bestCount / Math.max(1, g.tracks.length) <= 0.6)
        ) {
          g.releaseType = 'album';
          g.releaseTypeSource = 'inferred';
          g.releaseReason = `${g.tracks.length}-track album (${bestCount} track(s) had single tag)`;
        } else if (
          isGenericAlbumTag &&
          (isStandaloneOneTrackSingle || isTwoTrackSingle) &&
          hinted?.releaseType !== 'soundtrack' &&
          hinted?.releaseType !== 'live' &&
          hinted?.releaseType !== 'remix' &&
          hinted?.releaseType !== 'ep'
        ) {
          // Downloaders/taggers commonly write generic RELEASETYPE=album on 1-track singles
          g.releaseType = 'single';
          g.releaseTypeSource = 'inferred';
          g.releaseReason = isExplicitTitleOrFolderSingle
            ? `Single title/folder marker (raw tag was '${g.releaseTypesRaw.join(', ') || 'album'}')`
            : `1-track single (track ${maxTrackNum || 1}${maxTrackTotal ? `/${maxTrackTotal}` : ''}; raw tag was '${g.releaseTypesRaw.join(', ') || 'album'}')`;
        } else if (isExplicitEpOverride) {
          g.releaseType = 'ep';
          g.releaseTypeSource = 'inferred';
          g.releaseReason = `${hinted.reason} (raw tag was '${g.releaseTypesRaw.join(', ') || 'album'}')`;
        } else {
          g.releaseType = bestType;
          g.releaseTypeSource = 'tag';
          g.releaseReason =
            g.releaseTypesRaw.length > 0
              ? `Embedded file tag: ${g.releaseTypesRaw.join(', ')}`
              : isCompilation
                ? 'Embedded compilation tag'
                : `Embedded release tag: ${getReleaseTypeLabel(bestType)}`;
        }
      } else {
        g.releaseType = hinted?.releaseType || 'album';
        g.releaseTypeSource = 'inferred';
        g.releaseReason = hinted?.reason || `${g.tracks.length} tracks`;
      }

      groups.push(g);
    }
  }

  return groups.sort((a, b) =>
    (a.albumSort || a.album).localeCompare(b.albumSort || b.album, undefined, {
      numeric: true,
      sensitivity: 'base',
    })
  );
}

export function findMatchingAlbumForTrack(albums: AlbumGroup[], track: MediaItem): AlbumGroup | null {
  const byTrackId = albums.find((a) => a.tracks.some((t) => t.id === track.id));
  if (byTrackId) return byTrackId;
  const rawAlbum = track.album?.trim() || getParentFolder(track.relativePath || track.filename) || 'Singles';
  const albumLower = (normalizeAlbumTitleForMatch(rawAlbum) || rawAlbum).toLowerCase();
  const artistLower = ((track.albumArtist || track.artist)?.trim() || 'Unknown Artist').toLowerCase();
  return (
    albums.find((a) => a.album.toLowerCase() === albumLower && a.artist.toLowerCase() === artistLower) ||
    albums.find((a) => a.album.toLowerCase() === albumLower) ||
    null
  );
}

const TV_EPISODE_PATTERN = /\b(s\d{1,2}e\d{1,3}|\d{1,2}x\d{2}|season\s*\d+|episode\s*\d+|ep\s*\d+)\b/i;
const YT_ID_PATTERN = /\[([A-Za-z0-9_-]{11})\]/;
const YT_DATE_FILENAME_PATTERN = /^(19\d{2}|20\d{2})(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])[\s._-]/;
const YEAR_FOLDER_PATTERN = /^(19\d{2}|20\d{2})$/;

export function isYouTubeDatePattern(item: MediaItem): boolean {
  const baseName = stripExtension(item.filename || '');
  const parts = (item.relativePath || item.filename || '').replace(/\\/g, '/').split('/').filter(Boolean);
  const parentFolder = parts.length >= 2 ? parts[parts.length - 2] : '';
  if (YT_DATE_FILENAME_PATTERN.test(baseName) || YT_DATE_FILENAME_PATTERN.test(item.title || '')) {
    return true;
  }
  if (YEAR_FOLDER_PATTERN.test(parentFolder) && !TV_EPISODE_PATTERN.test(baseName)) {
    // e.g. Channel/2016/Video Title.mp4 or 2009/20090228...
    return parts.length >= 3 || YT_DATE_FILENAME_PATTERN.test(baseName);
  }
  return false;
}

export function isTvEpisode(item: MediaItem): boolean {
  if (item.sourceLibrary === 'youtube' || item.sourceLibrary === 'gallery' || item.sourceLibrary === 'movies') {
    return false;
  }
  if (item.sourceLibrary === 'tv') return true;

  const pathLower = (item.relativePath || '').replace(/\\/g, '/').toLowerCase();
  if (
    pathLower.includes('youtube') ||
    pathLower.includes('yt-dlp') ||
    YT_ID_PATTERN.test(item.filename || '') ||
    YT_ID_PATTERN.test(item.relativePath || '') ||
    Boolean(item.creatorChannelId || item.creatorUrl || item.creatorHandle) ||
    isYouTubeDatePattern(item)
  ) {
    return false;
  }

  const normalized = (item.relativePath || item.filename).replace(/\\/g, '/');
  const parts = normalized.split('/').filter(Boolean);
  // If nested inside a series/season subfolder or filename matches S01E01 / Episode patterns
  if (parts.length >= 2) {
    const folderParts = parts.slice(0, -1);
    const folderStr = folderParts.join('/').toLowerCase();
    const hasYearFolder = folderParts.some((p) => YEAR_FOLDER_PATTERN.test(p.trim()));
    if (
      folderStr.includes('tv') ||
      folderStr.includes('show') ||
      folderStr.includes('series') ||
      folderStr.includes('season') ||
      folderStr.includes('anime') ||
      (parts.length >= 3 && !hasYearFolder)
    ) {
      return true;
    }
  }
  return TV_EPISODE_PATTERN.test(item.filename) || TV_EPISODE_PATTERN.test(item.title);
}

export function splitMoviesAndTv(cinemaItems: MediaItem[]): {
  movies: MediaItem[];
  tvShows: MediaItem[];
} {
  const movies: MediaItem[] = [];
  const tvShows: MediaItem[] = [];
  for (const item of cinemaItems) {
    if (isTvEpisode(item)) tvShows.push(item);
    else movies.push(item);
  }
  return { movies, tvShows };
}

export function splitBooksAndComics(bookItems: MediaItem[]): {
  comics: MediaItem[];
  ebooks: MediaItem[];
} {
  const comics: MediaItem[] = [];
  const ebooks: MediaItem[] = [];
  for (const item of bookItems) {
    const ext = item.extension.toLowerCase().replace('.', '');
    if (item.sourceLibrary === 'comics' || ext === 'cbz' || ext === 'cbr') comics.push(item);
    else ebooks.push(item);
  }
  return { comics, ebooks };
}

export function isYouTubeItem(item: MediaItem, youtubeFolderHint = 'YouTube'): boolean {
  if (item.sourceLibrary === 'youtube') return true;
  if (item.sourceLibrary === 'movies' || item.sourceLibrary === 'tv') return false;

  const pathLower = (item.relativePath || '').replace(/\\/g, '/').toLowerCase();
  const folderHintClean = youtubeFolderHint.trim().replace(/\\/g, '/').toLowerCase();
  const folderBasename = folderHintClean.split('/').filter(Boolean).pop() || 'youtube';

  if (
    pathLower.includes(`/${folderBasename}/`) ||
    pathLower.startsWith(`${folderBasename}/`) ||
    pathLower.includes('youtube') ||
    pathLower.includes('yt-dlp') ||
    pathLower.includes('/@') ||
    Boolean(item.creatorChannelId || item.creatorUrl || item.creatorHandle) ||
    isYouTubeDatePattern(item)
  ) {
    return true;
  }
  return YT_ID_PATTERN.test(item.filename) || YT_ID_PATTERN.test(item.relativePath);
}

export function extractYouTubeFolderChannelName(
  item: MediaItem,
  youtubeFolderHint = 'YouTube'
): string {
  const normalized = (item.relativePath || item.filename).replace(/\\/g, '/');
  const parts = normalized.split('/').filter(Boolean);
  if (parts.length <= 1) {
    return item.artist?.trim() || 'YouTube Uploads';
  }

  const folderHintClean = youtubeFolderHint.trim().replace(/\\/g, '/').toLowerCase();
  const folderBasename = folderHintClean.split('/').filter(Boolean).pop() || 'youtube';

  const ytRootIdx = parts.findIndex(
    (p) => p.toLowerCase() === folderBasename || p.toLowerCase() === 'youtube'
  );
  if (ytRootIdx >= 0 && parts.length > ytRootIdx + 2) {
    return parts[ytRootIdx + 1];
  }
  if (parts.length >= 2) {
    return parts[parts.length - 2];
  }
  return item.artist?.trim() || 'YouTube Uploads';
}

export interface YouTubeFolderGroup {
  channelName: string;
  videos: MediaItem[];
}

export function groupYouTubeFolderByChannel(
  items: MediaItem[],
  youtubeFolderHint = 'YouTube'
): YouTubeFolderGroup[] {
  const map = new Map<string, MediaItem[]>();
  for (const item of items) {
    const channelName = extractYouTubeFolderChannelName(item, youtubeFolderHint);
    const list = map.get(channelName) || [];
    list.push(item);
    map.set(channelName, list);
  }
  return Array.from(map.entries())
    .map(([channelName, videos]) => ({
      channelName,
      videos: videos.sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt)),
    }))
    .sort((a, b) => a.channelName.localeCompare(b.channelName));
}

export function extractYouTubeVideoId(text: string): string | null {
  const bracketMatch = text.match(/\[([A-Za-z0-9_-]{11})\]/);
  if (bracketMatch?.[1]) return bracketMatch[1];
  try {
    const u = new URL(text);
    if (u.hostname.includes('youtu.be')) {
      return u.pathname.replace(/^\//, '').slice(0, 11) || null;
    }
    if (u.hostname.includes('youtube.com')) {
      const v = u.searchParams.get('v');
      if (v) return v;
      const parts = u.pathname.split('/').filter(Boolean);
      const liveIdx = parts.findIndex((p) => p === 'live' || p === 'shorts' || p === 'embed');
      if (liveIdx >= 0 && parts[liveIdx + 1]) return parts[liveIdx + 1];
    }
  } catch {
    // Not a URL
  }
  return null;
}

export function splitCinemaCategories(
  cinemaItems: MediaItem[],
  youtubeFolderHint = 'YouTube'
): {
  movies: MediaItem[];
  tvShows: MediaItem[];
  youtubeVideos: MediaItem[];
} {
  const movies: MediaItem[] = [];
  const tvShows: MediaItem[] = [];
  const youtubeVideos: MediaItem[] = [];
  for (const item of cinemaItems) {
    // Route vertical Shorts/TikToks/Reels exclusively to Shorts & Gallery even if yt-dlp saved them into YouTube
    if (isShortOrVerticalItem(item)) continue;
    if (item.sourceLibrary === 'youtube') {
      youtubeVideos.push(item);
    } else if (item.sourceLibrary === 'tv') {
      tvShows.push(item);
    } else if (item.sourceLibrary === 'movies') {
      movies.push(item);
    } else if (isYouTubeItem(item, youtubeFolderHint)) {
      youtubeVideos.push(item);
    } else if (isTvEpisode(item)) {
      tvShows.push(item);
    } else {
      movies.push(item);
    }
  }
  return { movies, tvShows, youtubeVideos };
}

export function isShortOrVerticalItem(item: MediaItem): boolean {
  if (item.isShort) return true;
  if (item.sourceLibrary === 'gallery') return true;
  if (typeof item.aspectRatio === 'number' && item.aspectRatio > 0 && item.aspectRatio < 0.88) {
    return true;
  }
  const haystack = `${item.title || ''} ${item.filename || ''} ${item.relativePath || ''}`.toLowerCase();
  return (
    haystack.includes('#shorts') ||
    haystack.includes('#short') ||
    haystack.includes('/shorts/') ||
    haystack.includes('\\shorts\\') ||
    haystack.includes('/tiktok/') ||
    haystack.includes('\\tiktok\\') ||
    haystack.includes('tiktok') ||
    haystack.includes('reels')
  );
}

export function isShortOrSocialVideoUrl(rawUrl: string): boolean {
  const lower = rawUrl.trim().toLowerCase();
  if (!lower) return false;
  return (
    lower.includes('youtube.com/shorts/') ||
    lower.includes('youtu.be/shorts/') ||
    lower.includes('tiktok.com/') ||
    lower.includes('vm.tiktok.com/') ||
    lower.includes('vt.tiktok.com/') ||
    lower.includes('instagram.com/reel') ||
    lower.includes('instagram.com/reels') ||
    lower.includes('facebook.com/reel') ||
    lower.includes('snapchat.com/spotlight')
  );
}

const SCENE_TAG_REGEX =
  /\b(2160p|1080p|720p|480p|360p|4k|8k|uhd|fhd|hd|bluray|blu-ray|bdrip|brrip|web-dl|webdl|webrip|web|hdrip|dvdrip|remux|proper|repack|internal|extended|unrated|directors\.?cut|theatrical|x264|x265|h\.?264|h\.?265|hevc|av1|xvid|divx|10bit|8bit|hdr10\+|hdr10|hdr|dovi|dv|atmos|truehd|dts-hd|dts|ddp5\.?1|dd5\.?1|ddp|eac3|ac3|aac|flac|opus|mp3|amzn|nf|netflix|dsnp|hulu|atvp|max|hmax|pcok|pmtp|yts|yify|rarbg|sparks|geckos|fgt|ntb|flux|cakes|evo|tigole|qxr|psa|pahe)\b/gi;

export function cleanSceneTitle(raw: string): string {
  const input = String(raw || '').trim();
  if (!input) return '';
  let text = stripExtension(input)
    .replace(/\[[A-Za-z0-9_-]{11}\]/g, ' ') // YT IDs
    .replace(/\[(?:1080p|720p|480p|2160p|4k|x264|x265|hevc|av1|web|bluray|aac|opus|h264|h265)[^\]]*\]/gi, ' ')
    .replace(/\((?:1080p|720p|480p|2160p|4k|x264|x265|hevc|web|bluray)[^)]*\)/gi, ' ')
    .replace(/[._]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  // Trim everything from the first obvious technical tag onward if there's meaningful text before it
  const firstTagMatch = text.match(SCENE_TAG_REGEX);
  if (firstTagMatch && firstTagMatch.index !== undefined && firstTagMatch.index >= 3) {
    text = text.slice(0, firstTagMatch.index).trim();
  }
  text = text
    .replace(SCENE_TAG_REGEX, ' ')
    .replace(/-\s*[A-Za-z0-9]{2,12}$/g, '') // trailing release group
    .replace(/[\s\-–|]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  return text || stripExtension(input).replace(/[._]+/g, ' ').trim();
}

export interface ParsedTvEpisodeInfo {
  seriesName: string;
  seasonNumber?: number;
  episodeNumber?: number;
  episodeCode?: string;
  episodeTitle: string;
}

export function parseTvEpisodeInfo(
  itemOrPath:
    | {
        filename?: string;
        relativePath?: string;
        title?: string;
        seriesName?: string;
        seasonNumber?: number;
        episodeNumber?: number;
        episodeTitle?: string;
      }
    | string,
  fallbackTitle?: string
): ParsedTvEpisodeInfo {
  const isString = typeof itemOrPath === 'string';
  const relPath = (isString ? itemOrPath : itemOrPath.relativePath || itemOrPath.filename || '').replace(/\\/g, '/');
  const rawTitle = isString
    ? fallbackTitle || relPath.split('/').pop() || ''
    : itemOrPath.title || itemOrPath.filename || '';
  const filename = isString
    ? relPath.split('/').pop() || ''
    : itemOrPath.filename || relPath.split('/').pop() || '';

  const parts = relPath.split('/').filter(Boolean);
  let inferredSeries = !isString && itemOrPath.seriesName ? itemOrPath.seriesName : '';

  if (!inferredSeries && parts.length >= 3) {
    const parent = parts[parts.length - 2];
    if (/^(season|s\d+|specials|extras)/i.test(parent) || YEAR_FOLDER_PATTERN.test(parent.trim())) {
      inferredSeries = parts[parts.length - 3];
    } else {
      inferredSeries = parent;
    }
  } else if (
    !inferredSeries &&
    parts.length === 2 &&
    !/^(season|s\d+|specials)/i.test(parts[0]) &&
    !YEAR_FOLDER_PATTERN.test(parts[0].trim())
  ) {
    inferredSeries = parts[0];
  }

  const hay = `${stripExtension(filename)} ${rawTitle}`;
  const sxeMatch =
    hay.match(/\bS(\d{1,2})[\s._-]*E(\d{1,3})\b/i) ||
    hay.match(/\b(\d{1,2})x(\d{2,3})\b/i);

  let seasonNumber = !isString ? itemOrPath.seasonNumber : undefined;
  let episodeNumber = !isString ? itemOrPath.episodeNumber : undefined;

  if (sxeMatch) {
    if (seasonNumber === undefined) seasonNumber = parseInt(sxeMatch[1], 10);
    if (episodeNumber === undefined) episodeNumber = parseInt(sxeMatch[2], 10);
  } else {
    // Try folder "Season 02" + filename "Episode 04" or "04 - Title"
    const folderSeasonMatch = relPath.match(/\/(?:season|s)\s*0*(\d{1,2})\//i);
    if (seasonNumber === undefined && folderSeasonMatch?.[1]) {
      seasonNumber = parseInt(folderSeasonMatch[1], 10);
    }
    const epOnlyMatch =
      stripExtension(filename).match(/\b(?:episode|ep|e)\s*0*(\d{1,3})\b/i) ||
      stripExtension(filename).match(/^0*(\d{1,3})[\s._-]+/);
    if (episodeNumber === undefined && epOnlyMatch?.[1]) {
      episodeNumber = parseInt(epOnlyMatch[1], 10);
    }
  }

  if (!inferredSeries) {
    const baseClean = cleanSceneTitle(filename || rawTitle);
    const beforeEp = baseClean.split(/\b(?:s\d{1,2}e\d{1,3}|\d{1,2}x\d{2,3})\b/i)[0]?.trim();
    inferredSeries = beforeEp || baseClean;
  }

  inferredSeries = cleanSceneTitle(inferredSeries)
    .replace(/\(\s*(?:19|20)\d{2}\s*\)/g, '')
    .replace(/\s+/g, ' ')
    .trim() || 'TV Series';

  let episodeTitle = !isString && itemOrPath.episodeTitle ? itemOrPath.episodeTitle.trim() : '';
  if (!episodeTitle) {
    const cleanedBase = cleanSceneTitle(rawTitle || filename);
    if (sxeMatch) {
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
      const seriesLower = inferredSeries.toLowerCase();
      if (episodeTitle.toLowerCase().startsWith(seriesLower)) {
        episodeTitle = episodeTitle.slice(seriesLower.length).replace(/^[\s\-–:]+/, '').trim();
      }
    }
  }

  const episodeCode =
    typeof seasonNumber === 'number' && typeof episodeNumber === 'number'
      ? `S${String(seasonNumber).padStart(2, '0')}E${String(episodeNumber).padStart(2, '0')}`
      : typeof episodeNumber === 'number'
        ? `E${String(episodeNumber).padStart(2, '0')}`
        : undefined;

  if (!episodeTitle && episodeCode) {
    episodeTitle = `Episode ${episodeNumber ?? ''}`.trim();
  }

  return {
    seriesName: inferredSeries,
    seasonNumber,
    episodeNumber,
    episodeCode,
    episodeTitle: episodeTitle || inferredSeries,
  };
}

export function getTvSeriesName(item: MediaItem): string {
  return parseTvEpisodeInfo(item).seriesName;
}

export function getCleanMediaTitle(item: MediaItem): string {
  if (item.kind === 'music' || item.kind === 'audiobook' || item.kind === 'book') {
    const raw = (item.title || '').trim();
    if (raw && raw !== stripExtension(item.filename)) return raw;
    return cleanSceneTitle(raw || item.filename) || raw || item.filename;
  }
  if (item.sourceLibrary === 'tv' || (item.kind === 'cinema' && item.sourceLibrary !== 'movies' && item.sourceLibrary !== 'youtube' && item.sourceLibrary !== 'gallery' && isTvEpisode(item))) {
    const info = parseTvEpisodeInfo(item);
    if (info.episodeCode && info.episodeTitle && info.episodeTitle.toLowerCase() !== info.seriesName.toLowerCase()) {
      return `${info.episodeCode} · ${info.episodeTitle}`;
    }
    if (info.episodeCode) return `${info.seriesName} · ${info.episodeCode}`;
    return info.episodeTitle || info.seriesName;
  }
  // Movies / YouTube / Gallery Shorts
  const base = (item.title || '').trim() || item.filename;
  // Keep explicit YouTube / clean titles intact unless they still look like raw release filenames
  const looksLikeRawFile =
    /\.(mp4|mkv|avi|mov|webm|m4v)$/i.test(base) ||
    /\b(1080p|720p|2160p|x264|x265|hevc|web-dl|webrip|bluray|remux|ddp5|aac)\b/i.test(base) ||
    /\[[A-Za-z0-9_-]{11}\]/.test(base) ||
    (base.includes('.') && !base.includes(' ') && base.split('.').length >= 3);
  if (looksLikeRawFile) {
    return cleanSceneTitle(base) || base;
  }
  return base.replace(/\[[A-Za-z0-9_-]{11}\]/g, '').trim() || base;
}

export interface TvSeasonGroup {
  seasonNumber: number;
  label: string;
  episodes: MediaItem[];
}

export interface TvSeriesGroup {
  key: string;
  seriesName: string;
  artworkUrl?: string;
  backdropUrl?: string;
  logoUrl?: string;
  year?: string | number;
  rating?: string;
  genres?: string[];
  description?: string;
  seasons: TvSeasonGroup[];
  episodes: MediaItem[];
}

export function groupTvShowsBySeries(items: MediaItem[]): TvSeriesGroup[] {
  const map = new Map<string, TvSeriesGroup>();
  for (const item of items) {
    const info = parseTvEpisodeInfo(item);
    const key = info.seriesName.toLowerCase();
    let group = map.get(key);
    if (!group) {
      group = {
        key,
        seriesName: info.seriesName,
        artworkUrl: item.artworkUrl,
        backdropUrl: item.backdropUrl || item.thumbUrl,
        logoUrl: item.logoUrl,
        year: item.year,
        rating: item.rating,
        genres: item.genres,
        description: item.description,
        seasons: [],
        episodes: [],
      };
      map.set(key, group);
    } else {
      if (!group.artworkUrl && item.artworkUrl) group.artworkUrl = item.artworkUrl;
      if (!group.backdropUrl && (item.backdropUrl || item.thumbUrl)) {
        group.backdropUrl = item.backdropUrl || item.thumbUrl;
      }
      if (!group.logoUrl && item.logoUrl) group.logoUrl = item.logoUrl;
      if (!group.year && item.year) group.year = item.year;
      if (!group.rating && item.rating) group.rating = item.rating;
      if (!group.genres?.length && item.genres?.length) group.genres = item.genres;
      if (!group.description && item.description) group.description = item.description;
    }
    group.episodes.push(item);
  }

  for (const group of map.values()) {
    const seasonMap = new Map<number, MediaItem[]>();
    for (const ep of group.episodes) {
      const sNum = parseTvEpisodeInfo(ep).seasonNumber ?? 1;
      const list = seasonMap.get(sNum) || [];
      list.push(ep);
      seasonMap.set(sNum, list);
    }

    const compareEps = (a: MediaItem, b: MediaItem) => {
      const pa = parseTvEpisodeInfo(a);
      const pb = parseTvEpisodeInfo(b);
      const sa = pa.seasonNumber ?? 1;
      const sb = pb.seasonNumber ?? 1;
      if (sa !== sb) return sa - sb;
      const ea = pa.episodeNumber ?? 9999;
      const eb = pb.episodeNumber ?? 9999;
      if (ea !== eb) return ea - eb;
      return a.filename.localeCompare(b.filename, undefined, { numeric: true });
    };

    group.episodes.sort(compareEps);
    group.seasons = Array.from(seasonMap.entries())
      .sort(([a], [b]) => a - b)
      .map(([seasonNumber, episodes]) => ({
        seasonNumber,
        label: seasonNumber === 0 ? 'Specials' : `Season ${seasonNumber}`,
        episodes: episodes.sort(compareEps),
      }));
  }

  return Array.from(map.values()).sort((a, b) =>
    a.seriesName.localeCompare(b.seriesName, undefined, { numeric: true, sensitivity: 'base' })
  );
}

export interface ShortsCreatorInfo {
  name: string;
  handle: string;
  platform: 'youtube' | 'tiktok' | 'instagram' | 'reddit' | 'vimeo' | 'rss' | 'gallery';
  channelId?: string;
  channelUrl?: string;
  youtubeQuery?: string;
}

export function extractShortsCreatorInfo(item: MediaItem): ShortsCreatorInfo {
  const urlLower = (item.creatorUrl || '').toLowerCase();
  const pathLower = (item.relativePath || item.filename || '').replace(/\\/g, '/').toLowerCase();
  const parts = (item.relativePath || '').replace(/\\/g, '/').split('/').filter(Boolean);

  // Determine platform
  let platform: ShortsCreatorInfo['platform'] = 'gallery';
  if (
    item.creatorPlatform === 'youtube' ||
    urlLower.includes('youtube.com') ||
    urlLower.includes('youtu.be') ||
    item.sourceLibrary === 'youtube' ||
    YT_ID_PATTERN.test(item.filename) ||
    pathLower.includes('/youtube/')
  ) {
    platform = 'youtube';
  } else if (
    item.creatorPlatform === 'tiktok' ||
    urlLower.includes('tiktok.com') ||
    pathLower.includes('tiktok')
  ) {
    platform = 'tiktok';
  } else if (
    item.creatorPlatform === 'instagram' ||
    urlLower.includes('instagram.com') ||
    pathLower.includes('reels')
  ) {
    platform = 'instagram';
  } else if (
    item.creatorPlatform === 'reddit' ||
    urlLower.includes('reddit.com') ||
    pathLower.includes('reddit')
  ) {
    platform = 'reddit';
  } else if (
    item.creatorPlatform === 'vimeo' ||
    urlLower.includes('vimeo.com') ||
    pathLower.includes('vimeo')
  ) {
    platform = 'vimeo';
  } else if (item.creatorPlatform === 'rss') {
    platform = 'rss';
  }

  // Determine creator display name from explicit fields or folder hierarchy
  let folderCreator = '';
  if (parts.length >= 2) {
    const parent = parts[parts.length - 2];
    const skipNames = new Set(['shorts', 'gallery', 'youtube', 'tiktok', 'reels', 'videos', 'camera', 'downloads', 'clips']);
    if (!skipNames.has(parent.toLowerCase())) {
      folderCreator = parent;
    } else if (parts.length >= 3 && !skipNames.has(parts[parts.length - 3].toLowerCase())) {
      folderCreator = parts[parts.length - 3];
    }
  }

  const rawName = (item.artist || folderCreator || (platform === 'youtube' ? 'YouTube Creator' : 'Local Creator')).trim();
  const rawHandle = (item.creatorHandle || '').trim();
  const handle = rawHandle
    ? rawHandle.startsWith('@')
      ? rawHandle
      : `@${rawHandle}`
    : `@${rawName.replace(/^@/, '').replace(/\s+/g, '')}`;

  const youtubeQuery =
    platform === 'youtube'
      ? item.creatorChannelId || item.creatorUrl || (rawHandle ? handle : rawName)
      : undefined;

  return {
    name: rawName.replace(/^@/, ''),
    handle,
    platform,
    channelId: item.creatorChannelId,
    channelUrl: item.creatorUrl,
    youtubeQuery,
  };
}

export interface MovieBoxsetGroup {
  key: string;
  name: string;
  artworkUrl?: string;
  backdropUrl?: string;
  items: MediaItem[];
}

function deriveFranchiseBaseTitle(rawTitle: string): string {
  const clean = rawTitle
    .replace(/\(\s*(?:19|20)\d{2}\s*\)/g, '')
    .replace(/:\s*(?:Part|Vol\.?|Volume|Chapter)\s*(?:\d+|[IVXLCM]+)\b.*$/i, '')
    .replace(/:\s+.*$/, '')
    .replace(/\s+(?:Part|Vol\.?|Volume|Chapter)\s*(?:\d+|[IVXLCM]+)\b.*$/i, '')
    .replace(/\s+(?:[2-9]|1[0-9]|II|III|IV|V|VI|VII|VIII|IX|X)$/i, '')
    .replace(/[\s\-–]+$/g, '')
    .trim();
  return clean;
}

export function groupMoviesByBoxset(items: MediaItem[]): MovieBoxsetGroup[] {
  const explicitMap = new Map<string, MovieBoxsetGroup>();
  const ungrouped: MediaItem[] = [];

  for (const item of items) {
    if (item.kind !== 'cinema' || isTvEpisode(item) || isYouTubeItem(item)) continue;
    const col = item.collectionName?.trim();
    if (col) {
      const key = `tmdb::${col.toLowerCase()}`;
      const existing = explicitMap.get(key);
      if (existing) {
        existing.items.push(item);
        if (!existing.artworkUrl && item.artworkUrl) existing.artworkUrl = item.artworkUrl;
        if (!existing.backdropUrl && (item.backdropUrl || item.thumbUrl)) {
          existing.backdropUrl = item.backdropUrl || item.thumbUrl;
        }
      } else {
        explicitMap.set(key, {
          key,
          name: col,
          artworkUrl: item.artworkUrl,
          backdropUrl: item.backdropUrl || item.thumbUrl,
          items: [item],
        });
      }
    } else {
      ungrouped.push(item);
    }
  }

  // Fallback franchise grouping by sequel/colon title prefix when >= 2 films match
  const seqBuckets = new Map<string, { label: string; items: MediaItem[] }>();
  for (const item of ungrouped) {
    const clean = getCleanMediaTitle(item);
    const base = deriveFranchiseBaseTitle(clean);
    if (base.length < 4) continue;
    const key = base.toLowerCase();
    const bucket = seqBuckets.get(key) || { label: base, items: [] };
    bucket.items.push(item);
    seqBuckets.set(key, bucket);
  }

  const results: MovieBoxsetGroup[] = [];
  for (const group of explicitMap.values()) {
    if (group.items.length >= 2) {
      group.items.sort((a, b) => {
        const ya = Number(a.year) || 9999;
        const yb = Number(b.year) || 9999;
        if (ya !== yb) return ya - yb;
        return getCleanMediaTitle(a).localeCompare(getCleanMediaTitle(b), undefined, { numeric: true });
      });
      results.push(group);
    }
  }

  for (const [key, bucket] of seqBuckets.entries()) {
    if (bucket.items.length < 2) continue;
    const sorted = [...bucket.items].sort((a, b) => {
      const ya = Number(a.year) || 9999;
      const yb = Number(b.year) || 9999;
      if (ya !== yb) return ya - yb;
      return getCleanMediaTitle(a).localeCompare(getCleanMediaTitle(b), undefined, { numeric: true });
    });
    results.push({
      key: `seq::${key}`,
      name: `${bucket.label} Collection`,
      artworkUrl: sorted[0]?.artworkUrl,
      backdropUrl: sorted[0]?.backdropUrl || sorted[0]?.thumbUrl,
      items: sorted,
    });
  }

  return results.sort((a, b) => b.items.length - a.items.length || a.name.localeCompare(b.name));
}




