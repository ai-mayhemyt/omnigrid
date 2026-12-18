export type PillarId =
  | 'home'
  | 'movies'
  | 'tv'
  | 'livetv'
  | 'youtube'
  | 'shorts'
  | 'music'
  | 'podcasts'
  | 'comics'
  | 'books'
  | 'radio'
  | 'collections'
  | 'grab'
  | 'admin'
  | 'settings'
  | `custom:${string}`;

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

export type MusicReleaseType =
  | 'album'
  | 'single'
  | 'ep'
  | 'compilation'
  | 'live'
  | 'soundtrack'
  | 'remix'
  | 'other';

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
  albumArtist?: string;
  album?: string;
  albumSort?: string;
  trackNumber?: number;
  trackTotal?: number;
  discNumber?: number;
  discTotal?: number;
  releaseType?: MusicReleaseType;
  releaseTypesRaw?: string[];
  releaseStatus?: string;
  isCompilation?: boolean;
  releaseTypeSource?: 'tag' | 'inferred';
  durationSec?: number;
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
  // Clean TV & Thumbnail extensions
  seriesName?: string;
  seasonNumber?: number;
  episodeNumber?: number;
  episodeTitle?: string;
  thumbUrl?: string;
  // Vertical / Gallery & Creator extensions
  isShort?: boolean;
  mediaType?: 'video' | 'image';
  aspectRatio?: number;
  creatorHandle?: string;
  creatorChannelId?: string;
  creatorUrl?: string;
  creatorPlatform?: string;
  // Movie Boxsets & TMDB Trailers
  collectionName?: string;
  trailerKey?: string;
  trailerUrl?: string;
  // Local file support
  isLocal?: boolean;
  localFile?: File;
  localLyricsText?: string;
  localSubtitleText?: string;
}

export type HwAccelMode = 'none' | 'vaapi' | 'amf' | 'nvenc' | 'qsv' | 'videotoolbox';
export type TranscodeQuality = 'direct' | 'remux' | 'original' | '1080p' | '720p' | '480p' | '360p';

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

export interface AudioTrackInfo {
  index: number;
  streamIndex: number;
  codec: string;
  language: string;
  title?: string;
  channels: number;
  isDefault?: boolean;
}

export interface SubtitleTrackInfo {
  index: number;
  streamIndex: number;
  codec: string;
  language: string;
  title?: string;
  textBased: boolean;
}

export interface RemoteSubtitleResult {
  id: string;
  title: string;
  language: string;
  format: 'srt' | 'vtt';
  downloadUrl: string;
  provider: string;
  downloads?: number;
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
  fps?: number | null;
  videoCompatible?: boolean;
  audioCompatible?: boolean;
  containerCompatible?: boolean;
  canDirectStreamRemux?: boolean;
  remuxOnly?: boolean;
  needsTranscode: boolean;
  chapters?: MediaChapterMarker[];
  introChapter?: MediaChapterMarker | null;
  creditsChapter?: MediaChapterMarker | null;
  audioTracks?: AudioTrackInfo[];
  subtitleTracks?: SubtitleTrackInfo[];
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
  collectionName?: string;
  trailerKey?: string;
  trailerUrl?: string;
  provider?: string;
  updatedAt: number;
}

export type LibraryVisibilityMode = 'auto' | 'enabled' | 'disabled';

export type CustomLibraryKind =
  | 'movies'
  | 'tv'
  | 'youtube'
  | 'shorts'
  | 'music'
  | 'comics'
  | 'books'
  | 'audiobooks'
  | 'mixed';

export interface CustomLibraryConfig {
  id: string;
  name: string;
  kind: CustomLibraryKind;
  dirs: string[];
  enabled: boolean;
  visibility?: LibraryVisibilityMode;
  accentColor?: string;
}

export interface DiscoveredLibraryCandidate {
  id: string;
  suggestedName: string;
  suggestedKind: CustomLibraryKind;
  builtInField?:
    | 'moviesDir'
    | 'tvDir'
    | 'youtubeDir'
    | 'galleryDir'
    | 'musicDir'
    | 'comicsDir'
    | 'booksDir'
    | 'audiobooksDir';
  path: string;
  fileCount: number;
  alreadyConfigured: boolean;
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
  libraryStates?: Record<string, LibraryVisibilityMode>;
  customLibraries?: CustomLibraryConfig[];
  liveTvM3uUrl: string;
  liveTvEpgUrl: string;
  bridgeUrl?: string;
  bridgeToken?: string;
  bridgeSettings?: {
    serverUrl?: string;
    token?: string;
    useRelay?: boolean;
    autoConnect?: boolean;
    radioPollIntervalSec?: number;
    youtubeFolderName?: string;
  };
  clientPreferences?: {
    themePreset?: OmniGridThemePreset;
    uiDensity?: UiDensityPreset;
    biasLighting?: boolean;
    hoverPreviews?: boolean;
    screensaverMinutes?: number;
    tvMode?: boolean;
    notificationsEnabled?: boolean;
    mobileNavMiddleTabs?: PillarId[];
    shortsDiscoverEnabled?: boolean;
    audioEqSettings?: AudioEqSettings;
    shortsPreferences?: {
      orderMode?: 'algorithm' | 'random' | 'latest';
      autoAdvance?: boolean;
      muted?: boolean;
      soundPrefSetByUser?: boolean;
      playbackRate?: 0.75 | 1 | 1.5 | 2;
      likedIds?: string[];
      viewedAtMap?: Record<string, number>;
      discoverEnabled?: boolean;
      discoverTopics?: string[];
      discoverPlatforms?: Array<'youtube' | 'tiktok' | 'instagram' | 'reddit'>;
      dismissedDiscoverIds?: string[];
      blockedCreatorKeys?: string[];
    };
    ytWatchQueue?: YouTubeQueueEntry[];
    homeHiddenSections?: Record<string, boolean>;
    skipStepSec?: 10 | 15 | 30 | 60;
    radioFavorites?: Record<string, boolean>;
  };
  ytFolderChannelOverrides?: Record<string, string>;
  ytVideoChannelOverrides?: Record<string, string>;
  transcoding?: TranscodingConfig;
  plugins?: PluginConfig[];
  radioStations?: RadioStation[];
  hiddenRadioIds?: string[];
  radioOverrides?: Record<string, Partial<RadioStation>>;
}

export interface ServerConfigResponse {
  config: ServerDirectoryConfig;
  bridgeConfigured?: boolean;
  hasBridgeToken?: boolean;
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
  customLibraries?: Record<string, MediaItem[]>;
  customCounts?: Record<string, number>;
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
  fromCache?: boolean;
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
  backupUrl?: string;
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

export type GrabTargetLibrary = 'youtube' | 'gallery' | 'music' | 'movies' | 'books';

export type GrabFormatPreset =
  | 'best-mp4'
  | '1080p-mp4'
  | '720p-mp4'
  | 'audio-mp3'
  | 'shorts-vertical'
  | 'direct-file';

export interface GrabRequest {
  url?: string;
  urls?: string[];
  mode: 'video' | 'audio' | 'direct';
  target_library?: GrabTargetLibrary;
  format_preset?: GrabFormatPreset;
  destination_engine?: 'auto' | 'server' | 'bridge';
  options?: {
    embed_subtitles?: boolean;
    sponsorblock?: boolean;
    playlist_mode?: 'single' | 'playlist';
    target_library?: GrabTargetLibrary;
    destination?: GrabTargetLibrary;
    is_short?: boolean;
    title?: string;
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
  completed?: boolean;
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
  shorts?: ShortsFeedVideo[];
  isFavorite?: boolean;
  isFollowing?: boolean;
  autoGrab?: boolean;
  updatedAt: string;
}

export interface YouTubeChannelSearchCandidate {
  channelId: string;
  title: string;
  handle: string;
  url: string;
  avatarUrl?: string;
  subscriberText?: string;
  description?: string;
}

export interface YouTubeQueueEntry {
  videoId: string;
  title: string;
  channelTitle: string;
  thumbnailUrl: string;
  url: string;
  isShort?: boolean;
  addedAt: number;
}

export interface LiveTvChannel {
  id: string;
  number?: string;
  name: string;
  logo?: string;
  group?: string;
  tvgId?: string;
  url: string;
  backupUrl?: string;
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

// 1. Multi-User Profiles & Watch States
export interface UserProfile {
  id: string;
  name: string;
  avatarColor: string;
  avatarEmoji?: string;
  hasPin: boolean;
  kidSafe: boolean;
  allowedLibraries: string[];
  createdAt: number;
}

export interface ProfileState {
  profileId: string;
  progressMap: Record<string, PlaybackProgress>;
  readingProgressMap: Record<string, ReadingProgress>;
  favorites: string[];
  updatedAt: number;
}

// 2. Auto-Watch & Auto-Organize Scheduler
export interface AutoWatchConfig {
  enabled: boolean;
  intervalMinutes: number;
  autoOrganizeShorts: boolean;
  explicitlyDisabled?: boolean;
  lastRunAt: number | null;
  lastSummary: string;
}

// 4. Live TV DVR / Scheduled Recording & Series Passes
export interface DvrRecording {
  id: string;
  channelId: string;
  channelName: string;
  streamUrl: string;
  title: string;
  startMs: number;
  endMs: number;
  padBeforeMin?: number;
  padAfterMin?: number;
  seriesPassId?: string;
  programKey?: string;
  status: 'scheduled' | 'recording' | 'completed' | 'failed' | 'cancelled';
  outputPath?: string;
  fileSizeBytes?: number;
  error?: string;
  createdAt: number;
}

export interface DvrSeriesPass {
  id: string;
  seriesTitle: string;
  channelId: string; // 'any' or channel id
  channelName?: string;
  matchMode: 'all' | 'new-window';
  padBeforeMin: number;
  padAfterMin: number;
  keepMaxEpisodes: number;
  enabled: boolean;
  createdAt: number;
  queuedProgramKeys?: string[];
}

// 5. Offline PWA Media Caching
export interface OfflineCachedItem {
  id: string;
  title: string;
  kind: MediaKind;
  streamUrl: string;
  artworkUrl?: string;
  sizeBytes: number;
  cachedAt: number;
}

// 6. Watch-Together Sync
export interface WatchPartyParticipant {
  clientId: string;
  name: string;
  joinedAt: number;
}

export interface WatchPartyRoom {
  roomId: string;
  hostName: string;
  mediaId: string;
  mediaTitle: string;
  positionSec: number;
  paused: boolean;
  playbackRate: number;
  updatedAt: number;
  participants: WatchPartyParticipant[];
  transport?: 'websocket' | 'sse';
}

// 7. Smart Collections & Custom Playlists
export interface SmartCollectionRule {
  field:
    | 'genre'
    | 'sourceLibrary'
    | 'kind'
    | 'year'
    | 'title'
    | 'unwatched'
    | 'recentDays'
    | 'maxDurationMin'
    | 'minDurationMin';
  operator: 'contains' | 'equals' | 'gte' | 'lte' | 'is';
  value: string;
}

export interface MusicSmartRule {
  genres?: string[];
  decades?: number[];
  yearFrom?: number;
  yearTo?: number;
  releaseTypes?: MusicReleaseType[];
  favoritesOnly?: boolean;
  minDurationSec?: number;
  maxDurationSec?: number;
  sortBy: 'recent' | 'title' | 'year' | 'random';
  limit?: number;
}

export interface MediaCollection {
  id: string;
  name: string;
  description?: string;
  kind: 'manual' | 'smart';
  itemIds: string[];
  rules?: SmartCollectionRule[];
  musicRules?: MusicSmartRule;
  artworkUrl?: string;
  createdAt: number;
  updatedAt: number;
}

// 9. Audio EQ + Crossfade
export type AudioEqPresetId = 'flat' | 'bass' | 'vocal' | 'cinema' | 'rock' | 'electronic' | 'custom';

export interface AudioEqSettings {
  enabled: boolean;
  preset: AudioEqPresetId;
  gains: number[]; // 10 bands: 32, 64, 125, 250, 500, 1k, 2k, 4k, 8k, 16k (-12 to +12 dB)
  crossfadeSec: number;
  loudnessNormalize?: boolean;
  vocalReducer?: boolean;
  silenceSkip?: boolean;
}

// 10. Podcasts & RSS Audio Feeds
export interface PodcastEpisode {
  id: string;
  title: string;
  description: string;
  audioUrl: string;
  pubDate: string;
  durationSec?: number;
  artworkUrl?: string;
  played?: boolean;
}

export interface PodcastFeed {
  id: string;
  title: string;
  author: string;
  description: string;
  feedUrl: string;
  artworkUrl?: string;
  episodes: PodcastEpisode[];
  updatedAt: number;
}

// 11. Library Health, Duplicates & Broken-Link Cleaner
export interface HealthDuplicateGroup {
  key: string;
  reason: string;
  sizeBytes: number;
  files: Array<{
    id: string;
    title: string;
    filePath: string;
    sourceLibrary: string;
    modifiedAt: string;
  }>;
}

export interface HealthOrphanFile {
  filePath: string;
  sizeBytes: number;
  reason: 'incomplete-temp' | 'zero-byte' | 'empty-subtitle';
  sourceLibrary: string;
}

export interface HealthLibraryDiskStat {
  library: string;
  path: string;
  fileCount: number;
  totalBytes: number;
  freeBytes: number | null;
  diskTotalBytes: number | null;
}

export interface HealthAuditReport {
  scannedAt: number;
  totalFiles: number;
  totalLibraryBytes: number;
  duplicateGroups: HealthDuplicateGroup[];
  reclaimableDuplicateBytes: number;
  orphanFiles: HealthOrphanFile[];
  missingArtworkCount: number;
  missingSubtitlesCount: number;
  libraryStats: HealthLibraryDiskStat[];
}

// 13. Anime / Manga AniList Sync
export interface AniListMediaMatch {
  id: number;
  type: 'ANIME' | 'MANGA';
  title: string;
  nativeTitle?: string;
  episodes?: number | null;
  chapters?: number | null;
  averageScore?: number | null;
  coverImage?: string;
  bannerImage?: string;
  description?: string;
  genres?: string[];
  year?: number | null;
}

// --- Pro Feature Suite Types (Lists 1 & 2) ---

export interface MediaChapter {
  index: number;
  title: string;
  startSec: number;
  endSec: number;
  kind?: 'intro' | 'recap' | 'credits' | 'chapter';
}

export interface MediaBookmark {
  id: string;
  mediaId: string;
  profileId: string;
  positionSec: number;
  label: string;
  createdAt: number;
}

export interface HardwareTranscodeProbe {
  ffmpegAvailable: boolean;
  recommendedEncoder: string;
  encoders: {
    vaapi: boolean;
    qsv: boolean;
    nvenc: boolean;
    videotoolbox: boolean;
    libx264: boolean;
  };
  driDevices: string[];
}

export interface LiveTvPreferences {
  favoriteChannelIds: string[];
  hiddenChannelIds: string[];
}

export interface SubtitleDisplayStyle {
  offsetSec: number;
  fontSizePx: number;
  bgOpacity: number;
  textColor: string;
}

export interface GrabberSchedule {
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
}

export interface WebhookConfig {
  enabled: boolean;
  url: string;
  events: {
    dvrComplete: boolean;
    grabComplete: boolean;
    shortsOrganized: boolean;
  };
  lastSentAt: number | null;
  lastError?: string;
}

export interface ProfileAnalyticsSummary {
  profileId: string;
  totalWatchSec: number;
  completedVideosCount: number;
  tracksPlayedCount: number;
  booksReadCount: number;
  totalPagesRead: number;
  topGenres: Array<{ genre: string; count: number }>;
  topArtists: Array<{ artist: string; count: number }>;
  recentActivityCount: number;
}

export interface ServerNetworkInfo {
  port: number;
  localUrls: string[];
  tailscaleUrls: string[];
  hostname: string;
}

export interface RenamePreviewItem {
  id: string;
  currentPath: string;
  proposedPath: string;
  currentName: string;
  proposedName: string;
  library: string;
  category: 'movie' | 'tv';
  changed: boolean;
}

export interface MetadataCandidate {
  source: string;
  title: string;
  artist?: string;
  album?: string;
  year?: string;
  overview?: string;
  genres?: string[];
  posterUrl?: string;
  backdropUrl?: string;
}

export interface RadioRecordingEntry {
  id: string;
  stationId: string;
  stationName: string;
  filePath: string;
  status: 'recording' | 'completed' | 'failed';
  startedAt: number;
  stoppedAt?: number;
  fileSizeBytes?: number;
  error?: string;
}

export interface StreamHealthResult {
  id: string;
  url: string;
  online: boolean;
  statusCode?: number;
  latencyMs: number;
}

export interface VirtualChannel {
  id: string;
  name: string;
  sourceLibrary: 'movies' | 'tv' | 'youtube' | 'music';
  itemIds: string[];
  looping: boolean;
  createdAt: number;
}

export interface WatchlistEntry {
  id: string;
  title: string;
  mediaType: 'movie' | 'tv' | 'anime';
  year?: string;
  posterUrl?: string;
  overview?: string;
  addedAt: number;
  status: 'planned' | 'grabbed';
}

export interface GuestShareLink {
  token: string;
  targetType: 'item' | 'collection';
  targetId: string;
  title: string;
  createdAt: number;
  expiresAt: number;
}

// ==========================================================================
// MEGA-SUITE TYPES (All 39 Features across Lists 1–4)
// ==========================================================================
export type OmniGridThemePreset = 'cyan' | 'oled' | 'gold' | 'emerald' | 'crimson';
export type UiDensityPreset = 'compact' | 'balanced' | 'cozy';

export interface RemoteDeviceSession {
  deviceId: string;
  name: string;
  platform: string;
  nowPlayingTitle?: string;
  nowPlayingKind?: string;
  paused?: boolean;
  positionSec?: number;
  durationSec?: number;
  volume?: number;
  activePillar?: PillarId;
  lastSeenAt: number;
}

export interface RemoteControlCommand {
  id: string;
  targetDeviceId: string;
  action: 'play' | 'pause' | 'toggle' | 'seek' | 'volume' | 'mute' | 'next' | 'prev' | 'load_item';
  value?: number;
  mediaId?: string;
  senderName?: string;
  timestamp: number;
}

export interface WatchPartyChatMessage {
  id: string;
  sender: string;
  text: string;
  sentAt: number;
}

export interface WatchPartyReaction {
  id: string;
  sender: string;
  emoji: string;
  sentAt: number;
}

export interface LiveTvChannelOverride {
  channelId: string;
  customNumber?: string;
  customLogo?: string;
  customGroup?: string;
  customName?: string;
  backupUrl?: string;
}

export type AgeRatingCap = 'ALL' | 'G' | 'PG' | 'PG-13' | 'R';

export interface ParentalPolicy {
  profileId: string;
  maxAgeRating: AgeRatingCap;
  blockedGenres: string[];
  blockedLibraries: string[];
  updatedAt: number;
}

export interface MissingEpisodeGap {
  showTitle: string;
  season: number;
  existingEpisodes: number[];
  missingEpisodes: number[];
  missingCodes: string[];
}

export interface StorageAnalyticsReport {
  totalMediaBytes: number;
  cacheBytes: number;
  previewCacheBytes: number;
  spriteCacheBytes: number;
  byLibrary: Array<{ library: string; fileCount: number; bytes: number }>;
  codecBreakdown: Array<{ codec: string; count: number; bytes: number }>;
  largestFiles: Array<{ id: string; title: string; library: string; bytes: number; ext: string }>;
}

export interface HistoryImportResult {
  matchedCount: number;
  totalParsed: number;
  watchlistAddedCount: number;
  matchedTitles: string[];
}

export interface ScrobbleConfig {
  enabled: boolean;
  traktUsername: string;
  autoMarkCompleteAtPercent: number;
  lastScrobbledTitle?: string;
  lastScrobbledAt?: number | null;
}

export interface CalendarEventItem {
  id: string;
  type: 'dvr' | 'grabber' | 'podcast';
  title: string;
  subtitle?: string;
  scheduledAt: number;
  status?: string;
}

export interface MediaGallerySpecs {
  id: string;
  width?: number;
  height?: number;
  aspectCategory: 'portrait' | 'landscape' | 'square' | 'unknown';
  fps?: number;
  videoCodec?: string;
  audioCodec?: string;
  bitrateKbps?: number;
  durationSec?: number;
  sizeBytes: number;
  modifiedAt: string;
}

export interface HouseholdRequestItem {
  id: string;
  title: string;
  mediaType: 'movie' | 'tv' | 'music' | 'book';
  requestedBy: string;
  note?: string;
  status: 'pending' | 'approved' | 'grabbed' | 'available' | 'denied';
  createdAt: number;
  updatedAt: number;
}

export interface RetentionRule {
  id: string;
  name: string;
  target: 'dvr' | 'shorts' | 'radio-recordings';
  maxAgeDays: number;
  watchedOnly: boolean;
  enabled: boolean;
  lastRunAt?: number | null;
  lastDeletedCount?: number;
}

export interface ArtistProfileSummary {
  artistName: string;
  bio: string;
  imageUrl?: string;
  genres: string[];
  totalTracks: number;
  totalAlbums: number;
  totalDurationSec: number;
  playCount: number;
  albums: Array<{ album: string; year?: string; artworkUrl?: string; trackIds: string[] }>;
  topTrackIds: string[];
  appearsOnIds: string[];
  relatedVideoIds: string[];
  similarArtists: Array<{ name: string; artworkUrl?: string; trackCount: number }>;
}

export interface ActorProfileSummary {
  actorName: string;
  bio: string;
  imageUrl?: string;
  genres: string[];
  totalTitles: number;
  movieCount: number;
  tvCount: number;
  movies: Array<{
    id: string;
    title: string;
    year?: string;
    artworkUrl?: string;
    kind: 'movie' | 'tv';
  }>;
  seriesGroups: Array<{
    seriesName: string;
    episodeCount: number;
    year?: string;
    artworkUrl?: string;
    episodeIds: string[];
  }>;
  coStars: Array<{ name: string; count: number; artworkUrl?: string }>;
}

export interface RadioIcyNowPlaying {
  url: string;
  streamTitle: string;
  artist?: string;
  track?: string;
  icyName?: string;
  bitrateKbps?: number;
  contentType?: string;
  fetchedAt: number;
}

export interface RadioHistoryEntry {
  id: string;
  stationId: string;
  stationName: string;
  streamTitle: string;
  artist?: string;
  track?: string;
  heardAt: number;
}

export interface RadioDirectoryStation {
  stationuuid: string;
  name: string;
  url: string;
  homepage?: string;
  favicon?: string;
  country?: string;
  language?: string;
  tags?: string;
  codec?: string;
  bitrate?: number;
}

export interface RadioShowSchedule {
  id: string;
  stationId: string;
  stationName: string;
  streamUrl: string;
  showTitle: string;
  dayOfWeek: number; // -1 = daily, 0..6 = Sun..Sat
  hour: number;
  minute: number;
  durationMinutes: number;
  autoSplitBySong: boolean;
  enabled: boolean;
  lastRunAt: number | null;
}

export interface RadioPresetSlot {
  slot: number; // 1..12
  stationId: string;
}

export type UpdateChannel = 'release' | 'nightly';

export interface UpdateChannelInfo {
  version: string;
  title: string;
  publishedAt?: string;
  notes?: string;
  url: string;
  isPrerelease?: boolean;
  commitSha?: string;
  updateAvailable: boolean;
}

export interface UpdateCheckReport {
  checkedAt: number;
  repo: string;
  preferredChannel: UpdateChannel;
  currentVersion: string;
  currentCommit?: string;
  release: UpdateChannelInfo | null;
  nightly: UpdateChannelInfo | null;
  error?: string;
}

export interface ShortsFeedVideo {
  videoId: string;
  title: string;
  publishedAt?: string;
  thumbnailUrl: string;
  url: string;
  streamUrl?: string;
  embedUrl?: string;
  embedDisabled?: boolean;
  viewsText?: string;
  platform: 'youtube' | 'tiktok' | 'instagram' | 'reddit' | string;
}

export interface ShortsCreatorFeed {
  id: string;
  platform: 'youtube' | 'tiktok' | 'instagram' | string;
  channelId?: string;
  handle: string;
  title: string;
  url: string;
  avatarUrl?: string;
  bannerUrl?: string;
  subscriberText?: string;
  description?: string;
  shorts: ShortsFeedVideo[];
  updatedAt: string;
}

export interface DiscoveredShortItem extends ShortsFeedVideo {
  topic: string;
  creatorName: string;
  creatorHandle: string;
  creatorChannelId?: string;
  creatorAvatarUrl?: string;
  creatorUrl?: string;
  isDiscovered: true;
}

export interface ShortsDiscoverResponse {
  topics: string[];
  platforms: string[];
  items: DiscoveredShortItem[];
  sourcesUsed: string[];
  partialWarnings?: string[];
  ytDlpAvailable?: boolean;
  updatedAt: string;
}

export interface CastDeviceInfo {
  id: string;
  name: string;
  manufacturer?: string;
  modelName?: string;
  host?: string;
}

export interface ServerGrabJob {
  id: string;
  url: string;
  title: string;
  mode: 'video' | 'audio' | 'direct';
  formatPreset: GrabFormatPreset;
  targetLibrary: GrabTargetLibrary;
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
}

export interface ServerGrabStatusResponse {
  jobs: ServerGrabJob[];
  ytDlp: {
    available: boolean;
    command: string | null;
  };
  ffmpegAvailable: boolean;
  targetDirs: Partial<Record<GrabTargetLibrary, string>>;
  bridgeConfigured: boolean;
}
