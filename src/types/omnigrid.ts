export type PillarId =
  | 'home'
  | 'movies'
  | 'tv'
  | 'livetv'
  | 'youtube'
  | 'music'
  | 'comics'
  | 'books'
  | 'radio'
  | 'grab'
  | 'settings';

export type MediaKind = 'cinema' | 'music' | 'audiobook' | 'book';

export interface BridgeSettings {
  serverUrl: string;
  token: string;
  useRelay: boolean;
  autoConnect: boolean;
  radioPollIntervalSec: number;
  youtubeFolderName: string;
  liveTvM3uUrl: string;
  liveTvEpgUrl: string;
}

export interface BridgeVerifyResponse {
  ok: boolean;
  service: string;
  engine: string;
  version: string;
  base_version: string;
  token_name: string;
  scope: 'read' | 'download' | 'admin' | string;
  can_download: boolean;
  capabilities: string[];
  libraries: {
    youtube?: string;
    music?: string;
    gallery?: string;
    books?: string;
    [key: string]: string | undefined;
  };
}

export interface MediaItem {
  id: string;
  kind: MediaKind;
  sourceLibrary?: string;
  filename: string;
  extension: string;
  relativePath: string;
  sizeBytes: number;
  modifiedAt: string;
  title: string;
  artist?: string;
  album?: string;
  year?: string | number;
  description?: string;
  streamUrl: string;
  downloadUrl?: string;
  artworkUrl?: string;
  subtitleUrl?: string;
  lyricsUrl?: string;
  chaptersUrl?: string;
  pagesUrl?: string;
  // Local file support
  isLocal?: boolean;
  localFile?: File;
  localLyricsText?: string;
}

export interface ServerDirectoryConfig {
  moviesDir: string;
  tvDir: string;
  youtubeDir: string;
  musicDir: string;
  comicsDir: string;
  booksDir: string;
  audiobooksDir: string;
  liveTvM3uUrl: string;
  liveTvEpgUrl: string;
}

export interface ServerConfigResponse {
  config: ServerDirectoryConfig;
  platform: string;
  homedir: string;
  cwd: string;
  configPath: string;
}

export interface ServerCatalogResponse {
  generatedAt: string;
  movies: MediaItem[];
  tvShows: MediaItem[];
  youtube: MediaItem[];
  music: MediaItem[];
  comics: MediaItem[];
  books: MediaItem[];
  audiobooks: MediaItem[];
  counts: {
    movies: number;
    tvShows: number;
    youtube: number;
    music: number;
    comics: number;
    books: number;
    audiobooks: number;
  };
  errors: Record<string, string>;
}

export interface ServerBrowseResponse {
  currentDir: string;
  parentDir: string | null;
  directories: Array<{ name: string; path: string }>;
  roots: Array<{ label: string; path: string }>;
  error?: string;
}

export interface RadioStation {
  id: string;
  name: string;
  url: string;
  favicon?: string;
  country?: string;
  tags?: string;
  bitrate?: number;
  codec?: string;
  isCustom?: boolean;
}

export interface CatalogResponse {
  generatedAt: string;
  version: string;
  expiresAt: string;
  counts: {
    cinema: number;
    music: number;
    audiobooks: number;
    books: number;
    radio: number;
  };
  cinema: MediaItem[];
  music: MediaItem[];
  audiobooks: MediaItem[];
  books: MediaItem[];
  radio: RadioStation[];
}

export interface RadioNowPlaying {
  streamUrl: string;
  resolvedStreamUrl: string;
  stationName: string;
  streamTitle: string;
  artist: string;
  trackTitle: string;
  artworkUrl: string;
  stationFavicon: string;
  genre: string;
  bitrate: number | null;
  contentType: string;
  icySupported: boolean;
  updatedAt: string;
}

export interface GrabRequest {
  url?: string;
  urls?: string[];
  mode: 'video' | 'audio';
  options?: {
    embed_subtitles?: boolean;
    sponsorblock?: boolean;
    playlist_mode?: 'single' | 'playlist';
  };
}

export interface EpubBlock {
  tag: 'h1' | 'h2' | 'h3' | 'p' | 'blockquote' | 'li';
  text: string;
}

export interface EpubChapter {
  index: number;
  id: string;
  title: string;
  href: string;
  blocks: EpubBlock[];
}

export interface EpubChaptersResponse {
  chapters: EpubChapter[];
}

export interface CbzPageEntry {
  index: number;
  name: string;
  filename: string;
  objectUrl?: string;
}

export interface CbzPagesResponse {
  pages: CbzPageEntry[];
}

export interface LrcLine {
  timeSec: number;
  text: string;
}

export interface PlaybackProgress {
  itemId: string;
  kind: MediaKind;
  title: string;
  subtitle?: string;
  artworkUrl?: string;
  positionSec: number;
  durationSec: number;
  updatedAt: number;
}

export interface ReadingProgress {
  itemId: string;
  chapterIndex?: number;
  pageIndex?: number;
  scrollRatio?: number;
  updatedAt: number;
}

export interface ActiveAudioSession {
  mode: 'music' | 'radio' | 'audiobook';
  item?: MediaItem;
  station?: RadioStation;
  queue?: MediaItem[];
  queueIndex?: number;
}

export interface YouTubeVideo {
  videoId: string;
  title: string;
  publishedAt: string;
  thumbnailUrl: string;
  url: string;
  viewsText?: string;
  description?: string;
  isLive?: boolean;
}

export interface YouTubeChannel {
  channelId: string;
  handle: string;
  title: string;
  url: string;
  avatarUrl: string;
  bannerUrl: string;
  subscriberText: string;
  videoCountText?: string;
  description: string;
  isLive: boolean;
  liveStream?: {
    videoId: string;
    title: string;
    thumbnailUrl: string;
    watchingText?: string;
  } | null;
  videos: YouTubeVideo[];
  updatedAt: string;
}

export interface LiveTvChannel {
  id: string;
  number?: string;
  name: string;
  logo?: string;
  group?: string;
  tvgId?: string;
  url: string;
  isCustom?: boolean;
}

export interface LiveTvProgram {
  channelId: string;
  title: string;
  description?: string;
  category?: string;
  startMs: number;
  stopMs: number;
}


