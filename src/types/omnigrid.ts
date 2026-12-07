export type PillarId =
  | 'home'
  | 'movies'
  | 'tv'
  | 'livetv'
  | 'youtube'
  | 'shorts'
  | 'music'
  | 'comics'
  | 'books'
  | 'radio'
  | 'grab'
  | 'admin'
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
  genres?: string[];
  rating?: string;
  streamUrl: string;
  originalStreamPath?: string;
  downloadUrl?: string;
  artworkUrl?: string;
  backdropUrl?: string;
  logoUrl?: string;
  tagline?: string;
  runtimeMin?: number;
  cast?: string[];
  subtitleUrl?: string;
  lyricsUrl?: string;
  chaptersUrl?: string;
  pagesUrl?: string;
  // Vertical / Gallery extensions
  isShort?: boolean;
  mediaType?: 'video' | 'image';
  aspectRatio?: number;
  // Local file support
  isLocal?: boolean;
  localFile?: File;
  localLyricsText?: string;
}

export type HwAccelMode = 'none' | 'vaapi' | 'amf' | 'nvenc' | 'qsv' | 'videotoolbox';
export type TranscodeQuality = 'direct' | 'remux' | 'original' | '1080p' | '720p' | '480p';

export interface TranscodingConfig {
  enabled: boolean;
  autoTranscodeUnsupported: boolean;
  ffmpegPath: string;
  ffprobePath: string;
  hwAccel: HwAccelMode;
  defaultQuality: TranscodeQuality;
  preset: 'ultrafast' | 'superfast' | 'veryfast' | 'fast' | 'medium';
  audioBitrate: '128k' | '192k' | '256k' | '320k';
}

export interface PluginConfig {
  id: string;
  name: string;
  version: string;
  author: string;
  category: 'metadata' | 'subtitles' | 'transcoder' | 'live' | string;
  description: string;
  enabled: boolean;
  builtIn?: boolean;
  supports: string[];
  apiKey?: string;
  hasApiKey?: boolean;
  endpointUrl?: string;
}

export interface ActiveStreamSession {
  id: string;
  title: string;
  mode: 'Direct Play' | 'Transcode' | 'Bridge Proxy' | string;
  quality: string;
  clientIp: string;
  startedAt: number;
}

export interface AdminOverviewResponse {
  system: {
    hostname: string;
    platform: string;
    arch: string;
    cpus: number;
    totalMemMb: number;
    freeMemMb: number;
    uptimeSec: number;
    nodeVersion: string;
    port: number;
    configPath: string;
  };
  ffmpeg: {
    available: boolean;
    ffmpegPath: string | null;
    ffmpegVersion: string | null;
    ffprobeAvailable: boolean;
    ffprobePath: string | null;
  };
  transcoding: TranscodingConfig;
  plugins: PluginConfig[];
  activeSessions: ActiveStreamSession[];
  metadataCacheCount: number;
  indexedFilesCount: number;
  bridge: {
    url: string;
    configured: boolean;
  };
}

export interface MediaChapterMarker {
  title: string;
  startSec: number;
  endSec: number;
}

export interface MediaProbeResponse {
  available: boolean;
  durationSec: number;
  bitrateKbps?: number;
  container?: string;
  videoCodec?: string | null;
  audioCodec?: string | null;
  pixelFormat?: string | null;
  audioChannels?: number | null;
  width?: number | null;
  height?: number | null;
  videoCompatible?: boolean;
  audioCompatible?: boolean;
  containerCompatible?: boolean;
  canDirectStreamRemux?: boolean;
  remuxOnly?: boolean;
  needsTranscode: boolean;
  chapters?: MediaChapterMarker[];
  introChapter?: MediaChapterMarker | null;
  creditsChapter?: MediaChapterMarker | null;
}

export interface TranscodeTestResponse {
  platform: string;
  ffmpegAvailable: boolean;
  ffmpegPath: string | null;
  ffmpegVersion: string | null;
  ffprobeAvailable: boolean;
  ffprobePath: string | null;
  driNodes: Array<{ path: string; writable: boolean }>;
  recommendedHwAccel: HwAccelMode;
  testedHwAccel: HwAccelMode;
  encoderOk: boolean;
  encoderMessage: string;
}

export interface MetadataRecord {
  cacheKey: string;
  title: string;
  artist?: string;
  album?: string;
  overview?: string;
  tagline?: string;
  runtimeMin?: number;
  cast?: string[];
  year?: string;
  genres?: string[];
  rating?: string;
  posterUrl?: string;
  backdropUrl?: string;
  logoUrl?: string;
  provider?: string;
  updatedAt: number;
}

export interface ServerDirectoryConfig {
  moviesDir: string;
  tvDir: string;
  youtubeDir: string;
  galleryDir?: string;
  musicDir: string;
  comicsDir: string;
  booksDir: string;
  audiobooksDir: string;
  moviesDirs?: string[];
  tvDirs?: string[];
  youtubeDirs?: string[];
  galleryDirs?: string[];
  musicDirs?: string[];
  comicsDirs?: string[];
  booksDirs?: string[];
  audiobooksDirs?: string[];
  liveTvM3uUrl: string;
  liveTvEpgUrl: string;
  bridgeUrl?: string;
  transcoding?: TranscodingConfig;
  plugins?: PluginConfig[];
  radioStations?: RadioStation[];
  hiddenRadioIds?: string[];
  radioOverrides?: Record<string, Partial<RadioStation>>;
}

export interface ServerConfigResponse {
  config: ServerDirectoryConfig;
  bridgeConfigured?: boolean;
  platform: string;
  homedir: string;
  cwd: string;
  dataDir?: string;
  configPath: string;
}

export interface ServerCatalogResponse {
  generatedAt: string;
  movies: MediaItem[];
  tvShows: MediaItem[];
  youtube: MediaItem[];
  gallery?: MediaItem[];
  music: MediaItem[];
  comics: MediaItem[];
  books: MediaItem[];
  audiobooks: MediaItem[];
  counts: {
    movies: number;
    tvShows: number;
    youtube: number;
    gallery?: number;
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
  target_library?: 'youtube' | 'gallery';
  options?: {
    embed_subtitles?: boolean;
    sponsorblock?: boolean;
    playlist_mode?: 'single' | 'playlist';
    target_library?: 'youtube' | 'gallery';
    destination?: 'youtube' | 'gallery';
    is_short?: boolean;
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

export interface NotificationItem {
  id: string;
  title: string;
  body: string;
  kind: 'media' | 'livetv' | 'grab' | 'system';
  createdAt: number;
  read: boolean;
  targetPillar?: PillarId;
}

export interface ProgramReminder {
  id: string;
  channelId: string;
  channelName: string;
  programTitle: string;
  startMs: number;
  notified: boolean;
}
