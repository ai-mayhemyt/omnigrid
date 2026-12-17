import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowUp,
  Bell,
  BookOpen,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Eye,
  EyeOff,
  Film,
  Folder,
  FolderOpen,
  FolderSearch,
  Gamepad2,
  HardDrive,
  Headphones,
  History,
  Layers,
  Music2,
  Palette,
  Plus,
  QrCode,
  RefreshCw,
  Save,
  Server,
  Smartphone,
  Sparkles,
  Terminal,
  Trash2,
  Tv,
  Upload,
  Webhook,
  X,
  Youtube,
} from 'lucide-react';
import {
  AutoWatchConfig,
  BridgeSettings,
  BridgeVerifyResponse,
  CustomLibraryConfig,
  CustomLibraryKind,
  DiscoveredLibraryCandidate,
  HistoryImportResult,
  LibraryVisibilityMode,
  OmniGridThemePreset,
  PillarId,
  ScrobbleConfig,
  ServerBrowseResponse,
  ServerCatalogResponse,
  ServerDirectoryConfig,
  UiDensityPreset,
  WebhookConfig,
} from '../types/omnigrid';
import {
  browseServerDirectory,
  discoverServerLibraries,
  fetchAutoWatchConfig,
  saveAutoWatchConfig,
  triggerAutoWatchRun,
} from '../services/bridge';
import { fetchWebhookConfig, saveWebhookConfig, testWebhookConfig } from '../services/bridge-pro';
import { fetchScrobbleConfig, importWatchHistory, saveScrobbleConfig } from '../services/bridge-mega';
import { PWAInstallButton } from './PWAInstallButton';
import { UpdateAndInstallCard } from './UpdateAndInstallCard';

export type SettingsSectionFilter = 'all' | 'libraries' | 'integrations' | 'appearance';

export interface MobileNavCandidateOption {
  id: PillarId;
  label: string;
}

export interface SettingsViewProps {
  visibleSection?: SettingsSectionFilter;
  mobileNavMiddleTabs?: PillarId[];
  mobileNavOptions?: MobileNavCandidateOption[];
  onChangeMobileNavMiddleTabs?: (tabs: PillarId[]) => void;
  settings: BridgeSettings;
  serverConfig: ServerDirectoryConfig;
  serverConfigLoaded: boolean;
  serverPlatform: string;
  serverConfigPath: string;
  serverCatalogCounts?: ServerCatalogResponse['counts'];
  serverCatalogErrors?: Record<string, string>;
  serverCustomCounts?: Record<string, number>;
  libraryItemCounts?: Record<string, number>;
  connectedServer: BridgeVerifyResponse | null;
  connectionError: string | null;
  isConnecting: boolean;
  isSavingServerConfig: boolean;
  isSavingMediaSnapshot?: boolean;
  serverSaveMessage: string | null;
  isSyncingLiveTv: boolean;
  localItemCount: number;
  liveTvChannelCount: number;
  liveTvProgramCount: number;
  notificationsEnabled?: boolean;
  notificationPermission?: NotificationPermission | 'unsupported';
  onToggleNotifications?: (enable: boolean) => void;
  onTestNotification?: () => void;
  onOpenQrBackup?: () => void;
  onSaveServerConfig: (next: Partial<ServerDirectoryConfig>) => Promise<void>;
  onSaveMediaSnapshot?: () => Promise<void>;
  onSaveBridgeOnly?: (next: BridgeSettings, clearKey?: boolean) => Promise<void>;
  onSaveAndTest: (next: BridgeSettings) => Promise<void>;
  onSaveSourcesAndLiveTv: (next: BridgeSettings) => Promise<void>;
  onOpenLocalFiles: () => void;
  onClearLocalFiles: () => void;
  activeProfileId?: string;
  themePreset?: OmniGridThemePreset;
  uiDensity?: UiDensityPreset;
  tvMode?: boolean;
  biasLighting?: boolean;
  hoverPreviews?: boolean;
  screensaverMinutes?: number;
  onThemePresetChange?: (preset: OmniGridThemePreset) => void;
  onUiDensityChange?: (density: UiDensityPreset) => void;
  onToggleTvMode?: (enabled: boolean) => void;
  onToggleBiasLighting?: (enabled: boolean) => void;
  onToggleHoverPreviews?: (enabled: boolean) => void;
  onScreensaverMinutesChange?: (minutes: number) => void;
  onWatchHistoryImported?: () => void;
  onAutoWatchUpdated?: (cfg: AutoWatchConfig) => void;
  onRescanNow?: () => Promise<void>;
}

type DirectoryFieldKey =
  | 'moviesDir'
  | 'tvDir'
  | 'youtubeDir'
  | 'galleryDir'
  | 'musicDir'
  | 'comicsDir'
  | 'booksDir'
  | 'audiobooksDir';

type MultiDirectoryFieldKey =
  | 'moviesDirs'
  | 'tvDirs'
  | 'youtubeDirs'
  | 'galleryDirs'
  | 'musicDirs'
  | 'comicsDirs'
  | 'booksDirs'
  | 'audiobooksDirs';

const DIRECTORY_FIELDS: Array<{
  key: DirectoryFieldKey;
  multiKey: MultiDirectoryFieldKey;
  countKey: keyof ServerCatalogResponse['counts'];
  pillarKey: string;
  label: string;
  envVar: string;
  placeholderLinux: string;
  placeholderWindows: string;
  hint: string;
  icon: React.ReactNode;
}> = [
  {
    key: 'youtubeDir',
    multiKey: 'youtubeDirs',
    countKey: 'youtube',
    pillarKey: 'youtube',
    label: 'YouTube Downloads Folders',
    envVar: 'OMNIGRID_YOUTUBE_DIR',
    placeholderLinux: '/home/user/MediaGrabber/YouTube',
    placeholderWindows: 'D:\\MediaGrabber\\YouTube',
    hint: 'MediaGrabber downloads YouTube videos here. Shown newest-first & grouped by channel.',
    icon: <Youtube size={16} className="text-[#EF4444]" />,
  },
  {
    key: 'galleryDir',
    multiKey: 'galleryDirs',
    countKey: 'gallery',
    pillarKey: 'shorts',
    label: 'Shorts, TikTok & Gallery Folders',
    envVar: 'OMNIGRID_GALLERY_DIR',
    placeholderLinux: '/home/user/MediaGrabber/Gallery',
    placeholderWindows: 'D:\\MediaGrabber\\Gallery',
    hint: 'Vertical 9:16 TikTok/Shorts clips and MediaGrabber Gallery photos/videos.',
    icon: <Smartphone size={16} className="text-[#EC4899]" />,
  },
  {
    key: 'moviesDir',
    multiKey: 'moviesDirs',
    countKey: 'movies',
    pillarKey: 'movies',
    label: 'Movies Folders',
    envVar: 'OMNIGRID_MOVIES_DIR',
    placeholderLinux: '/media/Movies',
    placeholderWindows: 'D:\\Media\\Movies',
    hint: 'Add one or more movie drives/folders (.mp4, .mkv, .avi, .webm, .mov, .m4v + subtitles).',
    icon: <Film size={16} className="text-[#2563EB]" />,
  },
  {
    key: 'tvDir',
    multiKey: 'tvDirs',
    countKey: 'tvShows',
    pillarKey: 'tv',
    label: 'TV Shows Folders',
    envVar: 'OMNIGRID_TV_DIR',
    placeholderLinux: '/media/TV Shows',
    placeholderWindows: 'D:\\Media\\TV Shows',
    hint: 'Add one or more TV folders. Series & Season subfolders auto-group with Skip Intro support.',
    icon: <Tv size={16} className="text-[#3B82F6]" />,
  },
  {
    key: 'musicDir',
    multiKey: 'musicDirs',
    countKey: 'music',
    pillarKey: 'music',
    label: 'Music Folders',
    envVar: 'OMNIGRID_MUSIC_DIR',
    placeholderLinux: '/media/Music',
    placeholderWindows: 'D:\\Media\\Music',
    hint: 'Lossless .flac, .mp3, .m4a, .opus, .wav with cover art, embedded tags & LRCLIB synced lyrics.',
    icon: <Music2 size={16} className="text-[#06B6D4]" />,
  },
  {
    key: 'comicsDir',
    multiKey: 'comicsDirs',
    countKey: 'comics',
    pillarKey: 'comics',
    label: 'Comics Folders',
    envVar: 'OMNIGRID_COMICS_DIR',
    placeholderLinux: '/media/Comics',
    placeholderWindows: 'D:\\Media\\Comics',
    hint: 'Built-in page viewer for .cbz and .cbr comic archives.',
    icon: <Layers size={16} className="text-[#A855F7]" />,
  },
  {
    key: 'booksDir',
    multiKey: 'booksDirs',
    countKey: 'books',
    pillarKey: 'books',
    label: 'Books Folders',
    envVar: 'OMNIGRID_BOOKS_DIR',
    placeholderLinux: '/media/Books',
    placeholderWindows: 'D:\\Media\\Books',
    hint: 'Built-in chapter reader for .epub and native viewer for .pdf.',
    icon: <BookOpen size={16} className="text-[#8B5CF6]" />,
  },
  {
    key: 'audiobooksDir',
    multiKey: 'audiobooksDirs',
    countKey: 'audiobooks',
    pillarKey: 'books',
    label: 'Audiobooks Folders',
    envVar: 'OMNIGRID_AUDIOBOOKS_DIR',
    placeholderLinux: '/media/Audiobooks',
    placeholderWindows: 'D:\\Media\\Audiobooks',
    hint: 'Supports .m4b, .mp3, .m4a with resume position & 0.75x–2.0x speed.',
    icon: <Headphones size={16} className="text-[#F59E0B]" />,
  },
];

const CUSTOM_KIND_OPTIONS: Array<{ value: CustomLibraryKind; label: string; accent: string }> = [
  { value: 'movies', label: 'Movies / Films', accent: '#2563EB' },
  { value: 'tv', label: 'TV / Anime Series', accent: '#3B82F6' },
  { value: 'youtube', label: 'YouTube / Channels', accent: '#EF4444' },
  { value: 'shorts', label: 'Shorts / Clips / Photos', accent: '#EC4899' },
  { value: 'music', label: 'Music / Audio', accent: '#06B6D4' },
  { value: 'comics', label: 'Comics / Manga', accent: '#A855F7' },
  { value: 'books', label: 'Books / PDFs', accent: '#8B5CF6' },
  { value: 'audiobooks', label: 'Audiobooks', accent: '#F59E0B' },
  { value: 'mixed', label: 'Mixed Media', accent: '#10B981' },
];

const NON_FOLDER_LIBRARIES: Array<{ id: string; label: string; hint: string }> = [
  { id: 'livetv', label: 'Live TV', hint: 'Shown when M3U channels exist' },
  { id: 'podcasts', label: 'Podcasts', hint: 'Shown when RSS feeds are added' },
  { id: 'collections', label: 'Collections & Offline', hint: 'Shown when collections or pins exist' },
  { id: 'grab', label: 'Remote Grab', hint: 'Shown when MediaGrabber bridge is active' },
];

function getDraftDirs(
  cfg: ServerDirectoryConfig,
  key: DirectoryFieldKey,
  multiKey: MultiDirectoryFieldKey
): string[] {
  const arr = cfg[multiKey];
  if (Array.isArray(arr) && arr.length > 0) return arr;
  const single = cfg[key]?.trim();
  return single ? [single] : [''];
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  visibleSection = 'all',
  mobileNavMiddleTabs = ['shorts'],
  mobileNavOptions = [
    { id: 'shorts', label: 'Shorts' },
    { id: 'movies', label: 'Movies' },
    { id: 'tv', label: 'TV Shows' },
    { id: 'livetv', label: 'Live TV' },
    { id: 'youtube', label: 'YouTube' },
    { id: 'music', label: 'Music' },
    { id: 'podcasts', label: 'Podcasts' },
    { id: 'comics', label: 'Comics' },
    { id: 'books', label: 'Books' },
    { id: 'collections', label: 'Collections' },
    { id: 'grab', label: 'Remote Grab' },
    { id: 'admin', label: 'Dashboard' },
  ],
  onChangeMobileNavMiddleTabs,
  settings,
  serverConfig,
  serverConfigLoaded,
  serverPlatform,
  serverConfigPath,
  serverCatalogCounts,
  serverCatalogErrors,
  serverCustomCounts,
  libraryItemCounts,
  connectedServer,
  connectionError,
  isConnecting,
  isSavingServerConfig,
  isSavingMediaSnapshot = false,
  serverSaveMessage,
  isSyncingLiveTv,
  localItemCount,
  liveTvChannelCount,
  liveTvProgramCount,
  notificationsEnabled = false,
  notificationPermission = 'default',
  onToggleNotifications,
  onTestNotification,
  onOpenQrBackup,
  onSaveServerConfig,
  onSaveMediaSnapshot,
  onSaveBridgeOnly,
  onSaveAndTest,
  onSaveSourcesAndLiveTv,
  onOpenLocalFiles,
  onClearLocalFiles,
  activeProfileId = 'default',
  themePreset = 'cyan',
  uiDensity = 'balanced',
  tvMode = false,
  biasLighting = true,
  hoverPreviews = true,
  screensaverMinutes = 0,
  onThemePresetChange,
  onUiDensityChange,
  onToggleTvMode,
  onToggleBiasLighting,
  onToggleHoverPreviews,
  onScreensaverMinutesChange,
  onWatchHistoryImported,
  onAutoWatchUpdated,
  onRescanNow,
}) => {
  const [draft, setDraftState] = useState<BridgeSettings>(settings);
  const [serverDraft, setServerDraftState] = useState<ServerDirectoryConfig>(serverConfig);
  const bridgeDirtyRef = useRef(false);
  const dirsDirtyRef = useRef(false);

  const setDraft: React.Dispatch<React.SetStateAction<BridgeSettings>> = (val) => {
    bridgeDirtyRef.current = true;
    setDraftState(val);
  };
  const setServerDraft: React.Dispatch<React.SetStateAction<ServerDirectoryConfig>> = (val) => {
    dirsDirtyRef.current = true;
    setServerDraftState(val);
  };

  const [copiedCmd, setCopiedCmd] = useState<string | null>(null);
  const [autoWatch, setAutoWatch] = useState<AutoWatchConfig | null>(null);
  const [autoWatchRunning, setAutoWatchRunning] = useState(false);
  const [showBridgeToken, setShowBridgeToken] = useState(false);
  const [savingBridgeOnly, setSavingBridgeOnly] = useState(false);
  const [bridgeSaveMessage, setBridgeSaveMessage] = useState<string | null>(null);

  // Auto-detect libraries state
  const [discoverRootPath, setDiscoverRootPath] = useState('');
  const [discoveringLibs, setDiscoveringLibs] = useState(false);
  const [discoverError, setDiscoverError] = useState<string | null>(null);
  const [discoveredCandidates, setDiscoveredCandidates] = useState<
    Array<
      DiscoveredLibraryCandidate & {
        selected: boolean;
        customName: string;
        targetKind: CustomLibraryKind;
      }
    >
  >([]);

  // Server Folder Browser Modal state
  type BrowseTarget =
    | { mode: 'builtin'; key: DirectoryFieldKey; multiKey: MultiDirectoryFieldKey; index: number }
    | { mode: 'custom'; customIndex: number; dirIndex: number }
    | { mode: 'discoverRoot' };
  const [browsingTarget, setBrowsingTarget] = useState<BrowseTarget | null>(null);
  const [browseData, setBrowseData] = useState<ServerBrowseResponse | null>(null);
  const [browseLoading, setBrowseLoading] = useState(false);
  const [browseError, setBrowseError] = useState<string | null>(null);

  useEffect(() => {
    if (!bridgeDirtyRef.current) {
      setDraftState(settings);
    }
  }, [settings]);

  useEffect(() => {
    if (!dirsDirtyRef.current) {
      setServerDraftState(serverConfig);
    }
  }, [serverConfig]);

  useEffect(() => {
    fetchAutoWatchConfig()
      .then((cfg) => setAutoWatch(cfg))
      .catch(() => {});
  }, []);

  const handleUpdateAutoWatch = async (patch: Partial<AutoWatchConfig>) => {
    try {
      const next = await saveAutoWatchConfig(patch);
      setAutoWatch(next);
      onAutoWatchUpdated?.(next);
    } catch {
      // ignore transient error
    }
  };

  const handleTriggerAutoWatchNow = async () => {
    setAutoWatchRunning(true);
    try {
      const res = await triggerAutoWatchRun();
      setAutoWatch(res.config);
      onAutoWatchUpdated?.(res.config);
      if (onRescanNow) await onRescanNow();
    } catch {
      // ignore transient error
    } finally {
      setAutoWatchRunning(false);
    }
  };

  const updateFolderList = (
    key: DirectoryFieldKey,
    multiKey: MultiDirectoryFieldKey,
    nextList: string[]
  ) => {
    const cleanPrimary = nextList.find((d) => d.trim().length > 0)?.trim() || '';
    setServerDraft((prev) => ({
      ...prev,
      [key]: cleanPrimary,
      [multiKey]: nextList.length > 0 ? nextList : [''],
    }));
  };

  const getVisibilityMode = (libKey: string): LibraryVisibilityMode => {
    const mode = serverDraft.libraryStates?.[libKey];
    if (mode === 'enabled' || mode === 'disabled' || mode === 'auto') return mode;
    return 'auto';
  };

  const setVisibilityMode = (libKey: string, mode: LibraryVisibilityMode) => {
    setServerDraft((prev) => ({
      ...prev,
      libraryStates: {
        ...(prev.libraryStates || {}),
        [libKey]: mode,
      },
    }));
  };

  const customLibrariesDraft: CustomLibraryConfig[] = serverDraft.customLibraries || [];

  const updateCustomLibraries = (updater: (prev: CustomLibraryConfig[]) => CustomLibraryConfig[]) => {
    setServerDraft((prev) => ({
      ...prev,
      customLibraries: updater(prev.customLibraries || []),
    }));
  };

  const addBlankCustomLibrary = () => {
    const idx = customLibrariesDraft.length + 1;
    const newLib: CustomLibraryConfig = {
      id: `custom_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      name: `Custom Library ${idx}`,
      kind: 'movies',
      dirs: [''],
      enabled: true,
      accentColor: '#2563EB',
      visibility: 'auto',
    };
    updateCustomLibraries((list) => [...list, newLib]);
  };

  const openDirectoryBrowser = async (
    key: DirectoryFieldKey,
    multiKey: MultiDirectoryFieldKey,
    index: number
  ) => {
    setBrowsingTarget({ mode: 'builtin', key, multiKey, index });
    setBrowseError(null);
    setBrowseLoading(true);
    try {
      const dirs = getDraftDirs(serverDraft, key, multiKey);
      const startPath = dirs[index]?.trim() || dirs[0]?.trim() || undefined;
      const data = await browseServerDirectory(startPath);
      if (data.error) {
        const homeData = await browseServerDirectory();
        setBrowseData(homeData);
        setBrowseError(data.error);
      } else {
        setBrowseData(data);
      }
    } catch (err) {
      setBrowseError(err instanceof Error ? err.message : 'Unable to list server folders.');
    } finally {
      setBrowseLoading(false);
    }
  };

  const openCustomDirectoryBrowser = async (customIndex: number, dirIndex: number) => {
    setBrowsingTarget({ mode: 'custom', customIndex, dirIndex });
    setBrowseError(null);
    setBrowseLoading(true);
    try {
      const dirs = customLibrariesDraft[customIndex]?.dirs || [];
      const startPath = dirs[dirIndex]?.trim() || dirs[0]?.trim() || undefined;
      const data = await browseServerDirectory(startPath);
      if (data.error) {
        const homeData = await browseServerDirectory();
        setBrowseData(homeData);
        setBrowseError(data.error);
      } else {
        setBrowseData(data);
      }
    } catch (err) {
      setBrowseError(err instanceof Error ? err.message : 'Unable to list server folders.');
    } finally {
      setBrowseLoading(false);
    }
  };

  const openDiscoverRootBrowser = async () => {
    setBrowsingTarget({ mode: 'discoverRoot' });
    setBrowseError(null);
    setBrowseLoading(true);
    try {
      const startPath = discoverRootPath.trim() || undefined;
      const data = await browseServerDirectory(startPath);
      if (data.error) {
        const homeData = await browseServerDirectory();
        setBrowseData(homeData);
        setBrowseError(data.error);
      } else {
        setBrowseData(data);
      }
    } catch (err) {
      setBrowseError(err instanceof Error ? err.message : 'Unable to list server folders.');
    } finally {
      setBrowseLoading(false);
    }
  };

  const handleAutoDetectLibraries = async (overridePath?: string) => {
    setDiscoveringLibs(true);
    setDiscoverError(null);
    try {
      const targetRoot = (overridePath !== undefined ? overridePath : discoverRootPath).trim() || undefined;
      const res = await discoverServerLibraries(targetRoot);
      const list = (res.candidates || []).map((cand) => ({
        ...cand,
        selected: !cand.alreadyConfigured,
        customName: cand.suggestedName,
        targetKind: cand.suggestedKind,
      }));
      setDiscoveredCandidates(list);
      if (list.length === 0) {
        setDiscoverError('No media subfolders detected in that location. Try picking a parent drive or media folder.');
      }
    } catch (err) {
      setDiscoverError(err instanceof Error ? err.message : 'Auto-detect scan failed.');
    } finally {
      setDiscoveringLibs(false);
    }
  };

  const handleApplyDiscoveredLibraries = async () => {
    const picked = discoveredCandidates.filter((c) => c.selected);
    if (picked.length === 0) return;

    const cleanArr = (arr: string[]) =>
      Array.from(new Set(arr.map((x) => x.trim()).filter(Boolean)));

    const nextDraft: ServerDirectoryConfig = {
      ...serverDraft,
      libraryStates: { ...(serverDraft.libraryStates || {}) },
      customLibraries: [...(serverDraft.customLibraries || [])],
    };

    const appendBuiltin = (
      singleKey: DirectoryFieldKey,
      multiKey: MultiDirectoryFieldKey,
      dirPath: string
    ) => {
      const merged = cleanArr([...getDraftDirs(nextDraft, singleKey, multiKey), dirPath]);
      nextDraft[singleKey] = merged[0] || '';
      nextDraft[multiKey] = merged;
    };

    for (const cand of picked) {
      const lowerName = cand.customName.trim().toLowerCase();
      const standardNames = new Set([
        'movies',
        'films',
        'tv',
        'tv shows',
        'shows',
        'youtube',
        'shorts',
        'shorts & gallery',
        'gallery',
        'tiktok',
        'music',
        'comics',
        'books',
        'audiobooks',
      ]);
      const isBuiltInMatch =
        Boolean(cand.builtInField) &&
        (cand.targetKind === cand.suggestedKind || standardNames.has(lowerName));

      if (isBuiltInMatch) {
        if (cand.targetKind === 'movies') {
          appendBuiltin('moviesDir', 'moviesDirs', cand.path);
          nextDraft.libraryStates!['movies'] = 'auto';
        } else if (cand.targetKind === 'tv') {
          appendBuiltin('tvDir', 'tvDirs', cand.path);
          nextDraft.libraryStates!['tv'] = 'auto';
        } else if (cand.targetKind === 'youtube') {
          appendBuiltin('youtubeDir', 'youtubeDirs', cand.path);
          nextDraft.libraryStates!['youtube'] = 'auto';
        } else if (cand.targetKind === 'shorts') {
          appendBuiltin('galleryDir', 'galleryDirs', cand.path);
          nextDraft.libraryStates!['shorts'] = 'auto';
        } else if (cand.targetKind === 'music') {
          appendBuiltin('musicDir', 'musicDirs', cand.path);
          nextDraft.libraryStates!['music'] = 'auto';
        } else if (cand.targetKind === 'comics') {
          appendBuiltin('comicsDir', 'comicsDirs', cand.path);
          nextDraft.libraryStates!['comics'] = 'auto';
        } else if (cand.targetKind === 'books') {
          appendBuiltin('booksDir', 'booksDirs', cand.path);
          nextDraft.libraryStates!['books'] = 'auto';
        } else if (cand.targetKind === 'audiobooks') {
          appendBuiltin('audiobooksDir', 'audiobooksDirs', cand.path);
          nextDraft.libraryStates!['books'] = 'auto';
        }
      } else {
        const existingCustom = nextDraft.customLibraries!.find(
          (c) => c.name.trim().toLowerCase() === lowerName
        );
        const kindMeta = CUSTOM_KIND_OPTIONS.find((k) => k.value === cand.targetKind);
        if (existingCustom) {
          existingCustom.dirs = cleanArr([...existingCustom.dirs, cand.path]);
        } else {
          nextDraft.customLibraries!.push({
            id: `custom_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
            name: cand.customName.trim() || cand.suggestedName,
            kind: cand.targetKind,
            dirs: [cand.path],
            enabled: true,
            accentColor: kindMeta?.accent || '#2563EB',
            visibility: 'auto',
          });
        }
      }
    }

    setServerDraft(nextDraft);
    setDiscoveredCandidates([]);
    if (serverConfigLoaded) {
      await onSaveServerConfig(nextDraft);
    }
  };

  const navigateBrowserTo = async (dirPath: string) => {
    setBrowseLoading(true);
    setBrowseError(null);
    try {
      const data = await browseServerDirectory(dirPath);
      if (data.error) {
        setBrowseError(data.error);
      } else {
        setBrowseData(data);
      }
    } catch (err) {
      setBrowseError(err instanceof Error ? err.message : 'Unable to open folder.');
    } finally {
      setBrowseLoading(false);
    }
  };

  const handleSaveDirectories = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!serverConfigLoaded) return;
    const cleanDirs = (key: DirectoryFieldKey, multiKey: MultiDirectoryFieldKey) => {
      const raw = getDraftDirs(serverDraft, key, multiKey);
      const seen = new Set<string>();
      const out: string[] = [];
      for (const entry of raw) {
        const trimmed = entry.trim();
        if (trimmed && !seen.has(trimmed)) {
          seen.add(trimmed);
          out.push(trimmed);
        }
      }
      return out;
    };

    const moviesDirs = cleanDirs('moviesDir', 'moviesDirs');
    const tvDirs = cleanDirs('tvDir', 'tvDirs');
    const youtubeDirs = cleanDirs('youtubeDir', 'youtubeDirs');
    const galleryDirs = cleanDirs('galleryDir', 'galleryDirs');
    const musicDirs = cleanDirs('musicDir', 'musicDirs');
    const comicsDirs = cleanDirs('comicsDir', 'comicsDirs');
    const booksDirs = cleanDirs('booksDir', 'booksDirs');
    const audiobooksDirs = cleanDirs('audiobooksDir', 'audiobooksDirs');

    const cleanedCustom = (serverDraft.customLibraries || [])
      .map((lib) => ({
        ...lib,
        name: lib.name.trim() || 'Custom Library',
        dirs: Array.from(new Set((lib.dirs || []).map((d) => d.trim()).filter(Boolean))),
      }))
      .filter((lib) => lib.name.length > 0);

    await onSaveServerConfig({
      moviesDir: moviesDirs[0] || '',
      tvDir: tvDirs[0] || '',
      youtubeDir: youtubeDirs[0] || '',
      galleryDir: galleryDirs[0] || '',
      musicDir: musicDirs[0] || '',
      comicsDir: comicsDirs[0] || '',
      booksDir: booksDirs[0] || '',
      audiobooksDir: audiobooksDirs[0] || '',
      moviesDirs,
      tvDirs,
      youtubeDirs,
      galleryDirs,
      musicDirs,
      comicsDirs,
      booksDirs,
      audiobooksDirs,
      libraryStates: serverDraft.libraryStates || {},
      customLibraries: cleanedCustom,
    });
    dirsDirtyRef.current = false;
  };

  const handleSaveBridge = async (e: React.FormEvent) => {
    e.preventDefault();
    setBridgeSaveMessage(null);
    await onSaveAndTest(draft);
    bridgeDirtyRef.current = false;
    setBridgeSaveMessage(
      draft.token.trim()
        ? 'MediaGrabber key & bridge settings verified and saved.'
        : 'Bridge settings verified and saved.'
    );
  };

  const handleSaveBridgeKeyOnly = async () => {
    if (!onSaveBridgeOnly) return;
    setSavingBridgeOnly(true);
    setBridgeSaveMessage(null);
    try {
      await onSaveBridgeOnly(draft, false);
      bridgeDirtyRef.current = false;
      setBridgeSaveMessage(
        `Saved MediaGrabber key & bridge settings persistently to ${serverConfigPath || 'server config'}.`
      );
    } catch {
      setBridgeSaveMessage('Failed to save MediaGrabber bridge settings.');
    } finally {
      setSavingBridgeOnly(false);
    }
  };

  const handleClearBridgeKey = async () => {
    const cleared: BridgeSettings = { ...draft, token: '' };
    setDraftState(cleared);
    bridgeDirtyRef.current = false;
    if (!onSaveBridgeOnly) return;
    setSavingBridgeOnly(true);
    setBridgeSaveMessage(null);
    try {
      await onSaveBridgeOnly(cleared, true);
      setBridgeSaveMessage('Cleared saved MediaGrabber API key.');
    } catch {
      setBridgeSaveMessage('Failed to clear MediaGrabber API key.');
    } finally {
      setSavingBridgeOnly(false);
    }
  };

  const handleSaveLiveTv = async (e: React.FormEvent) => {
    e.preventDefault();
    await onSaveSourcesAndLiveTv(draft);
    await onSaveServerConfig({
      liveTvM3uUrl: draft.liveTvM3uUrl,
      liveTvEpgUrl: draft.liveTvEpgUrl,
    });
    bridgeDirtyRef.current = false;
  };

  const handleCopyCommand = async (id: string, cmd: string) => {
    try {
      await navigator.clipboard.writeText(cmd);
      setCopiedCmd(id);
      window.setTimeout(() => setCopiedCmd((prev) => (prev === id ? null : prev)), 2000);
    } catch {
      // Clipboard blocked in non-HTTPS iframe/browser context
    }
  };

  const isWindowsHost = serverPlatform === 'win32';
  const showLibraries = visibleSection === 'all' || visibleSection === 'libraries';
  const showIntegrations = visibleSection === 'all' || visibleSection === 'integrations';
  const showAppearance = visibleSection === 'all' || visibleSection === 'appearance';

  return (
    <div className="max-w-4xl space-y-8 pb-10">
      {visibleSection === 'all' && (
        <div>
          <h1 className="font-display text-2xl font-bold text-[#F1F5F9]">
            Server Library Folders, Bridge &amp; Live TV Settings
          </h1>
          <p className="text-sm text-[#94A3B8]">
            Configure real filesystem directories on your Linux or Windows server, attach Live TV M3U
            + XMLTV EPG feeds, or connect an optional MediaGrabber companion instance.
          </p>
        </div>
      )}

      {/* 1. Server-Side Library Directories Card */}
      {showLibraries && (
      <>
      <form
        onSubmit={handleSaveDirectories}
        className="space-y-5 rounded-xl border border-[#1E293B] bg-[#111622] p-6"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#1E293B] pb-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-[#2563EB]/15 text-[#2563EB]">
              <HardDrive size={20} />
            </div>
            <div>
              <h2 className="font-display text-base font-semibold text-[#F1F5F9]">
                Server Media Library Folders ({isWindowsHost ? 'Windows Host' : 'Linux Host'})
              </h2>
              <p className="text-xs text-[#94A3B8]">
                Saved persistently to{' '}
                <span className="font-mono-data text-[#CBD5E1]">
                  {serverConfigPath || 'omnigrid-config.json'}
                </span>{' '}
                (also supports <span className="font-mono-data">.env</span> variables).
              </p>
            </div>
          </div>
        </div>

        <div className="space-y-4">
          {DIRECTORY_FIELDS.map((field) => {
            const count = serverCatalogCounts?.[field.countKey] ?? 0;
            const totalLibCount = libraryItemCounts?.[field.pillarKey] ?? count;
            const err = serverCatalogErrors?.[field.key];
            const dirs = getDraftDirs(serverDraft, field.key, field.multiKey);
            const hasAnyPath = dirs.some((d) => d.trim().length > 0);
            const visMode = getVisibilityMode(field.pillarKey);
            const isEffectiveOff =
              visMode === 'disabled' || (visMode === 'auto' && totalLibCount === 0);
            return (
              <div
                key={field.key}
                className="space-y-2.5 rounded-lg border border-[#1E293B]/70 bg-[#0A0D14]/60 p-3.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-[#F1F5F9]">
                    {field.icon}
                    <span>{field.label}</span>
                    <span className="font-mono-data text-[11px] font-normal text-[#94A3B8]">
                      ({field.envVar})
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-2.5">
                    <span className="font-mono-data text-xs text-[#94A3B8]">
                      {err ? (
                        <span className="text-red-400">Path error</span>
                      ) : hasAnyPath ? (
                        <span className={count > 0 ? 'text-emerald-400' : 'text-[#94A3B8]'}>
                          {count} items{isEffectiveOff ? ' · Hidden' : ''}
                        </span>
                      ) : isEffectiveOff ? (
                        'Empty · Off by default'
                      ) : (
                        'Forced On'
                      )}
                    </span>

                    {/* Auto / On / Off Library Toggle */}
                    <div
                      role="group"
                      aria-label={`${field.label} visibility`}
                      className="inline-flex items-center rounded-md border border-[#1E293B] bg-[#111622] p-0.5"
                    >
                      {(['auto', 'enabled', 'disabled'] as const).map((m) => (
                        <button
                          key={m}
                          type="button"
                          onClick={() => setVisibilityMode(field.pillarKey, m)}
                          className={`rounded px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide transition-colors whitespace-nowrap shrink-0 ${
                            visMode === m
                              ? m === 'disabled'
                                ? 'bg-slate-700 text-slate-200'
                                : 'bg-[#2563EB] text-white'
                              : 'text-[#94A3B8] hover:text-white'
                          }`}
                        >
                          {m === 'auto' ? 'Auto' : m === 'enabled' ? 'On' : 'Off'}
                        </button>
                      ))}
                    </div>

                    <button
                      type="button"
                      onClick={() => updateFolderList(field.key, field.multiKey, [...dirs, ''])}
                      className="inline-flex items-center gap-1 rounded-md border border-[#1E293B] bg-[#111622] px-2.5 py-1 text-[11px] font-medium text-[#38BDF8] hover:border-[#2563EB] hover:text-white whitespace-nowrap shrink-0"
                    >
                      <Plus size={12} />
                      Add Folder
                    </button>
                  </div>
                </div>

                <div className="space-y-2">
                  {dirs.map((dirVal, idx) => (
                    <div key={`${field.key}_${idx}`} className="flex gap-2">
                      <input
                        id={idx === 0 ? `dir-${field.key}` : `dir-${field.key}-${idx}`}
                        type="text"
                        value={dirVal}
                        onChange={(e) => {
                          const next = [...dirs];
                          next[idx] = e.target.value;
                          updateFolderList(field.key, field.multiKey, next);
                        }}
                        placeholder={
                          isWindowsHost ? field.placeholderWindows : field.placeholderLinux
                        }
                        aria-label={`${field.label} ${idx + 1}`}
                        className="h-9 min-w-0 flex-1 rounded-lg border border-[#1E293B] bg-[#07090F] px-3 font-mono-data text-xs text-[#F1F5F9] placeholder:text-[#94A3B8]/50"
                      />
                      <button
                        type="button"
                        onClick={() => openDirectoryBrowser(field.key, field.multiKey, idx)}
                        className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#111622] px-3 text-xs font-medium text-[#F1F5F9] hover:border-[#2563EB] hover:bg-[#161D2D] whitespace-nowrap shrink-0"
                      >
                        <FolderOpen size={14} className="text-[#38BDF8]" />
                        Browse
                      </button>
                      {(dirs.length > 1 || dirVal.trim().length > 0) && (
                        <button
                          type="button"
                          onClick={() => {
                            if (dirs.length === 1) {
                              updateFolderList(field.key, field.multiKey, ['']);
                            } else {
                              updateFolderList(
                                field.key,
                                field.multiKey,
                                dirs.filter((_, i) => i !== idx)
                              );
                            }
                          }}
                          aria-label={`Remove folder ${idx + 1} from ${field.label}`}
                          className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#1E293B] bg-[#111622] text-[#94A3B8] hover:border-red-500/40 hover:text-red-400 shrink-0"
                        >
                          <Trash2 size={14} />
                        </button>
                      )}
                    </div>
                  ))}
                </div>

                {err ? (
                  <p className="text-[11px] text-red-400">{err}</p>
                ) : (
                  <p className="text-[11px] text-[#94A3B8]">{field.hint}</p>
                )}
              </div>
            );
          })}
        </div>

        {/* Non-Folder Library Visibility Controls */}
        <div className="space-y-3 rounded-lg border border-[#1E293B]/80 bg-[#0A0D14]/60 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="font-display text-sm font-semibold text-[#F1F5F9]">
                Feature &amp; Stream Libraries (Auto Hides Empty)
              </h3>
              <p className="text-[11px] text-[#94A3B8]">
                In <span className="text-[#F1F5F9]">Auto</span> mode, libraries with 0 files or feeds stay disabled and hidden until content is added, or force them On / Off anytime.
              </p>
            </div>
          </div>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            {NON_FOLDER_LIBRARIES.map((lib) => {
              const vis = getVisibilityMode(lib.id);
              const count = libraryItemCounts?.[lib.id] ?? 0;
              return (
                <div
                  key={lib.id}
                  className="flex items-center justify-between gap-2 rounded-lg border border-[#1E293B] bg-[#111622]/80 px-3 py-2.5"
                >
                  <div className="min-w-0">
                    <p className="truncate text-xs font-semibold text-[#F1F5F9]">{lib.label}</p>
                    <p className="font-mono-data truncate text-[10px] text-[#94A3B8]">
                      {count} active · {vis === 'disabled' ? 'Off' : vis === 'enabled' ? 'On' : count > 0 ? 'Auto On' : 'Auto Off'}
                    </p>
                  </div>
                  <div className="inline-flex shrink-0 items-center rounded-md border border-[#1E293B] bg-[#0A0D14] p-0.5">
                    {(['auto', 'enabled', 'disabled'] as const).map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setVisibilityMode(lib.id, m)}
                        className={`rounded px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide whitespace-nowrap ${
                          vis === m
                            ? m === 'disabled'
                              ? 'bg-slate-700 text-slate-200'
                              : 'bg-[#2563EB] text-white'
                            : 'text-[#94A3B8] hover:text-white'
                        }`}
                      >
                        {m === 'auto' ? 'Auto' : m === 'enabled' ? 'On' : 'Off'}
                      </button>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Auto-Detect Libraries Scanner */}
        <div className="space-y-3 rounded-lg border border-[#1E293B]/80 bg-[#0A0D14]/60 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="flex items-center gap-2 font-display text-sm font-semibold text-[#F1F5F9]">
                <FolderSearch size={15} className="text-[#38BDF8]" />
                <span>Auto-Detect Libraries</span>
              </h3>
              <p className="text-[11px] text-[#94A3B8]">
                Point to a drive or root folder (or leave blank to scan common server paths) to automatically discover and classify media folders into built-in or custom libraries.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            <input
              type="text"
              value={discoverRootPath}
              onChange={(e) => setDiscoverRootPath(e.target.value)}
              placeholder={
                isWindowsHost
                  ? 'Optional root folder (e.g. D:\\Media or leave empty)'
                  : 'Optional root folder (e.g. /media or leave empty)'
              }
              aria-label="Auto-detect root directory"
              className="h-9 min-w-[200px] flex-1 rounded-lg border border-[#1E293B] bg-[#07090F] px-3 font-mono-data text-xs text-[#F1F5F9] placeholder:text-[#94A3B8]/50"
            />
            <button
              type="button"
              onClick={openDiscoverRootBrowser}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#111622] px-3 text-xs font-medium text-[#F1F5F9] hover:border-[#2563EB] whitespace-nowrap shrink-0"
            >
              <FolderOpen size={14} className="text-[#38BDF8]" />
              Browse
            </button>
            <button
              type="button"
              disabled={discoveringLibs}
              onClick={() => handleAutoDetectLibraries()}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#06B6D4] px-3.5 text-xs font-semibold text-[#07090F] hover:bg-[#22D3EE] disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <FolderSearch size={14} />
              {discoveringLibs ? 'Scanning...' : 'Auto-Detect Libraries'}
            </button>
          </div>

          {discoverError && <p className="text-xs text-amber-400">{discoverError}</p>}

          {discoveredCandidates.length > 0 && (
            <div className="space-y-2.5 pt-1">
              <div className="max-h-72 space-y-2 overflow-y-auto pr-1">
                {discoveredCandidates.map((cand, i) => (
                  <div
                    key={cand.path}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#1E293B] bg-[#111622] px-3 py-2"
                  >
                    <label className="flex min-w-0 flex-1 items-center gap-2.5 text-xs">
                      <input
                        type="checkbox"
                        checked={cand.selected}
                        onChange={(e) =>
                          setDiscoveredCandidates((prev) =>
                            prev.map((row, idx) =>
                              idx === i ? { ...row, selected: e.target.checked } : row
                            )
                          )
                        }
                        className="h-4 w-4 shrink-0 accent-[#06B6D4]"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <input
                            type="text"
                            value={cand.customName}
                            onChange={(e) =>
                              setDiscoveredCandidates((prev) =>
                                prev.map((row, idx) =>
                                  idx === i ? { ...row, customName: e.target.value } : row
                                )
                              )
                            }
                            aria-label={`Library name for ${cand.path}`}
                            className="h-7 w-40 rounded border border-[#1E293B] bg-[#07090F] px-2 text-xs font-semibold text-[#F1F5F9]"
                          />
                          <span className="font-mono-data text-[11px] text-emerald-400">
                            {cand.fileCount} files
                          </span>
                          {cand.alreadyConfigured && (
                            <span className="font-mono-data text-[10px] text-[#94A3B8]">
                              Already added
                            </span>
                          )}
                        </div>
                        <p className="font-mono-data mt-0.5 truncate text-[11px] text-[#94A3B8]">
                          {cand.path}
                        </p>
                      </div>
                    </label>

                    <select
                      value={cand.targetKind}
                      onChange={(e) =>
                        setDiscoveredCandidates((prev) =>
                          prev.map((row, idx) =>
                            idx === i
                              ? { ...row, targetKind: e.target.value as CustomLibraryKind }
                              : row
                          )
                        )
                      }
                      aria-label={`Media type for ${cand.customName}`}
                      className="h-8 rounded border border-[#1E293B] bg-[#07090F] px-2 text-xs text-[#F1F5F9]"
                    >
                      {CUSTOM_KIND_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                ))}
              </div>
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setDiscoveredCandidates([])}
                  className="rounded-lg border border-[#1E293B] bg-[#111622] px-3 py-1.5 text-xs text-[#94A3B8] hover:text-white"
                >
                  Dismiss
                </button>
                <button
                  type="button"
                  disabled={!discoveredCandidates.some((c) => c.selected) || isSavingServerConfig}
                  onClick={handleApplyDiscoveredLibraries}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#2563EB] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#1D4ED8] disabled:opacity-50 whitespace-nowrap"
                >
                  <Plus size={13} />
                  Add Selected &amp; Scan
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Custom User-Defined Libraries */}
        <div className="space-y-3 rounded-lg border border-[#1E293B]/80 bg-[#0A0D14]/60 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="font-display text-sm font-semibold text-[#F1F5F9]">
                Your Custom Libraries ({customLibrariesDraft.length})
              </h3>
              <p className="text-[11px] text-[#94A3B8]">
                Create separate libraries like Anime, Documentaries, Stand-up, or 4K Remuxes with their own Sidebar entry and Home shelf.
              </p>
            </div>
            <button
              type="button"
              onClick={addBlankCustomLibrary}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#111622] px-3 py-1.5 text-xs font-medium text-[#38BDF8] hover:border-[#2563EB] hover:text-white whitespace-nowrap shrink-0"
            >
              <Plus size={13} />
              Add Custom Library
            </button>
          </div>

          {customLibrariesDraft.length > 0 && (
            <div className="space-y-3">
              {customLibrariesDraft.map((lib, cIdx) => {
                const count = serverCustomCounts?.[lib.id] ?? 0;
                const vis = lib.visibility || getVisibilityMode(`custom:${lib.id}`);
                const folders = lib.dirs && lib.dirs.length > 0 ? lib.dirs : [''];
                return (
                  <div
                    key={lib.id}
                    className="space-y-2.5 rounded-lg border border-[#1E293B] bg-[#111622]/75 p-3.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          type="text"
                          value={lib.name}
                          onChange={(e) =>
                            updateCustomLibraries((list) =>
                              list.map((row, idx) =>
                                idx === cIdx ? { ...row, name: e.target.value } : row
                              )
                            )
                          }
                          placeholder="Library Name (e.g. Anime)"
                          aria-label="Custom library name"
                          className="h-8 w-44 rounded border border-[#1E293B] bg-[#07090F] px-2.5 text-xs font-semibold text-[#F1F5F9]"
                        />
                        <select
                          value={lib.kind}
                          onChange={(e) => {
                            const nextKind = e.target.value as CustomLibraryKind;
                            const nextAccent =
                              CUSTOM_KIND_OPTIONS.find((k) => k.value === nextKind)?.accent ||
                              lib.accentColor;
                            updateCustomLibraries((list) =>
                              list.map((row, idx) =>
                                idx === cIdx ? { ...row, kind: nextKind, accentColor: nextAccent } : row
                              )
                            );
                          }}
                          aria-label="Custom library media type"
                          className="h-8 rounded border border-[#1E293B] bg-[#07090F] px-2 text-xs text-[#F1F5F9]"
                        >
                          {CUSTOM_KIND_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                        <span className="font-mono-data text-[11px] text-[#94A3B8]">
                          {count} items
                        </span>
                      </div>

                      <div className="flex items-center gap-2">
                        <div className="inline-flex items-center rounded-md border border-[#1E293B] bg-[#0A0D14] p-0.5">
                          {(['auto', 'enabled', 'disabled'] as const).map((m) => (
                            <button
                              key={m}
                              type="button"
                              onClick={() =>
                                updateCustomLibraries((list) =>
                                  list.map((row, idx) =>
                                    idx === cIdx ? { ...row, visibility: m } : row
                                  )
                                )
                              }
                              className={`rounded px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide whitespace-nowrap ${
                                vis === m
                                  ? m === 'disabled'
                                    ? 'bg-slate-700 text-slate-200'
                                    : 'bg-[#2563EB] text-white'
                                  : 'text-[#94A3B8] hover:text-white'
                              }`}
                            >
                              {m === 'auto' ? 'Auto' : m === 'enabled' ? 'On' : 'Off'}
                            </button>
                          ))}
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            updateCustomLibraries((list) =>
                              list.map((row, idx) =>
                                idx === cIdx ? { ...row, dirs: [...folders, ''] } : row
                              )
                            )
                          }
                          className="inline-flex items-center gap-1 rounded border border-[#1E293B] bg-[#0A0D14] px-2 py-1 text-[11px] text-[#38BDF8] hover:border-[#2563EB] whitespace-nowrap"
                        >
                          <Plus size={11} />
                          Folder
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            updateCustomLibraries((list) => list.filter((_, idx) => idx !== cIdx))
                          }
                          aria-label={`Delete custom library ${lib.name}`}
                          className="flex h-7 w-7 items-center justify-center rounded border border-[#1E293B] bg-[#0A0D14] text-[#94A3B8] hover:border-red-500/40 hover:text-red-400"
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </div>

                    <div className="space-y-2">
                      {folders.map((dirVal, dIdx) => (
                        <div key={`${lib.id}_${dIdx}`} className="flex gap-2">
                          <input
                            type="text"
                            value={dirVal}
                            onChange={(e) => {
                              const nextDirs = [...folders];
                              nextDirs[dIdx] = e.target.value;
                              updateCustomLibraries((list) =>
                                list.map((row, idx) =>
                                  idx === cIdx ? { ...row, dirs: nextDirs } : row
                                )
                              );
                            }}
                            placeholder={isWindowsHost ? 'D:\\Media\\Custom' : '/media/Custom'}
                            className="h-9 min-w-0 flex-1 rounded-lg border border-[#1E293B] bg-[#07090F] px-3 font-mono-data text-xs text-[#F1F5F9] placeholder:text-[#94A3B8]/50"
                          />
                          <button
                            type="button"
                            onClick={() => openCustomDirectoryBrowser(cIdx, dIdx)}
                            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3 text-xs font-medium text-[#F1F5F9] hover:border-[#2563EB] whitespace-nowrap shrink-0"
                          >
                            <FolderOpen size={14} className="text-[#38BDF8]" />
                            Browse
                          </button>
                          {folders.length > 1 && (
                            <button
                              type="button"
                              onClick={() =>
                                updateCustomLibraries((list) =>
                                  list.map((row, idx) =>
                                    idx === cIdx
                                      ? { ...row, dirs: folders.filter((_, k) => k !== dIdx) }
                                      : row
                                  )
                                )
                              }
                              aria-label="Remove folder from custom library"
                              className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#1E293B] bg-[#0A0D14] text-[#94A3B8] hover:text-red-400 shrink-0"
                            >
                              <Trash2 size={14} />
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {serverSaveMessage && (
          <div className="flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-950/20 px-4 py-2.5 text-xs text-emerald-300">
            <CheckCircle2 size={15} className="shrink-0" />
            <span>{serverSaveMessage}</span>
          </div>
        )}

        {/* Automatic 15-20 Minute Background Rescan Control */}
        {autoWatch && (
          <div className="flex flex-col gap-3 rounded-lg border border-[#1E293B] bg-[#0A0D14]/80 p-3.5 sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-[#F1F5F9]">
                <Clock size={14} className="text-[#38BDF8]" />
                <span>Automatic Background Rescan</span>
                <span className="font-mono-data text-[11px] font-normal text-emerald-400">
                  {autoWatch.enabled ? `Every ${autoWatch.intervalMinutes}m` : 'Paused'}
                </span>
              </div>
              <p className="text-[11px] text-[#94A3B8]">
                {autoWatch.lastSummary
                  ? `Last scan: ${autoWatch.lastSummary}`
                  : 'Automatically rescans all library folders, refreshes Jellyfin metadata & posters, and syncs live feeds.'}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <label className="inline-flex items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#111622] px-2.5 py-1.5 text-xs text-[#F1F5F9]">
                <input
                  type="checkbox"
                  checked={autoWatch.enabled}
                  onChange={(e) => handleUpdateAutoWatch({ enabled: e.target.checked })}
                  className="h-3.5 w-3.5 accent-[#2563EB]"
                />
                Auto-Rescan
              </label>
              <select
                aria-label="Auto Rescan Interval"
                value={autoWatch.intervalMinutes}
                onChange={(e) =>
                  handleUpdateAutoWatch({ intervalMinutes: Number(e.target.value) || 15 })
                }
                className="h-8 rounded-lg border border-[#1E293B] bg-[#111622] px-2 font-mono-data text-xs text-[#F1F5F9]"
              >
                <option value={15}>Every 15m (Default)</option>
                <option value={18}>Every 18m</option>
                <option value={20}>Every 20m</option>
                <option value={30}>Every 30m</option>
                <option value={5}>Every 5m</option>
              </select>
              <button
                type="button"
                disabled={autoWatchRunning}
                onClick={handleTriggerAutoWatchNow}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#111622] px-3 text-xs font-medium text-[#38BDF8] hover:border-[#38BDF8] disabled:opacity-50 whitespace-nowrap"
              >
                <RefreshCw size={12} className={autoWatchRunning ? 'animate-spin' : ''} />
                {autoWatchRunning ? 'Rescanning...' : 'Rescan Now'}
              </button>
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#1E293B] pt-4">
          <p className="font-mono-data text-xs text-[#94A3B8]">
            Scanned server libraries &amp; browser-loaded media are saved automatically across restarts.
          </p>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {onSaveMediaSnapshot && (
              <button
                type="button"
                disabled={isSavingMediaSnapshot}
                onClick={onSaveMediaSnapshot}
                className="inline-flex items-center gap-2 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-4 py-2.5 text-sm font-medium text-[#38BDF8] hover:border-[#38BDF8] disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <Save size={15} />
                {isSavingMediaSnapshot ? 'Saving Media...' : 'Save Existing Media'}
              </button>
            )}
            <button
              type="submit"
              disabled={isSavingServerConfig || !serverConfigLoaded}
              className="inline-flex items-center gap-2 rounded-lg bg-[#2563EB] px-5 py-2.5 text-sm font-medium text-white hover:bg-[#1D4ED8] disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <RefreshCw size={15} className={isSavingServerConfig ? 'animate-spin' : ''} />
              {!serverConfigLoaded
                ? 'Loading Config...'
                : isSavingServerConfig
                  ? 'Saving & Scanning...'
                  : 'Save & Scan Server Folders'}
            </button>
          </div>
        </div>
      </form>

      {/* Local Browser Media Files Card */}
      <section className="flex flex-col justify-between gap-4 rounded-xl border border-[#1E293B] bg-[#111622] p-6 sm:flex-row sm:items-center">
        <div className="space-y-1">
          <h2 className="font-display text-base font-semibold text-[#F1F5F9]">
            Browser-Loaded Media Files
          </h2>
          <p className="text-xs text-[#94A3B8]">
            Load `.mp4`, `.mkv`, `.flac`, `.mp3`, `.lrc`, `.vtt`, `.epub`, `.cbz`, `.pdf`, or `.m4b`
            files directly in your browser—saved persistently across restarts. Saved:{' '}
            <span className="font-mono-data text-[#F1F5F9]">{localItemCount}</span> items.
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {localItemCount > 0 && (
            <button
              type="button"
              onClick={onClearLocalFiles}
              className="rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3 py-2 text-xs font-medium text-[#94A3B8] hover:text-white whitespace-nowrap shrink-0"
            >
              Clear Browser Files
            </button>
          )}
          <button
            type="button"
            onClick={onOpenLocalFiles}
            className="inline-flex items-center gap-2 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-4 py-2 text-xs font-medium text-[#F1F5F9] hover:bg-[#161D2D] whitespace-nowrap shrink-0"
          >
            <FolderOpen size={15} />
            Select Media Files
          </button>
        </div>
      </section>
      </>
      )}

      {/* 2. Live TV M3U & XMLTV EPG Settings + MediaGrabber Companion Bridge */}
      {showIntegrations && (
      <>
      {/* 2. MediaGrabber Companion Bridge */}
      <form
        onSubmit={handleSaveBridge}
        className="space-y-5 rounded-xl border border-[#1E293B] bg-[#111622] p-6"
      >
        <div className="flex items-center gap-3 border-b border-[#1E293B] pb-4">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-[#2563EB]/15 text-[#2563EB]">
            <Server size={20} />
          </div>
          <div>
            <h2 className="font-display text-base font-semibold text-[#F1F5F9]">
              MediaGrabber Companion Bridge
            </h2>
            <p className="text-xs text-[#94A3B8]">
              Optional remote API bridge (`Authorization: Bearer &lt;token&gt;`) for sending
              downloads to MediaGrabber or pulling its catalog over HTTP.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="space-y-1.5 sm:col-span-2">
            <label htmlFor="bridge-url" className="block text-xs font-medium text-[#94A3B8]">
              MediaGrabber Server URL
            </label>
            <input
              id="bridge-url"
              type="url"
              value={draft.serverUrl}
              onChange={(e) => setDraft({ ...draft, serverUrl: e.target.value })}
              placeholder="http://127.0.0.1:3000"
              className="h-10 w-full rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3 font-mono-data text-sm text-[#F1F5F9]"
            />
          </div>

          <div className="space-y-1.5 sm:col-span-2">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="bridge-token" className="block text-xs font-medium text-[#94A3B8]">
                Scoped API Token (`mg_...`)
              </label>
              {(draft.token.trim() || serverConfig.bridgeToken?.trim()) && (
                <span className="font-mono-data text-[11px] text-emerald-400">
                  Saved on server config
                </span>
              )}
            </div>
            <div className="flex items-center gap-2">
              <input
                id="bridge-token"
                type={showBridgeToken ? 'text' : 'password'}
                value={draft.token}
                onChange={(e) => setDraft({ ...draft, token: e.target.value })}
                placeholder="mg_..."
                className="h-10 min-w-0 flex-1 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3 font-mono-data text-sm text-[#F1F5F9]"
              />
              <button
                type="button"
                onClick={() => setShowBridgeToken((v) => !v)}
                aria-label={showBridgeToken ? 'Hide API key' : 'Show API key'}
                className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-[#1E293B] bg-[#0A0D14] text-[#94A3B8] hover:text-white"
              >
                {showBridgeToken ? <EyeOff size={15} /> : <Eye size={15} />}
              </button>
              {draft.token.trim() && (
                <button
                  type="button"
                  disabled={savingBridgeOnly}
                  onClick={() => void handleClearBridgeKey()}
                  className="inline-flex h-10 shrink-0 items-center gap-1 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3 text-xs font-medium text-red-300 hover:border-red-500/40 hover:text-red-200 disabled:opacity-50 whitespace-nowrap"
                >
                  <Trash2 size={13} />
                  Clear Key
                </button>
              )}
            </div>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="poll-interval" className="block text-xs font-medium text-[#94A3B8]">
              Radio ICY Poll Interval (seconds)
            </label>
            <input
              id="poll-interval"
              type="number"
              min={8}
              max={60}
              value={draft.radioPollIntervalSec}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  radioPollIntervalSec: Math.max(8, Math.min(60, Number(e.target.value) || 12)),
                })
              }
              className="h-10 w-full rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3 font-mono-data text-sm text-[#F1F5F9]"
            />
          </div>

          <div className="flex flex-col justify-end gap-2">
            <label className="flex items-center gap-2 text-sm text-[#F1F5F9]">
              <input
                type="checkbox"
                checked={draft.useRelay}
                onChange={(e) => setDraft({ ...draft, useRelay: e.target.checked })}
                className="h-4 w-4 accent-[#2563EB]"
              />
              Use OmniGrid Express Relay (for remote CORS)
            </label>
            <label className="flex items-center gap-2 text-sm text-[#F1F5F9]">
              <input
                type="checkbox"
                checked={draft.autoConnect}
                onChange={(e) => setDraft({ ...draft, autoConnect: e.target.checked })}
                className="h-4 w-4 accent-[#2563EB]"
              />
              Auto-sync bridge catalog on launch
            </label>
          </div>
        </div>

        {bridgeSaveMessage && (
          <div className="flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-950/20 px-3 py-2.5 text-xs text-emerald-200">
            <CheckCircle2 size={15} className="shrink-0 text-emerald-400" />
            <span>{bridgeSaveMessage}</span>
          </div>
        )}

        {connectionError && (
          <div className="flex items-start gap-2.5 rounded-lg border border-red-500/30 bg-red-950/20 p-3 text-xs text-red-200">
            <AlertCircle size={16} className="mt-0.5 shrink-0 text-red-400" />
            <span>{connectionError}</span>
          </div>
        )}

        {connectedServer && !connectionError && (
          <div className="space-y-3 rounded-lg border border-emerald-500/30 bg-emerald-950/15 p-4 text-xs">
            <div className="flex items-center gap-2 font-medium text-emerald-300">
              <CheckCircle2 size={16} />
              <span>
                Verified {connectedServer.engine} {connectedServer.version} · Token &ldquo;
                {connectedServer.token_name}&rdquo; ({connectedServer.scope} scope)
              </span>
            </div>
            <div className="grid grid-cols-1 gap-1.5 font-mono-data text-[#94A3B8] sm:grid-cols-2">
              {Object.entries(connectedServer.libraries || {}).map(([key, val]) => (
                <div key={key} className="truncate">
                  {key}: <span className="text-[#F1F5F9]">{val}</span>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-end gap-2.5 border-t border-[#1E293B] pt-4">
          {onSaveBridgeOnly && (
            <button
              type="button"
              disabled={savingBridgeOnly}
              onClick={() => void handleSaveBridgeKeyOnly()}
              className="inline-flex items-center gap-2 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-4 py-2.5 text-sm font-medium text-[#F1F5F9] hover:border-[#2563EB] disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <Save size={15} />
              {savingBridgeOnly ? 'Saving...' : 'Save Key & Settings'}
            </button>
          )}
          <button
            type="submit"
            disabled={isConnecting}
            className="inline-flex items-center gap-2 rounded-lg bg-[#2563EB] px-5 py-2.5 text-sm font-medium text-white hover:bg-[#1D4ED8] disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <RefreshCw size={15} className={isConnecting ? 'animate-spin' : ''} />
            {isConnecting ? 'Verifying Bridge...' : 'Verify & Sync Bridge'}
          </button>
        </div>
      </form>

      {/* Live TV M3U & XMLTV EPG Settings */}
      <form
        onSubmit={handleSaveLiveTv}
        className="space-y-5 rounded-xl border border-[#1E293B] bg-[#111622] p-6"
      >
        <div className="flex items-center gap-3 border-b border-[#1E293B] pb-4">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-[#38BDF8]/15 text-[#38BDF8]">
            <Tv size={20} />
          </div>
          <div>
            <h2 className="font-display text-base font-semibold text-[#F1F5F9]">
              Live TV M3U Tuner &amp; XMLTV Program Guide
            </h2>
            <p className="text-xs text-[#94A3B8]">
              Live TV channels stay dedicated to the Live TV tuner &amp; guide (excluded from Recently
              Added).
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4">
          <div className="space-y-1.5">
            <label htmlFor="m3u-url" className="block text-xs font-medium text-[#94A3B8]">
              Live TV M3U / M3U8 Tuner Playlist URL
            </label>
            <input
              id="m3u-url"
              type="url"
              value={draft.liveTvM3uUrl}
              onChange={(e) => setDraft({ ...draft, liveTvM3uUrl: e.target.value })}
              placeholder="https://example.com/channels.m3u8"
              className="h-10 w-full rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3 font-mono-data text-xs text-[#F1F5F9]"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="epg-url" className="block text-xs font-medium text-[#94A3B8]">
              Live TV XMLTV Guide (EPG) URL
            </label>
            <input
              id="epg-url"
              type="url"
              value={draft.liveTvEpgUrl}
              onChange={(e) => setDraft({ ...draft, liveTvEpgUrl: e.target.value })}
              placeholder="https://example.com/epg.xml"
              className="h-10 w-full rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3 font-mono-data text-xs text-[#F1F5F9]"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#1E293B] pt-4">
          <p className="font-mono-data text-xs text-[#94A3B8]">
            Live TV: {liveTvChannelCount} channels · {liveTvProgramCount} EPG listings
          </p>
          <button
            type="submit"
            disabled={isSyncingLiveTv}
            className="inline-flex items-center gap-2 rounded-lg bg-[#2563EB] px-5 py-2.5 text-sm font-medium text-white hover:bg-[#1D4ED8] disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <RefreshCw size={15} className={isSyncingLiveTv ? 'animate-spin' : ''} />
            {isSyncingLiveTv ? 'Syncing Live TV...' : 'Save & Sync Live TV'}
          </button>
        </div>
      </form>

      {/* Webhooks & Mobile QR Pair / Config Backup */}
      <SettingsWebhooksAndQrCard onOpenQrBackup={onOpenQrBackup} />

      {/* Watch History Import (Letterboxd / Trakt) & Scrobbling */}
      <SettingsHistoryAndScrobbleCard
        activeProfileId={activeProfileId}
        onImported={onWatchHistoryImported}
      />
      </>
      )}

      {showAppearance && (
      <>
      {/* Mobile Bottom Navigation Bar Customizer */}
      {onChangeMobileNavMiddleTabs && (
        <section className="space-y-4 rounded-xl border border-[#1E293B] bg-[#111622] p-6">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#1E293B] pb-4">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-[#EC4899]/15 text-[#EC4899]">
                <Smartphone size={20} />
              </div>
              <div>
                <h2 className="font-display text-base font-semibold text-[#F1F5F9]">
                  Mobile Bottom Bar Customizer
                </h2>
                <p className="text-xs text-[#94A3B8]">
                  <span className="text-[#F1F5F9]">Home</span> stays pinned on the left and{' '}
                  <span className="text-[#F1F5F9]">More</span> on the right. Choose 1–3 middle shortcuts (Shorts by default).
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => onChangeMobileNavMiddleTabs(['shorts'])}
              className="rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3 py-1.5 text-xs font-medium text-[#CBD5E1] hover:border-[#38BDF8] hover:text-white whitespace-nowrap shrink-0"
            >
              Reset Default (Shorts)
            </button>
          </div>

          <div className="space-y-3">
            <div className="rounded-lg border border-[#1E293B] bg-[#0A0D14]/80 p-3">
              <p className="mb-2 text-[11px] font-medium uppercase tracking-wider text-[#94A3B8]">
                Live Mobile Bar Preview
              </p>
              <div className="flex items-center justify-around gap-1 rounded-xl border border-[#1E293B] bg-[#0A0D14] px-2 py-2 text-[11px] font-semibold">
                <span className="rounded-lg bg-[#2563EB]/20 px-3 py-1.5 text-[#38BDF8]">Home</span>
                {(mobileNavMiddleTabs.length > 0 ? mobileNavMiddleTabs : (['shorts'] as PillarId[])).map((tabId) => {
                  const opt = mobileNavOptions.find((o) => o.id === tabId);
                  return (
                    <span
                      key={tabId}
                      className="rounded-lg border border-[#38BDF8]/40 bg-[#111622] px-3 py-1.5 text-[#F1F5F9]"
                    >
                      {opt?.label || tabId}
                    </span>
                  );
                })}
                <span className="rounded-lg bg-[#111622] px-3 py-1.5 text-[#94A3B8]">More</span>
              </div>
            </div>

            <div>
              <p className="mb-2 text-xs font-medium text-[#94A3B8]">
                Select 1 to 3 Middle Shortcut(s) ({mobileNavMiddleTabs.length}/3 active)
              </p>
              <div className="flex flex-wrap gap-2">
                {mobileNavOptions.map((opt) => {
                  const selected = mobileNavMiddleTabs.includes(opt.id);
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        if (selected) {
                          if (mobileNavMiddleTabs.length <= 1) return;
                          onChangeMobileNavMiddleTabs(mobileNavMiddleTabs.filter((id) => id !== opt.id));
                        } else {
                          const next =
                            mobileNavMiddleTabs.length >= 3
                              ? [...mobileNavMiddleTabs.slice(1), opt.id]
                              : [...mobileNavMiddleTabs, opt.id];
                          onChangeMobileNavMiddleTabs(next);
                        }
                      }}
                      className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                        selected
                          ? 'border-[#38BDF8] bg-[#2563EB]/20 text-white'
                          : 'border-[#1E293B] bg-[#0A0D14] text-[#94A3B8] hover:text-white'
                      }`}
                    >
                      {selected && <Check size={12} className="text-[#38BDF8]" />}
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </section>
      )}

      {/* 4. 24/7 Background Service (Survive SSH Close & Reboots) */}
      <section className="space-y-4 rounded-xl border border-[#1E293B] bg-[#111622] p-6">
        <div className="flex items-center gap-3 border-b border-[#1E293B] pb-4">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-400">
            <Terminal size={20} />
          </div>
          <div>
            <h2 className="font-display text-base font-semibold text-[#F1F5F9]">
              24/7 Background Service (Survives Closing SSH & Reboots)
            </h2>
            <p className="text-xs text-[#94A3B8]">
              Keep OmniGrid running on port <span className="font-mono-data text-[#CBD5E1]">8080</span>{' '}
              after disconnecting SSH. Your config lives outside the repo at{' '}
              <span className="font-mono-data text-[#CBD5E1]">
                {serverConfigPath || '~/.omnigrid/omnigrid-config.json'}
              </span>
              .
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <div className="space-y-2 rounded-lg border border-[#1E293B] bg-[#0A0D14]/80 p-4">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-semibold text-[#F1F5F9]">
                Linux systemd Service (Recommended)
              </p>
              <button
                type="button"
                onClick={() =>
                  handleCopyCommand('systemd', 'sudo PORT=8080 bash scripts/install-service.sh')
                }
                className="inline-flex items-center gap-1 rounded border border-[#1E293B] bg-[#111622] px-2 py-1 text-[11px] text-[#CBD5E1] hover:border-[#2563EB] hover:text-white"
              >
                {copiedCmd === 'systemd' ? <Check size={12} /> : <Copy size={12} />}
                {copiedCmd === 'systemd' ? 'Copied' : 'Copy'}
              </button>
            </div>
            <pre className="overflow-x-auto rounded bg-[#07090F] px-3 py-2 font-mono-data text-[11px] text-[#38BDF8]">
              sudo PORT=8080 bash scripts/install-service.sh
            </pre>
            <p className="text-[11px] text-[#94A3B8]">
              Installs & enables <span className="font-mono-data">omnigrid.service</span> so it
              auto-restarts and stays online after SSH closes or server reboots.
            </p>
          </div>

          <div className="space-y-2 rounded-lg border border-[#1E293B] bg-[#0A0D14]/80 p-4">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-semibold text-[#F1F5F9]">
                {isWindowsHost
                  ? 'Windows Detached Background (PowerShell)'
                  : 'Linux Detached Daemon (No sudo)'}
              </p>
              <button
                type="button"
                onClick={() =>
                  handleCopyCommand(
                    'bg',
                    isWindowsHost
                      ? 'powershell -ExecutionPolicy Bypass -File scripts\\start-background.ps1 -Port 8080'
                      : 'PORT=8080 npm run start:bg'
                  )
                }
                className="inline-flex items-center gap-1 rounded border border-[#1E293B] bg-[#111622] px-2 py-1 text-[11px] text-[#CBD5E1] hover:border-[#2563EB] hover:text-white"
              >
                {copiedCmd === 'bg' ? <Check size={12} /> : <Copy size={12} />}
                {copiedCmd === 'bg' ? 'Copied' : 'Copy'}
              </button>
            </div>
            <pre className="overflow-x-auto rounded bg-[#07090F] px-3 py-2 font-mono-data text-[11px] text-[#38BDF8]">
              {isWindowsHost
                ? 'powershell -ExecutionPolicy Bypass -File scripts\\start-background.ps1 -Port 8080'
                : 'PORT=8080 npm run start:bg'}
            </pre>
            <p className="text-[11px] text-[#94A3B8]">
              {isWindowsHost
                ? 'Starts OmniGrid hidden in the background without an open terminal window.'
                : 'Detaches from SSH TTY immediately. Stop anytime with npm run stop:bg.'}
            </p>
          </div>
        </div>
      </section>

      {/* 5. PWA Installation & Push Notifications */}
      <section className="space-y-4 rounded-xl border border-[#1E293B] bg-[#111622] p-6">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#1E293B] pb-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-[#EC4899]/15 text-[#EC4899]">
              <Bell size={20} />
            </div>
            <div>
              <h2 className="font-display text-base font-semibold text-[#F1F5F9]">
                Mobile PWA Install &amp; Push Notifications
              </h2>
              <p className="text-xs text-[#94A3B8]">
                Install OmniGrid to your phone or desktop home screen and opt in to alerts for new
                media scans, grabs, and Live TV reminders.
              </p>
            </div>
          </div>
          <PWAInstallButton />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <p className="text-sm font-medium text-[#F1F5F9]">
              Enable Alerts &amp; Browser Notifications
            </p>
            <p className="font-mono-data text-xs text-[#94A3B8]">
              Permission status: <span className="text-[#CBD5E1]">{notificationPermission}</span>
            </p>
          </div>
          <div className="flex items-center gap-2.5">
            {onToggleNotifications && (
              <button
                type="button"
                onClick={() => onToggleNotifications(!notificationsEnabled)}
                className={`rounded-lg px-4 py-2 text-xs font-semibold transition-colors ${
                  notificationsEnabled
                    ? 'bg-emerald-600 text-white hover:bg-emerald-500'
                    : 'bg-[#2563EB] text-white hover:bg-[#1D4ED8]'
                }`}
              >
                {notificationsEnabled ? 'Notifications Enabled' : 'Enable Notifications'}
              </button>
            )}
            {onTestNotification && (
              <button
                type="button"
                onClick={onTestNotification}
                className="rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3.5 py-2 text-xs font-medium text-[#F1F5F9] hover:border-[#2563EB]"
              >
                Send Test Alert
              </button>
            )}
          </div>
        </div>
      </section>

      {/* 6. Local Browser Media Files Card */}
      <section className="flex flex-col justify-between gap-4 rounded-xl border border-[#1E293B] bg-[#111622] p-6 sm:flex-row sm:items-center">
        <div className="space-y-1">
          <h2 className="font-display text-base font-semibold text-[#F1F5F9]">
            Browser-Loaded Media Files
          </h2>
          <p className="text-xs text-[#94A3B8]">
            Load `.mp4`, `.mkv`, `.flac`, `.mp3`, `.lrc`, `.vtt`, `.epub`, `.cbz`, `.pdf`, or `.m4b`
            files directly in your browser—saved persistently across restarts. Saved:{' '}
            <span className="font-mono-data text-[#F1F5F9]">{localItemCount}</span> items.
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {localItemCount > 0 && (
            <button
              type="button"
              onClick={onClearLocalFiles}
              className="rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3 py-2 text-xs font-medium text-[#94A3B8] hover:text-white whitespace-nowrap shrink-0"
            >
              Clear Browser Files
            </button>
          )}
          <button
            type="button"
            onClick={onOpenLocalFiles}
            className="inline-flex items-center gap-2 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-4 py-2 text-xs font-medium text-[#F1F5F9] hover:bg-[#161D2D] whitespace-nowrap shrink-0"
          >
            <FolderOpen size={15} />
            Select Media Files
          </button>
        </div>
      </section>

      {/* 7. Webhooks & Mobile QR Pair / Config Backup */}
      <SettingsWebhooksAndQrCard onOpenQrBackup={onOpenQrBackup} />

      {/* 8. Theme, Accent Studio & Theater Experience */}
      <section className="space-y-4 rounded-xl border border-[#1E293B] bg-[#111622] p-6">
        <div className="flex items-center gap-3 border-b border-[#1E293B] pb-4">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-[#8B5CF6]/15 text-[#8B5CF6]">
            <Palette size={20} />
          </div>
          <div>
            <h2 className="font-display text-base font-semibold text-[#F1F5F9]">
              Theme, Accent Studio &amp; Experience Controls
            </h2>
            <p className="text-xs text-[#94A3B8]">
              Customize Obsidian/OLED surface palette, card density, Cinema ambient bias lighting, hover preview clips, and 10-foot TV / gamepad mode.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <p className="mb-2 text-xs font-medium text-[#94A3B8]">Color Theme Preset</p>
            <div className="flex flex-wrap gap-2">
              {(
                [
                  { id: 'cyan', label: 'Obsidian Cyan', swatch: '#06B6D4' },
                  { id: 'oled', label: 'Pitch OLED Black', swatch: '#000000' },
                  { id: 'gold', label: 'Warm Cinema Amber', swatch: '#F59E0B' },
                  { id: 'emerald', label: 'Emerald Studio', swatch: '#10B981' },
                  { id: 'crimson', label: 'Theater Crimson', swatch: '#EF4444' },
                ] as const
              ).map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => onThemePresetChange?.(preset.id)}
                  className={`inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-xs font-medium ${
                    themePreset === preset.id
                      ? 'border-[#38BDF8] bg-[#2563EB]/20 text-white'
                      : 'border-[#1E293B] bg-[#0A0D14] text-[#94A3B8] hover:text-white'
                  }`}
                >
                  <span
                    className="h-3 w-3 rounded-full border border-white/30"
                    style={{ backgroundColor: preset.swatch }}
                  />
                  {preset.label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <p className="mb-2 text-xs font-medium text-[#94A3B8]">Grid Card Density</p>
            <div className="flex flex-wrap gap-2">
              {(['compact', 'balanced', 'cozy'] as const).map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => onUiDensityChange?.(d)}
                  className={`rounded-lg border px-3.5 py-1.5 text-xs font-medium capitalize ${
                    uiDensity === d
                      ? 'border-[#38BDF8] bg-[#2563EB]/20 text-white'
                      : 'border-[#1E293B] bg-[#0A0D14] text-[#94A3B8] hover:text-white'
                  }`}
                >
                  {d}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4 pt-1">
          <label className="flex items-center justify-between gap-2 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3.5 py-2.5 text-xs text-[#F1F5F9]">
            <span className="inline-flex items-center gap-1.5">
              <Sparkles size={13} className="text-[#38BDF8]" />
              Ambient Bias Lighting
            </span>
            <input
              type="checkbox"
              checked={biasLighting}
              onChange={(e) => onToggleBiasLighting?.(e.target.checked)}
              className="h-4 w-4 accent-[#2563EB]"
            />
          </label>

          <label className="flex items-center justify-between gap-2 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3.5 py-2.5 text-xs text-[#F1F5F9]">
            <span className="inline-flex items-center gap-1.5">
              <Film size={13} className="text-[#EC4899]" />
              Hover Motion Clips
            </span>
            <input
              type="checkbox"
              checked={hoverPreviews}
              onChange={(e) => onToggleHoverPreviews?.(e.target.checked)}
              className="h-4 w-4 accent-[#2563EB]"
            />
          </label>

          <label className="flex items-center justify-between gap-2 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3.5 py-2.5 text-xs text-[#F1F5F9]">
            <span className="inline-flex items-center gap-1.5">
              <Gamepad2 size={13} className="text-[#10B981]" />
              10-Foot TV D-Pad Mode
            </span>
            <input
              type="checkbox"
              checked={tvMode}
              onChange={(e) => onToggleTvMode?.(e.target.checked)}
              className="h-4 w-4 accent-[#2563EB]"
            />
          </label>

          <div className="flex items-center justify-between gap-2 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3.5 py-2 text-xs text-[#F1F5F9]">
            <span>Idle Screensaver</span>
            <select
              value={screensaverMinutes}
              onChange={(e) => onScreensaverMinutesChange?.(Number(e.target.value))}
              className="rounded border border-[#1E293B] bg-[#111622] px-2 py-1 font-mono-data text-xs text-white"
            >
              <option value={0}>Manual only</option>
              <option value={2}>After 2m</option>
              <option value={5}>After 5m</option>
              <option value={10}>After 10m</option>
              <option value={20}>After 20m</option>
            </select>
          </div>
        </div>
      </section>

      {/* 10. Updates (Full Release & Nightly) & Install Instructions */}
      <UpdateAndInstallCard />
      </>
      )}

      {/* Interactive Server Folder Browser Modal */}
      {browsingTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-label="Browse Server Directory"
        >
          <div className="flex max-h-[82vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-[#1E293B] bg-[#0B0F18] shadow-2xl">
            <div className="flex items-center justify-between border-b border-[#1E293B] px-5 py-4">
              <div>
                <h3 className="font-display text-base font-bold text-[#F1F5F9]">
                  Select Server Directory
                </h3>
                <p className="text-xs text-[#94A3B8]">
                  {browsingTarget.mode === 'builtin'
                    ? `${DIRECTORY_FIELDS.find((f) => f.key === browsingTarget.key)?.label} · Folder #${browsingTarget.index + 1}`
                    : browsingTarget.mode === 'custom'
                      ? `${customLibrariesDraft[browsingTarget.customIndex]?.name || 'Custom Library'} · Folder #${browsingTarget.dirIndex + 1}`
                      : 'Root Directory for Auto-Detect Scan'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setBrowsingTarget(null)}
                aria-label="Close Folder Browser"
                className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#1E293B] bg-[#111622] text-[#94A3B8] hover:text-white"
              >
                <X size={16} />
              </button>
            </div>

            {/* Quick Roots + Current Path */}
            <div className="space-y-3 border-b border-[#1E293B] bg-[#111622]/70 px-5 py-3">
              {browseData?.roots && browseData.roots.length > 0 && (
                <div className="flex flex-wrap items-center gap-2">
                  {browseData.roots.map((root) => (
                    <button
                      key={root.path}
                      type="button"
                      onClick={() => navigateBrowserTo(root.path)}
                      className="rounded-md border border-[#1E293B] bg-[#0A0D14] px-2.5 py-1 font-mono-data text-xs text-[#CBD5E1] hover:border-[#2563EB] hover:text-white"
                    >
                      {root.label}
                    </button>
                  ))}
                  {browseData.parentDir && (
                    <button
                      type="button"
                      onClick={() => navigateBrowserTo(browseData.parentDir!)}
                      className="inline-flex items-center gap-1 rounded-md border border-[#1E293B] bg-[#0A0D14] px-2.5 py-1 text-xs font-medium text-[#38BDF8] hover:border-[#38BDF8]"
                    >
                      <ArrowUp size={12} />
                      Up
                    </button>
                  )}
                </div>
              )}

              <div className="truncate rounded-lg border border-[#1E293B] bg-[#07090F] px-3 py-2 font-mono-data text-xs text-[#F1F5F9]">
                {browseData?.currentDir || 'Loading...'}
              </div>

              {browseError && <p className="text-xs text-red-400">{browseError}</p>}
            </div>

            {/* Directory Listing */}
            <div className="flex-1 overflow-y-auto p-3">
              {browseLoading ? (
                <div className="flex items-center justify-center py-12 text-xs text-[#94A3B8]">
                  <RefreshCw size={16} className="mr-2 animate-spin" />
                  Reading server folders...
                </div>
              ) : !browseData || browseData.directories.length === 0 ? (
                <p className="py-10 text-center text-xs text-[#94A3B8]">
                  No visible subfolders inside this directory.
                </p>
              ) : (
                <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                  {browseData.directories.map((dir) => (
                    <button
                      key={dir.path}
                      type="button"
                      onClick={() => navigateBrowserTo(dir.path)}
                      className="flex items-center gap-2.5 rounded-lg border border-transparent px-3 py-2 text-left text-xs text-[#F1F5F9] hover:border-[#1E293B] hover:bg-[#111622]"
                    >
                      <Folder size={15} className="shrink-0 text-[#38BDF8]" />
                      <span className="truncate">{dir.name}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Modal Footer */}
            <div className="flex items-center justify-end gap-2.5 border-t border-[#1E293B] px-5 py-3.5">
              <button
                type="button"
                onClick={() => setBrowsingTarget(null)}
                className="rounded-lg border border-[#1E293B] bg-[#111622] px-4 py-2 text-xs font-medium text-[#94A3B8] hover:text-white"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!browseData?.currentDir}
                onClick={() => {
                  if (browseData?.currentDir && browsingTarget) {
                    if (browsingTarget.mode === 'builtin') {
                      const currentDirs = getDraftDirs(
                        serverDraft,
                        browsingTarget.key,
                        browsingTarget.multiKey
                      );
                      const nextDirs = [...currentDirs];
                      nextDirs[browsingTarget.index] = browseData.currentDir;
                      updateFolderList(browsingTarget.key, browsingTarget.multiKey, nextDirs);
                    } else if (browsingTarget.mode === 'custom') {
                      updateCustomLibraries((list) =>
                        list.map((row, idx) => {
                          if (idx !== browsingTarget.customIndex) return row;
                          const nextDirs = [...(row.dirs || [])];
                          nextDirs[browsingTarget.dirIndex] = browseData.currentDir;
                          return { ...row, dirs: nextDirs };
                        })
                      );
                    } else if (browsingTarget.mode === 'discoverRoot') {
                      setDiscoverRootPath(browseData.currentDir);
                      void handleAutoDetectLibraries(browseData.currentDir);
                    }
                  }
                  setBrowsingTarget(null);
                }}
                className="rounded-lg bg-[#2563EB] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1D4ED8] disabled:opacity-50"
              >
                {browsingTarget.mode === 'discoverRoot' ? 'Scan This Folder' : 'Select This Folder'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

const SettingsWebhooksAndQrCard: React.FC<{ onOpenQrBackup?: () => void }> = ({ onOpenQrBackup }) => {
  const [webhook, setWebhook] = useState<WebhookConfig | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    fetchWebhookConfig().then(setWebhook).catch(() => {});
  }, []);

  return (
    <section className="space-y-4 rounded-xl border border-[#1E293B] bg-[#111622] p-6">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#1E293B] pb-4">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-[#38BDF8]/15 text-[#38BDF8]">
            <Webhook size={20} />
          </div>
          <div>
            <h2 className="font-display text-base font-semibold text-[#F1F5F9]">
              Webhook Alerts &amp; Device Pairing
            </h2>
            <p className="text-xs text-[#94A3B8]">
              Send Discord / Slack / custom webhook notifications for DVR &amp; grab completions, or export server backup JSON.
            </p>
          </div>
        </div>
        {onOpenQrBackup && (
          <button
            type="button"
            onClick={onOpenQrBackup}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3.5 py-2 text-xs font-medium text-[#38BDF8] hover:border-[#38BDF8]"
          >
            <QrCode size={14} /> Open QR Connect &amp; Backup
          </button>
        )}
      </div>

      {webhook && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-2 text-xs font-medium text-[#F1F5F9]">
              <input
                type="checkbox"
                checked={webhook.enabled}
                onChange={(e) => setWebhook({ ...webhook, enabled: e.target.checked })}
                className="h-4 w-4 accent-[#2563EB]"
              />
              Enable Webhook
            </label>
            <input
              type="url"
              value={webhook.url}
              onChange={(e) => setWebhook({ ...webhook, url: e.target.value })}
              placeholder="https://discord.com/api/webhooks/..."
              className="h-9 min-w-[240px] flex-1 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3 font-mono-data text-xs text-[#F1F5F9]"
            />
            <button
              type="button"
              disabled={saving}
              onClick={async () => {
                setSaving(true);
                setStatusMsg(null);
                try {
                  const saved = await saveWebhookConfig(webhook);
                  setWebhook(saved);
                  setStatusMsg('Webhook configuration saved.');
                } catch (err) {
                  setStatusMsg(err instanceof Error ? err.message : 'Failed to save webhook.');
                } finally {
                  setSaving(false);
                }
              }}
              className="h-9 rounded-lg bg-[#2563EB] px-4 text-xs font-semibold text-white hover:bg-[#1D4ED8] disabled:opacity-50"
            >
              Save Webhook
            </button>
            <button
              type="button"
              onClick={async () => {
                setStatusMsg(null);
                try {
                  const res = await testWebhookConfig();
                  setWebhook(res);
                  setStatusMsg(res.lastError ? `Webhook error: ${res.lastError}` : 'Test webhook dispatched.');
                } catch (err) {
                  setStatusMsg(err instanceof Error ? err.message : 'Test failed.');
                }
              }}
              className="h-9 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3 text-xs font-medium text-[#CBD5E1] hover:border-[#38BDF8]"
            >
              Test Dispatch
            </button>
          </div>
          {statusMsg && <p className="text-xs text-cyan-300">{statusMsg}</p>}
        </div>
      )}
    </section>
  );
};

const SettingsHistoryAndScrobbleCard: React.FC<{
  activeProfileId: string;
  onImported?: () => void;
}> = ({ activeProfileId, onImported }) => {
  const [scrobble, setScrobble] = useState<ScrobbleConfig | null>(null);
  const [importText, setImportText] = useState('');
  const [importing, setImporting] = useState(false);
  const [importResult, setImportResult] = useState<HistoryImportResult | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  useEffect(() => {
    fetchScrobbleConfig().then(setScrobble).catch(() => {});
  }, []);

  const handleImport = async (raw: string) => {
    if (!raw.trim()) return;
    setImporting(true);
    setStatusMsg(null);
    try {
      const res = await importWatchHistory(raw, activeProfileId);
      setImportResult(res);
      setStatusMsg(
        `Imported ${res.matchedCount} matched items (${res.totalParsed} rows scanned; ${res.watchlistAddedCount} added to watchlist).`
      );
      onImported?.();
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Watch history import failed.');
    } finally {
      setImporting(false);
    }
  };

  return (
    <section className="space-y-4 rounded-xl border border-[#1E293B] bg-[#111622] p-6">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#1E293B] pb-4">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-[#F59E0B]/15 text-[#F59E0B]">
            <History size={20} />
          </div>
          <div>
            <h2 className="font-display text-base font-semibold text-[#F1F5F9]">
              Watch History Import (Letterboxd CSV / Trakt JSON) &amp; Scrobbling
            </h2>
            <p className="text-xs text-[#94A3B8]">
              Upload or paste your Letterboxd `watched.csv`/`diary.csv` or Trakt history export to mark matching movies &amp; shows watched on this profile.
            </p>
          </div>
        </div>
        <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3.5 py-2 text-xs font-medium text-[#38BDF8] hover:border-[#38BDF8]">
          <Upload size={14} />
          Upload CSV / JSON
          <input
            type="file"
            accept=".csv,.json,.txt"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (!f) return;
              const reader = new FileReader();
              reader.onload = () => {
                if (typeof reader.result === 'string') {
                  setImportText(reader.result);
                  void handleImport(reader.result);
                }
              };
              reader.readAsText(f);
              e.target.value = '';
            }}
          />
        </label>
      </div>

      <div className="space-y-3">
        <textarea
          rows={3}
          value={importText}
          onChange={(e) => setImportText(e.target.value)}
          placeholder='Paste Letterboxd CSV ("Date,Name,Year,...") or Trakt JSON export here...'
          className="w-full rounded-lg border border-[#1E293B] bg-[#0A0D14] p-3 font-mono-data text-xs text-white placeholder:text-[#64748B]"
        />
        <div className="flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            disabled={importing || !importText.trim()}
            onClick={() => handleImport(importText)}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2563EB] px-4 text-xs font-semibold text-white hover:bg-[#1D4ED8] disabled:opacity-50"
          >
            {importing ? 'Importing...' : 'Match & Import Watch History'}
          </button>

          {scrobble && (
            <div className="flex flex-wrap items-center gap-2.5 text-xs">
              <label className="flex items-center gap-1.5 text-[#F1F5F9]">
                <input
                  type="checkbox"
                  checked={scrobble.enabled}
                  onChange={async (e) => {
                    const next = await saveScrobbleConfig({ enabled: e.target.checked });
                    setScrobble(next);
                  }}
                  className="accent-[#2563EB]"
                />
                Auto-Mark Complete at
              </label>
              <input
                type="number"
                min={50}
                max={99}
                value={scrobble.autoMarkCompleteAtPercent}
                onChange={(e) =>
                  setScrobble({ ...scrobble, autoMarkCompleteAtPercent: Number(e.target.value) || 90 })
                }
                className="h-8 w-16 rounded border border-[#1E293B] bg-[#0A0D14] px-2 font-mono-data text-xs text-white"
              />
              <span className="text-[#94A3B8]">%</span>
              <input
                type="text"
                value={scrobble.traktUsername}
                onChange={(e) => setScrobble({ ...scrobble, traktUsername: e.target.value })}
                placeholder="Trakt handle"
                className="h-8 w-32 rounded border border-[#1E293B] bg-[#0A0D14] px-2 text-xs text-white"
              />
              <button
                type="button"
                onClick={async () => {
                  const next = await saveScrobbleConfig(scrobble);
                  setScrobble(next);
                  setStatusMsg('Scrobble settings saved.');
                }}
                className="h-8 rounded border border-[#1E293B] bg-[#0A0D14] px-2.5 text-xs text-[#38BDF8] hover:border-[#38BDF8]"
              >
                Save
              </button>
            </div>
          )}
        </div>

        {statusMsg && <p className="text-xs text-emerald-300">{statusMsg}</p>}
        {importResult && importResult.matchedTitles.length > 0 && (
          <p className="text-[11px] text-[#94A3B8]">
            Matched sample: {importResult.matchedTitles.slice(0, 6).join(', ')}
          </p>
        )}
      </div>
    </section>
  );
};
