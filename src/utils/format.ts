import { LrcLine, MediaItem } from '../types/omnigrid';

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

export interface AlbumGroup {
  album: string;
  albumSort?: string;
  artist: string;
  artworkUrl?: string;
  year?: string | number;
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

export function groupMusicByAlbum(items: MediaItem[]): AlbumGroup[] {
  const map = new Map<string, AlbumGroup>();
  for (const item of items) {
    const albumName =
      item.album?.trim() || getParentFolder(item.relativePath || item.filename) || 'Singles';
    const artistName = (item.albumArtist || item.artist)?.trim() || 'Unknown Artist';
    const key = `${albumName.toLowerCase()}::${artistName.toLowerCase()}`;
    const existing = map.get(key);
    if (existing) {
      existing.tracks.push(item);
      if (!existing.artworkUrl && item.artworkUrl) {
        existing.artworkUrl = item.artworkUrl;
      }
      if (!existing.year && item.year !== undefined) {
        existing.year = item.year;
      }
      if (!existing.albumSort && item.albumSort) {
        existing.albumSort = item.albumSort;
      }
    } else {
      map.set(key, {
        album: albumName,
        albumSort: item.albumSort,
        artist: artistName,
        artworkUrl: item.artworkUrl,
        year: item.year,
        tracks: [item],
      });
    }
  }
  const groups = Array.from(map.values());
  for (const group of groups) {
    group.tracks.sort(compareMusicTracksByMetadata);
  }
  return groups.sort((a, b) =>
    (a.albumSort || a.album).localeCompare(b.albumSort || b.album, undefined, {
      numeric: true,
      sensitivity: 'base',
    })
  );
}

const TV_EPISODE_PATTERN = /\b(s\d{1,2}e\d{1,3}|\d{1,2}x\d{2}|season\s*\d+|episode\s*\d+|ep\s*\d+)\b/i;

export function isTvEpisode(item: MediaItem): boolean {
  const normalized = (item.relativePath || item.filename).replace(/\\/g, '/');
  const parts = normalized.split('/').filter(Boolean);
  // If nested inside a series/season subfolder or filename matches S01E01 / Episode patterns
  if (parts.length >= 2) {
    const folderStr = parts.slice(0, -1).join('/').toLowerCase();
    if (
      folderStr.includes('tv') ||
      folderStr.includes('show') ||
      folderStr.includes('series') ||
      folderStr.includes('season') ||
      folderStr.includes('anime') ||
      parts.length >= 3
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

const YT_ID_PATTERN = /\[([A-Za-z0-9_-]{11})\]/;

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
    pathLower.includes('yt-dlp')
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


