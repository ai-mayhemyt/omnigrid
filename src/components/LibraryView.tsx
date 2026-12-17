import React, { useEffect, useState } from 'react';
import {
  ArrowLeftRight,
  BookMarked,
  BookOpen,
  Check,
  ChevronLeft,
  ChevronRight,
  Columns2,
  Crop,
  Download,
  ExternalLink,
  FolderOpen,
  HardDriveDownload,
  Headphones,
  Image as ImageIcon,
  LayoutGrid,
  List,
  Minus,
  Moon,
  Pause,
  Play,
  Plus,
  Printer,
  RefreshCw,
  ScrollText,
  Search,
  Shuffle,
  Sparkles,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  AniListMediaMatch,
  BridgeSettings,
  CbzPageEntry,
  EpubChapter,
  MediaItem,
  PlaybackProgress,
  ReadingProgress,
} from '../types/omnigrid';
import {
  buildCbzPageImageUrl,
  fetchCbzPages,
  fetchEpubChapters,
  searchAniList,
} from '../services/bridge';
import { lookupDictionaryWord } from '../services/bridge-mega';
import { formatBytes, formatDuration } from '../utils/format';
import { parseLocalCbz, parseLocalEpub } from '../utils/localMedia';
import { MediaArtwork } from './MediaArtwork';

interface LibraryViewProps {
  initialFilter?: 'all' | 'ebooks' | 'comics' | 'audiobooks';
  books: MediaItem[];
  audiobooks: MediaItem[];
  bridgeSettings: BridgeSettings;
  activeAudiobook: MediaItem | null;
  isPlaying: boolean;
  progressMap: Record<string, PlaybackProgress>;
  readingProgressMap: Record<string, ReadingProgress>;
  onPlayAudiobook: (book: MediaItem) => void;
  onTogglePlay: () => void;
  onSaveReadingProgress: (progress: ReadingProgress) => void;
  onOpenLocalFiles: () => void;
  externalOpenBook: MediaItem | null;
  onClearExternalOpenBook: () => void;
  isOfflinePinned?: (id: string) => boolean;
  offlineDownloadingIds?: Set<string>;
  onToggleOffline?: (item: MediaItem) => void;
}

type ReaderTheme = 'obsidian' | 'sepia' | 'paper' | 'oled';

interface EpubNoteEntry {
  id: string;
  chapterIndex: number;
  chapterTitle: string;
  excerpt: string;
  note: string;
  createdAt: number;
}

const EPUB_NOTES_KEY = 'omnigrid_epub_notes_v1';

export const LibraryView: React.FC<LibraryViewProps> = React.memo(({
  initialFilter = 'all',
  books,
  audiobooks,
  bridgeSettings,
  activeAudiobook,
  isPlaying,
  progressMap,
  readingProgressMap,
  onPlayAudiobook,
  onTogglePlay,
  onSaveReadingProgress,
  onOpenLocalFiles,
  externalOpenBook,
  onClearExternalOpenBook,
  isOfflinePinned,
  offlineDownloadingIds,
  onToggleOffline,
}) => {
  const [filter, setFilter] = useState<'all' | 'ebooks' | 'comics' | 'audiobooks'>(initialFilter);
  const [readStatusFilter, setReadStatusFilter] = useState<'all' | 'reading' | 'unstarted'>('all');
  const [sortBy, setSortBy] = useState<'default' | 'title' | 'recent' | 'size'>('default');
  const [search, setSearch] = useState('');
  const [visibleCount, setVisibleCount] = useState(60);

  useEffect(() => {
    setFilter(initialFilter);
  }, [initialFilter]);

  useEffect(() => {
    setVisibleCount(60);
  }, [filter, readStatusFilter, sortBy, search]);

  // Reader modal states
  const [activeEpub, setActiveEpub] = useState<MediaItem | null>(null);
  const [epubChapters, setEpubChapters] = useState<EpubChapter[]>([]);
  const [epubChapterIdx, setEpubChapterIdx] = useState(0);
  const [epubLoading, setEpubLoading] = useState(false);
  const [epubError, setEpubError] = useState<string | null>(null);
  const [epubTheme, setEpubTheme] = useState<ReaderTheme>('obsidian');
  const [epubFontSize, setEpubFontSize] = useState(17);
  const [epubLineHeight, setEpubLineHeight] = useState<1.55 | 1.75 | 2.0>(1.75);
  const [epubWidth, setEpubWidth] = useState<'narrow' | 'normal' | 'wide'>('normal');
  const [epubSerif, setEpubSerif] = useState(true);
  const [showToc, setShowToc] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 768 : true
  );
  const [showEpubSearch, setShowEpubSearch] = useState(false);
  const [epubSearchQuery, setEpubSearchQuery] = useState('');
  const [showNotesPanel, setShowNotesPanel] = useState(false);
  const [noteInput, setNoteInput] = useState('');
  const [selectedHighlightExcerpt, setSelectedHighlightExcerpt] = useState('');
  const [epubNotesMap, setEpubNotesMap] = useState<Record<string, EpubNoteEntry[]>>(() => {
    try {
      const raw = localStorage.getItem(EPUB_NOTES_KEY);
      return raw ? (JSON.parse(raw) as Record<string, EpubNoteEntry[]>) : {};
    } catch {
      return {};
    }
  });

  const [activeCbz, setActiveCbz] = useState<MediaItem | null>(null);
  const [cbzPages, setCbzPages] = useState<CbzPageEntry[]>([]);
  const [cbzPageIdx, setCbzPageIdx] = useState(0);
  const [cbzLoading, setCbzLoading] = useState(false);
  const [cbzError, setCbzError] = useState<string | null>(null);
  const [cbzFitMode, setCbzFitMode] = useState<'height' | 'width'>('height');
  const [cbzRtl, setCbzRtl] = useState(false);
  const [cbzDoublePage, setCbzDoublePage] = useState(false);
  const [cbzWebtoonMode, setCbzWebtoonMode] = useState(false);
  const [cbzAutoTrim, setCbzAutoTrim] = useState(false);
  const [cbzAutoFlipSec, setCbzAutoFlipSec] = useState<0 | 5 | 10>(0);
  const [cbzZoomPct, setCbzZoomPct] = useState(100);
  const [showCbzPageGrid, setShowCbzPageGrid] = useState(false);
  const [cbzPageJumpInput, setCbzPageJumpInput] = useState('');
  const [showAniListDrawer, setShowAniListDrawer] = useState(false);
  const [anilistQuery, setAnilistQuery] = useState('');
  const [anilistMatches, setAnilistMatches] = useState<AniListMediaMatch[]>([]);
  const [searchingAniList, setSearchingAniList] = useState(false);
  const [selectedAniList, setSelectedAniList] = useState<AniListMediaMatch | null>(null);

  // EPUB Read-Aloud (TTS) & Dictionary Lookup state
  const [ttsPlaying, setTtsPlaying] = useState(false);
  const [ttsBlockIdx, setTtsBlockIdx] = useState<number | null>(null);
  const [ttsRate, setTtsRate] = useState(1.0);
  const [ttsVoices, setTtsVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [ttsVoiceUri, setTtsVoiceUri] = useState('');
  const [showDictDrawer, setShowDictDrawer] = useState(false);
  const [dictQuery, setDictQuery] = useState('');
  const [dictLoading, setDictLoading] = useState(false);
  const [dictError, setDictError] = useState<string | null>(null);
  const [dictResult, setDictResult] = useState<{
    word: string;
    phonetic: string;
    meanings: Array<{ partOfSpeech: string; definitions: Array<{ definition?: string; example?: string }> }>;
  } | null>(null);

  const [activePdf, setActivePdf] = useState<MediaItem | null>(null);
  const [pdfNightInvert, setPdfNightInvert] = useState(false);
  const pdfIframeRef = React.useRef<HTMLIFrameElement | null>(null);

  const openBookItem = async (item: MediaItem) => {
    const ext = item.extension.toLowerCase().replace('.', '');
    if (ext === 'epub') {
      setActiveEpub(item);
      setEpubLoading(true);
      setEpubError(null);
      setEpubChapters([]);
      setShowEpubSearch(false);
      setEpubSearchQuery('');
      const saved = readingProgressMap[item.id];
      setEpubChapterIdx(saved?.chapterIndex || 0);
      try {
        if (item.isLocal && item.localFile) {
          const chapters = await parseLocalEpub(item.localFile);
          setEpubChapters(chapters);
        } else {
          const res = await fetchEpubChapters(bridgeSettings, item);
          setEpubChapters(res.chapters || []);
        }
      } catch (err) {
        setEpubError(err instanceof Error ? err.message : 'Unable to parse EPUB chapters.');
      } finally {
        setEpubLoading(false);
      }
    } else if (ext === 'cbz') {
      setActiveCbz(item);
      setCbzLoading(true);
      setCbzError(null);
      setCbzPages([]);
      setCbzZoomPct(100);
      setShowCbzPageGrid(false);
      setCbzPageJumpInput('');
      const saved = readingProgressMap[item.id];
      setCbzPageIdx(saved?.pageIndex || 0);
      try {
        if (item.isLocal && item.localFile) {
          const pages = await parseLocalCbz(item.localFile);
          setCbzPages(pages);
        } else {
          const res = await fetchCbzPages(bridgeSettings, item);
          setCbzPages(res.pages || []);
        }
      } catch (err) {
        setCbzError(err instanceof Error ? err.message : 'Unable to load CBZ comic pages.');
      } finally {
        setCbzLoading(false);
      }
    } else if (ext === 'pdf') {
      setActivePdf(item);
    } else {
      // Fallback for .cbr, .mobi, .azw3: open download or direct URL
      setActivePdf(item);
    }
  };

  useEffect(() => {
    if (externalOpenBook) {
      openBookItem(externalOpenBook);
      onClearExternalOpenBook();
    }
  }, [externalOpenBook]);

  // Persist EPUB chapter progress & load speech voices
  useEffect(() => {
    if (!activeEpub || epubChapters.length === 0) return;
    onSaveReadingProgress({
      itemId: activeEpub.id,
      chapterIndex: epubChapterIdx,
      updatedAt: Date.now(),
    });
  }, [activeEpub?.id, epubChapterIdx, epubChapters.length]);

  useEffect(() => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    const loadVoices = () => {
      const list = window.speechSynthesis.getVoices();
      if (list.length > 0) {
        setTtsVoices(list);
        if (!ttsVoiceUri) {
          const eng = list.find((v) => v.lang.startsWith('en')) || list[0];
          if (eng) setTtsVoiceUri(eng.voiceURI);
        }
      }
    };
    loadVoices();
    window.speechSynthesis.onvoiceschanged = loadVoices;
    return () => {
      window.speechSynthesis.cancel();
    };
  }, []);

  const stopTts = () => {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    setTtsPlaying(false);
    setTtsBlockIdx(null);
  };

  const speakChapterBlock = (idx: number, rateOverride?: number) => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    const blocks = currentChapter?.blocks || [];
    if (idx < 0 || idx >= blocks.length) {
      stopTts();
      return;
    }
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(blocks[idx].text);
    utterance.rate = rateOverride ?? ttsRate;
    const chosenVoice = ttsVoices.find((v) => v.voiceURI === ttsVoiceUri);
    if (chosenVoice) utterance.voice = chosenVoice;
    utterance.onend = () => {
      speakChapterBlock(idx + 1, rateOverride ?? ttsRate);
    };
    utterance.onerror = () => {
      setTtsPlaying(false);
    };
    setTtsBlockIdx(idx);
    setTtsPlaying(true);
    window.speechSynthesis.speak(utterance);
  };

  const handleLookupWord = async (raw: string) => {
    const clean = raw.replace(/[^a-zA-Z'-]/g, '').trim().toLowerCase();
    if (!clean) return;
    setDictQuery(clean);
    setShowDictDrawer(true);
    setDictLoading(true);
    setDictError(null);
    try {
      const res = await lookupDictionaryWord(clean);
      setDictResult(res);
    } catch (err) {
      setDictResult(null);
      setDictError(err instanceof Error ? err.message : 'Definition unavailable.');
    } finally {
      setDictLoading(false);
    }
  };

  useEffect(() => {
    stopTts();
  }, [activeEpub?.id, epubChapterIdx]);

  const cbzStep = cbzDoublePage ? 2 : 1;

  const advanceCbz = (dir: 1 | -1) => {
    setCbzPageIdx((p) => {
      const next = p + dir * cbzStep;
      return Math.min(Math.max(0, cbzPages.length - 1), Math.max(0, next));
    });
  };

  // Persist CBZ page progress & bind keyboard arrows (respecting RTL manga reading order)
  useEffect(() => {
    if (!activeCbz) return;
    if (cbzPages.length > 0) {
      onSaveReadingProgress({
        itemId: activeCbz.id,
        pageIndex: cbzPageIdx,
        updatedAt: Date.now(),
      });
    }
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      if (e.key === 'Escape') {
        setActiveCbz(null);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        advanceCbz(cbzRtl ? -1 : 1);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        advanceCbz(cbzRtl ? 1 : -1);
      } else if (e.key === 'PageDown' || e.key === ' ') {
        e.preventDefault();
        advanceCbz(1);
      } else if (e.key === 'PageUp') {
        e.preventDefault();
        advanceCbz(-1);
      } else if (e.key === 'Home') {
        e.preventDefault();
        setCbzPageIdx(0);
      } else if (e.key === 'End') {
        e.preventDefault();
        setCbzPageIdx(Math.max(0, cbzPages.length - 1));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeCbz, cbzPageIdx, cbzPages.length, cbzRtl, cbzDoublePage]);

  useEffect(() => {
    if (!activeCbz || cbzAutoFlipSec <= 0 || cbzPages.length === 0 || cbzWebtoonMode) return;
    const timer = window.setInterval(() => {
      setCbzPageIdx((p) => {
        const next = p + cbzStep;
        if (next >= cbzPages.length) {
          setCbzAutoFlipSec(0);
          return p;
        }
        return next;
      });
    }, cbzAutoFlipSec * 1000);
    return () => window.clearInterval(timer);
  }, [activeCbz?.id, cbzAutoFlipSec, cbzPages.length, cbzStep, cbzWebtoonMode]);

  const combined = [...books, ...audiobooks].filter((item) => {
    const ext = item.extension.toLowerCase().replace('.', '');
    if (filter === 'ebooks') return ['epub', 'pdf', 'mobi', 'azw3'].includes(ext);
    if (filter === 'comics') return ['cbz', 'cbr'].includes(ext);
    if (filter === 'audiobooks') return item.kind === 'audiobook' || ext === 'm4b';
    return true;
  });

  const filtered = combined
    .filter((item) => {
      if (readStatusFilter !== 'all') {
        const audioStarted = (progressMap[item.id]?.positionSec || 0) > 5;
        const readStarted =
          readingProgressMap[item.id]?.chapterIndex !== undefined ||
          readingProgressMap[item.id]?.pageIndex !== undefined;
        const started = audioStarted || readStarted;
        if (readStatusFilter === 'reading' && !started) return false;
        if (readStatusFilter === 'unstarted' && started) return false;
      }
      const q = search.trim().toLowerCase();
      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        (item.artist || '').toLowerCase().includes(q) ||
        item.filename.toLowerCase().includes(q)
      );
    })
    .sort((a, b) => {
      if (sortBy === 'title') {
        return a.title.localeCompare(b.title, undefined, { numeric: true, sensitivity: 'base' });
      }
      if (sortBy === 'recent') {
        return (Date.parse(b.modifiedAt) || 0) - (Date.parse(a.modifiedAt) || 0);
      }
      if (sortBy === 'size') {
        return (b.sizeBytes || 0) - (a.sizeBytes || 0);
      }
      return 0;
    });

  const currentChapter = epubChapters[epubChapterIdx];
  const currentCbzEntry = cbzPages[cbzPageIdx];
  const nextCbzEntry = cbzDoublePage && cbzPageIdx + 1 < cbzPages.length ? cbzPages[cbzPageIdx + 1] : null;
  const currentCbzSrc = activeCbz
    ? currentCbzEntry?.objectUrl || buildCbzPageImageUrl(bridgeSettings, activeCbz, cbzPageIdx)
    : '';
  const nextCbzSrc =
    activeCbz && nextCbzEntry
      ? nextCbzEntry.objectUrl || buildCbzPageImageUrl(bridgeSettings, activeCbz, cbzPageIdx + 1)
      : '';

  const themeClasses: Record<ReaderTheme, string> = {
    obsidian: 'bg-[#0A0D14] text-[#E2E8F0]',
    sepia: 'bg-[#F4ECD8] text-[#3B2F21]',
    paper: 'bg-[#FFFFFF] text-[#111827]',
    oled: 'bg-black text-[#E5E7EB]',
  };

  const widthClasses: Record<'narrow' | 'normal' | 'wide', string> = {
    narrow: 'max-w-xl',
    normal: 'max-w-2xl',
    wide: 'max-w-4xl',
  };

  const activeBookNotes = activeEpub ? epubNotesMap[activeEpub.id] || [] : [];

  const epubReadingStats = React.useMemo(() => {
    if (epubChapters.length === 0) {
      return { totalWords: 0, remainingWords: 0, progressPct: 0, remainingMin: 0 };
    }
    const chapterWords = epubChapters.map((ch) =>
      ch.blocks.reduce(
        (sum, b) => sum + (b.text ? b.text.trim().split(/\s+/).filter(Boolean).length : 0),
        0
      )
    );
    const totalWords = chapterWords.reduce((a, b) => a + b, 0);
    const completedWords = chapterWords
      .slice(0, epubChapterIdx)
      .reduce((a, b) => a + b, 0);
    const currentWords = chapterWords[epubChapterIdx] || 0;
    const remainingWords = Math.max(0, totalWords - completedWords);
    const progressPct =
      totalWords > 0
        ? Math.min(100, Math.round(((completedWords + currentWords * 0.5) / totalWords) * 100))
        : Math.round(((epubChapterIdx + 1) / epubChapters.length) * 100);
    const remainingMin = Math.max(1, Math.round(remainingWords / 220));
    return { totalWords, remainingWords, progressPct, remainingMin };
  }, [epubChapters, epubChapterIdx]);

  const epubSearchMatches = React.useMemo(() => {
    const q = epubSearchQuery.trim().toLowerCase();
    if (q.length < 2 || epubChapters.length === 0) return [];
    const matches: Array<{
      chapterIndex: number;
      chapterTitle: string;
      blockIndex: number;
      snippet: string;
    }> = [];
    for (let cIdx = 0; cIdx < epubChapters.length; cIdx += 1) {
      const ch = epubChapters[cIdx];
      for (let bIdx = 0; bIdx < ch.blocks.length; bIdx += 1) {
        const txt = ch.blocks[bIdx].text || '';
        const hitPos = txt.toLowerCase().indexOf(q);
        if (hitPos >= 0) {
          const start = Math.max(0, hitPos - 36);
          const end = Math.min(txt.length, hitPos + q.length + 64);
          const snippet = `${start > 0 ? '...' : ''}${txt.slice(start, end)}${end < txt.length ? '...' : ''}`;
          matches.push({
            chapterIndex: cIdx,
            chapterTitle: ch.title || `Chapter ${cIdx + 1}`,
            blockIndex: bIdx,
            snippet,
          });
          if (matches.length >= 60) return matches;
        }
      }
    }
    return matches;
  }, [epubChapters, epubSearchQuery]);

  const renderHighlightedText = (text: string, query: string): React.ReactNode => {
    const clean = query.trim();
    if (clean.length < 2) return text;
    const lower = text.toLowerCase();
    const target = clean.toLowerCase();
    const parts: React.ReactNode[] = [];
    let cursor = 0;
    let matchIdx = lower.indexOf(target, cursor);
    let keyCounter = 0;
    while (matchIdx >= 0) {
      if (matchIdx > cursor) {
        parts.push(text.slice(cursor, matchIdx));
      }
      parts.push(
        <mark
          key={`hl_${keyCounter++}`}
          className="rounded bg-[#F59E0B]/35 px-0.5 text-inherit ring-1 ring-[#F59E0B]/50"
        >
          {text.slice(matchIdx, matchIdx + clean.length)}
        </mark>
      );
      cursor = matchIdx + clean.length;
      matchIdx = lower.indexOf(target, cursor);
    }
    if (cursor < text.length) parts.push(text.slice(cursor));
    return parts.length > 0 ? parts : text;
  };

  const saveEpubNote = (excerpt: string, note: string) => {
    if (!activeEpub || (!excerpt.trim() && !note.trim())) return;
    const entry: EpubNoteEntry = {
      id: `note_${Date.now()}`,
      chapterIndex: epubChapterIdx,
      chapterTitle: currentChapter?.title || `Chapter ${epubChapterIdx + 1}`,
      excerpt: excerpt.trim().slice(0, 220),
      note: note.trim(),
      createdAt: Date.now(),
    };
    const next = {
      ...epubNotesMap,
      [activeEpub.id]: [entry, ...(epubNotesMap[activeEpub.id] || [])],
    };
    setEpubNotesMap(next);
    try {
      localStorage.setItem(EPUB_NOTES_KEY, JSON.stringify(next));
    } catch {
      // ignore storage errors
    }
    setNoteInput('');
    setSelectedHighlightExcerpt('');
  };

  const deleteEpubNote = (noteId: string) => {
    if (!activeEpub) return;
    const next = {
      ...epubNotesMap,
      [activeEpub.id]: (epubNotesMap[activeEpub.id] || []).filter((n) => n.id !== noteId),
    };
    setEpubNotesMap(next);
    try {
      localStorage.setItem(EPUB_NOTES_KEY, JSON.stringify(next));
    } catch {
      // ignore
    }
  };

  return (
    <div className="space-y-6 pb-8">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="font-display text-2xl font-bold text-[#F1F5F9]">
            E-Books, Comics & Audiobooks
          </h1>
          <p className="text-sm text-[#94A3B8]">
            Built-in EPUB reader, CBZ comic viewer, inline PDF reader, and chapter-aware M4B audio.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="relative">
            <Search
              size={15}
              className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-[#94A3B8]"
            />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search books, comics, audio..."
              className="h-9 w-56 rounded-lg border border-[#1E293B] bg-[#111622] pr-3 pl-9 text-sm text-[#F1F5F9] placeholder:text-[#94A3B8]/60"
            />
          </div>

          <select
            aria-label="Filter by reading status"
            value={readStatusFilter}
            onChange={(e) => setReadStatusFilter(e.target.value as 'all' | 'reading' | 'unstarted')}
            className="h-9 rounded-lg border border-[#1E293B] bg-[#111622] px-2.5 text-xs font-medium text-[#F1F5F9]"
          >
            <option value="all">Status: All</option>
            <option value="reading">In Progress</option>
            <option value="unstarted">Unstarted</option>
          </select>

          <select
            aria-label="Sort books and comics"
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as 'default' | 'title' | 'recent' | 'size')}
            className="h-9 rounded-lg border border-[#1E293B] bg-[#111622] px-2.5 text-xs font-medium text-[#F1F5F9]"
          >
            <option value="default">Sort: Default</option>
            <option value="title">Sort: Title (A–Z)</option>
            <option value="recent">Sort: Recently Added</option>
            <option value="size">Sort: File Size</option>
          </select>

          <div className="flex items-center gap-1 rounded-lg border border-[#1E293B] bg-[#111622] p-1">
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'ebooks', label: 'E-Books' },
                { id: 'comics', label: 'Comics' },
                { id: 'audiobooks', label: 'Audiobooks' },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setFilter(t.id)}
                className={`rounded-md px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  filter === t.id
                    ? 'bg-[#8B5CF6] text-white'
                    : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          {filtered.length > 0 && (
            <button
              type="button"
              onClick={() => {
                const unstartedPool = filtered.filter((item) => {
                  const audioStarted = (progressMap[item.id]?.positionSec || 0) > 5;
                  const readStarted =
                    readingProgressMap[item.id]?.chapterIndex !== undefined ||
                    readingProgressMap[item.id]?.pageIndex !== undefined;
                  return !audioStarted && !readStarted;
                });
                const pool = unstartedPool.length > 0 ? unstartedPool : filtered;
                const pick = pool[Math.floor(Math.random() * pool.length)];
                if (!pick) return;
                const isAudio = pick.kind === 'audiobook' || pick.extension.toLowerCase() === '.m4b';
                if (isAudio) onPlayAudiobook(pick);
                else void openBookItem(pick);
              }}
              title="Open a random unread book, comic, or audiobook"
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#111622] px-3 text-xs font-medium text-[#CBD5E1] hover:border-[#8B5CF6] hover:text-white whitespace-nowrap shrink-0"
            >
              <Shuffle size={13} className="text-[#8B5CF6]" />
              Random Unread
            </button>
          )}
        </div>
      </div>

      {/* Empty State */}
      {combined.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-xl border border-[#1E293B] bg-[#111622] px-6 py-16 text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-[#8B5CF6]/15 text-[#8B5CF6]">
            <BookOpen size={24} />
          </div>
          <h2 className="font-display mt-4 text-lg font-semibold text-[#F1F5F9]">
            No books, comics, or audiobooks loaded
          </h2>
          <p className="mt-2 max-w-md text-sm text-[#94A3B8]">
            Connect your MediaGrabber Books library or open local `.epub`, `.cbz`, `.pdf`, or
            `.m4b` files directly in your browser.
          </p>
          <button
            type="button"
            onClick={onOpenLocalFiles}
            className="mt-6 inline-flex items-center gap-2 rounded-lg bg-[#8B5CF6] px-4 py-2 text-sm font-medium text-white hover:bg-[#7C3AED] whitespace-nowrap shrink-0"
          >
            <FolderOpen size={16} />
            Open Local EPUB / CBZ / PDF / M4B
          </button>
        </div>
      ) : (
        <>
        <div className="grid grid-cols-2 gap-5 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
          {filtered.slice(0, visibleCount).map((item) => {
            const isAudio = item.kind === 'audiobook' || item.extension.toLowerCase() === '.m4b';
            const isCurrentAudio = isAudio && activeAudiobook?.id === item.id;
            const audioProg = progressMap[item.id];
            const readProg = readingProgressMap[item.id];
            const audioPct =
              audioProg && audioProg.durationSec > 0
                ? Math.min(100, Math.round((audioProg.positionSec / audioProg.durationSec) * 100))
                : 0;

            const pinned = isOfflinePinned?.(item.id) || false;
            const pinning = offlineDownloadingIds?.has(item.id) || false;

            return (
              <div key={item.id} className="cv-auto group relative flex flex-col text-left">
                {onToggleOffline && !item.isLocal && (
                  <button
                    type="button"
                    disabled={pinning}
                    onClick={(e) => {
                      e.stopPropagation();
                      onToggleOffline(item);
                    }}
                    title={pinned ? 'Pinned Offline (Click to Remove)' : 'Save Offline in Browser'}
                    aria-label={pinned ? `Remove ${item.title} from Offline Cache` : `Save ${item.title} Offline`}
                    className={`absolute top-2.5 right-2.5 z-10 flex h-7 w-7 items-center justify-center rounded-full border transition-colors ${
                      pinned
                        ? 'border-emerald-400/50 bg-emerald-500/90 text-white'
                        : 'border-white/15 bg-black/80 text-[#CBD5E1] opacity-0 group-hover:opacity-100 hover:text-white'
                    }`}
                  >
                    {pinning ? (
                      <RefreshCw size={12} className="animate-spin" />
                    ) : pinned ? (
                      <Check size={12} />
                    ) : (
                      <HardDriveDownload size={12} />
                    )}
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    if (isAudio) {
                      if (isCurrentAudio) onTogglePlay();
                      else onPlayAudiobook(item);
                    } else {
                      openBookItem(item);
                    }
                  }}
                  className="flex flex-col text-left"
                >
                  <div
                    className={`relative w-full overflow-hidden rounded-xl border bg-[#111622] transition-transform duration-200 group-hover:-translate-y-1 ${
                      isCurrentAudio ? 'border-[#8B5CF6]' : 'border-[#1E293B]'
                    }`}
                  >
                    <MediaArtwork
                      src={item.artworkUrl}
                      alt={item.title}
                      kind={isAudio ? 'audiobook' : 'book'}
                      aspectClass={isAudio ? 'aspect-square' : 'aspect-[3/4]'}
                      className="transition-transform duration-300 group-hover:scale-[1.03]"
                    />
                    <div
                      className={`absolute right-3 bottom-3 flex h-10 w-10 items-center justify-center rounded-full bg-[#8B5CF6] text-white shadow-xl transition-all ${
                        isCurrentAudio
                          ? 'translate-y-0 opacity-100'
                          : 'translate-y-2 opacity-0 group-hover:translate-y-0 group-hover:opacity-100'
                      }`}
                    >
                      {isAudio ? (
                        isCurrentAudio && isPlaying ? (
                          <Pause size={16} fill="currentColor" />
                        ) : (
                          <Play size={16} fill="currentColor" />
                        )
                      ) : (
                        <BookOpen size={16} />
                      )}
                    </div>
                    {audioPct > 0 && (
                      <div className="absolute right-0 bottom-0 left-0 h-1 bg-black/60">
                        <div className="h-full bg-[#8B5CF6]" style={{ width: `${audioPct}%` }} />
                      </div>
                    )}
                  </div>

                  <div className="mt-2.5 space-y-0.5">
                    <p className="line-clamp-2 text-sm font-semibold text-[#F1F5F9] group-hover:text-white">
                      {item.title}
                    </p>
                    <p className="font-mono-data truncate text-xs text-[#94A3B8]">
                      {item.extension.replace('.', '').toUpperCase()} · {formatBytes(item.sizeBytes)}
                    </p>
                    {audioProg && audioProg.positionSec > 5 && (
                      <p className="font-mono-data truncate text-xs text-[#8B5CF6]">
                        Resume {formatDuration(audioProg.positionSec)}
                      </p>
                    )}
                    {readProg?.chapterIndex !== undefined && (
                      <p className="font-mono-data truncate text-xs text-[#8B5CF6]">
                        Chapter {readProg.chapterIndex + 1}
                      </p>
                    )}
                    {readProg?.pageIndex !== undefined && (
                      <p className="font-mono-data truncate text-xs text-[#8B5CF6]">
                        Page {readProg.pageIndex + 1}
                      </p>
                    )}
                  </div>
                </button>
              </div>
            );
          })}
        </div>
        {filtered.length > visibleCount && (
          <div className="mt-6 flex justify-center">
            <button
              type="button"
              onClick={() => setVisibleCount((n) => n + 60)}
              className="rounded-xl border border-[#1E293B] bg-[#111622] px-5 py-2.5 text-xs font-semibold text-[#F1F5F9] hover:border-[#8B5CF6]/60 hover:bg-[#161D2D]"
            >
              Show More ({filtered.length - visibleCount} remaining)
            </button>
          </div>
        )}
        </>
      )}

      {/* EPUB Reader Modal */}
      {activeEpub && (
        <div
          className="fixed inset-0 z-50 flex flex-col bg-[#07090F]"
          role="dialog"
          aria-modal="true"
          aria-label={`EPUB Reader: ${activeEpub.title}`}
        >
          {/* Reader Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-[#1E293B] bg-[#0A0D14] px-3 pt-[max(0.625rem,env(safe-area-inset-top))] pb-2.5 sm:px-4">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={() => setShowToc((s) => !s)}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[#1E293B] bg-[#111622] text-[#F1F5F9] hover:bg-[#161D2D]"
                aria-label="Toggle Table of Contents"
              >
                <List size={16} />
              </button>
              <div className="min-w-0">
                <p className="truncate font-display text-sm font-semibold text-[#F1F5F9]">
                  {activeEpub.title}
                </p>
                <p className="font-mono-data tabular-nums truncate text-xs text-[#94A3B8]">
                  {epubChapters.length > 0
                    ? `Chapter ${epubChapterIdx + 1} of ${epubChapters.length} · ${epubReadingStats.progressPct}% · ~${
                        epubReadingStats.remainingMin >= 60
                          ? `${Math.floor(epubReadingStats.remainingMin / 60)}h ${epubReadingStats.remainingMin % 60}m`
                          : `${epubReadingStats.remainingMin}m`
                      } left`
                    : 'EPUB Reader'}
                </p>
              </div>
            </div>

            <div className="flex max-w-full items-center gap-2 overflow-x-auto no-scrollbar sm:flex-wrap">
              <div className="flex items-center gap-1 rounded-lg border border-[#1E293B] bg-[#111622] p-0.5">
                {(['obsidian', 'oled', 'sepia', 'paper'] as const).map((theme) => (
                  <button
                    key={theme}
                    type="button"
                    onClick={() => setEpubTheme(theme)}
                    className={`rounded-md px-2.5 py-1 text-xs font-medium capitalize ${
                      epubTheme === theme
                        ? 'bg-[#8B5CF6] text-white'
                        : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                    }`}
                  >
                    {theme === 'oled' ? 'OLED' : theme}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={() => setEpubSerif((s) => !s)}
                className="rounded-lg border border-[#1E293B] bg-[#111622] px-2.5 py-1 text-xs font-medium text-[#F1F5F9]"
              >
                {epubSerif ? 'Serif' : 'Sans'}
              </button>

              <select
                aria-label="Line Height"
                value={epubLineHeight}
                onChange={(e) => setEpubLineHeight(Number(e.target.value) as 1.55 | 1.75 | 2.0)}
                className="h-7 rounded-lg border border-[#1E293B] bg-[#111622] px-2 text-xs text-[#F1F5F9]"
              >
                <option value={1.55}>Compact Line</option>
                <option value={1.75}>Balanced Line</option>
                <option value={2.0}>Relaxed Line</option>
              </select>

              <select
                aria-label="Column Margin"
                value={epubWidth}
                onChange={(e) => setEpubWidth(e.target.value as 'narrow' | 'normal' | 'wide')}
                className="h-7 rounded-lg border border-[#1E293B] bg-[#111622] px-2 text-xs text-[#F1F5F9]"
              >
                <option value="narrow">Narrow</option>
                <option value="normal">Standard</option>
                <option value="wide">Wide</option>
              </select>

              <div className="flex items-center gap-1 rounded-lg border border-[#1E293B] bg-[#111622] px-1.5 py-1">
                <button
                  type="button"
                  onClick={() => setEpubFontSize((s) => Math.max(13, s - 1))}
                  aria-label="Decrease font size"
                  className="p-0.5 text-[#94A3B8] hover:text-white"
                >
                  <Minus size={13} />
                </button>
                <span className="font-mono-data px-1 text-xs text-[#F1F5F9]">
                  {epubFontSize}px
                </span>
                <button
                  type="button"
                  onClick={() => setEpubFontSize((s) => Math.min(26, s + 1))}
                  aria-label="Increase font size"
                  className="p-0.5 text-[#94A3B8] hover:text-white"
                >
                  <Plus size={13} />
                </button>
              </div>

              <button
                type="button"
                onClick={() => {
                  if (ttsPlaying) {
                    stopTts();
                  } else {
                    speakChapterBlock(ttsBlockIdx ?? 0);
                  }
                }}
                className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-medium ${
                  ttsPlaying
                    ? 'border-emerald-400 bg-emerald-500/20 text-emerald-200'
                    : 'border-[#1E293B] bg-[#111622] text-[#CBD5E1] hover:text-white'
                }`}
                title="Read chapter aloud using Text-to-Speech"
              >
                {ttsPlaying ? <VolumeX size={13} /> : <Volume2 size={13} />}
                {ttsPlaying ? 'Stop Read' : 'Read Aloud'}
              </button>

              {ttsVoices.length > 0 && (
                <select
                  aria-label="Read Aloud Rate"
                  value={ttsRate}
                  onChange={(e) => {
                    const next = Number(e.target.value);
                    setTtsRate(next);
                    if (ttsPlaying && ttsBlockIdx !== null) {
                      speakChapterBlock(ttsBlockIdx, next);
                    }
                  }}
                  className="h-7 rounded-lg border border-[#1E293B] bg-[#111622] px-1.5 text-xs text-[#F1F5F9]"
                >
                  <option value={0.85}>0.85x</option>
                  <option value={1}>1.0x</option>
                  <option value={1.25}>1.25x</option>
                  <option value={1.5}>1.5x</option>
                </select>
              )}

              <button
                type="button"
                onClick={() => setShowDictDrawer((v) => !v)}
                className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-medium ${
                  showDictDrawer
                    ? 'border-[#38BDF8] bg-[#38BDF8]/20 text-[#38BDF8]'
                    : 'border-[#1E293B] bg-[#111622] text-[#CBD5E1] hover:text-white'
                }`}
                title="Select a word in the text or search the dictionary"
              >
                <BookMarked size={13} />
                Define
              </button>

              <button
                type="button"
                onClick={() => setShowEpubSearch((v) => !v)}
                className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-medium ${
                  showEpubSearch
                    ? 'border-[#F59E0B] bg-[#F59E0B]/20 text-[#FCD34D]'
                    : 'border-[#1E293B] bg-[#111622] text-[#CBD5E1] hover:text-white'
                }`}
                title="Search inside this book"
              >
                <Search size={13} />
                Search
              </button>

              <button
                type="button"
                onClick={() => setShowNotesPanel((v) => !v)}
                className={`rounded-lg border px-2.5 py-1 text-xs font-medium ${
                  showNotesPanel
                    ? 'border-[#8B5CF6] bg-[#8B5CF6]/20 text-white'
                    : 'border-[#1E293B] bg-[#111622] text-[#CBD5E1]'
                }`}
              >
                Highlights ({activeBookNotes.length})
              </button>

              <button
                type="button"
                onClick={() => {
                  stopTts();
                  setActiveEpub(null);
                }}
                aria-label="Close EPUB Reader"
                className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#1E293B] bg-[#111622] text-[#94A3B8] hover:text-white"
              >
                <X size={16} />
              </button>
            </div>
          </div>

          {epubChapters.length > 0 && (
            <div className="h-0.5 w-full bg-[#111622]">
              <div
                className="h-full bg-[#8B5CF6] transition-[width] duration-200"
                style={{ width: `${epubReadingStats.progressPct}%` }}
              />
            </div>
          )}

          {showEpubSearch && (
            <div className="border-b border-[#1E293B] bg-[#090D15] px-4 py-2.5 space-y-2">
              <div className="flex items-center gap-2">
                <Search size={14} className="text-[#94A3B8]" />
                <input
                  type="text"
                  autoFocus
                  value={epubSearchQuery}
                  onChange={(e) => setEpubSearchQuery(e.target.value)}
                  placeholder="Search words or phrases inside this book..."
                  className="h-8 flex-1 rounded-lg border border-[#1E293B] bg-[#07090F] px-3 text-xs text-white placeholder:text-[#64748B] focus:border-[#F59E0B] focus:outline-none"
                />
                {epubSearchQuery.trim().length >= 2 && (
                  <span className="font-mono-data tabular-nums text-xs text-[#94A3B8]">
                    {epubSearchMatches.length}
                    {epubSearchMatches.length >= 60 ? '+' : ''} match
                    {epubSearchMatches.length === 1 ? '' : 'es'}
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setEpubSearchQuery('');
                    setShowEpubSearch(false);
                  }}
                  aria-label="Close in-book search"
                  className="rounded-md p-1 text-[#94A3B8] hover:text-white"
                >
                  <X size={14} />
                </button>
              </div>
              {epubSearchQuery.trim().length >= 2 && (
                <div className="max-h-44 overflow-y-auto divide-y divide-[#1E293B] rounded-lg border border-[#1E293B] bg-[#07090F]">
                  {epubSearchMatches.length === 0 ? (
                    <p className="px-3 py-3 text-xs text-[#64748B]">
                      No matches found for "{epubSearchQuery.trim()}".
                    </p>
                  ) : (
                    epubSearchMatches.map((m, i) => (
                      <button
                        key={`${m.chapterIndex}_${m.blockIndex}_${i}`}
                        type="button"
                        onClick={() => setEpubChapterIdx(m.chapterIndex)}
                        className="flex w-full items-start justify-between gap-3 px-3 py-2 text-left text-xs hover:bg-[#111622]"
                      >
                        <span className="line-clamp-1 text-[#E2E8F0]">
                          {renderHighlightedText(m.snippet, epubSearchQuery)}
                        </span>
                        <span className="font-mono-data shrink-0 text-[11px] text-[#F59E0B]">
                          {m.chapterTitle}
                        </span>
                      </button>
                    ))
                  )}
                </div>
              )}
            </div>
          )}

          {/* Reader Body */}
          <div className="relative flex min-h-0 flex-1">
            {showToc && (
              <>
                <div
                  className="fixed inset-0 z-30 bg-black/60 md:hidden"
                  onClick={() => setShowToc(false)}
                />
                <aside className="fixed inset-y-0 left-0 z-40 w-64 shrink-0 overflow-y-auto border-r border-[#1E293B] bg-[#07090F] p-3 pt-[max(0.75rem,env(safe-area-inset-top))] md:static md:pt-3">
                  <div className="mb-2 flex items-center justify-between px-2">
                    <p className="text-xs font-semibold text-[#94A3B8]">Table of Contents</p>
                    <button
                      type="button"
                      onClick={() => setShowToc(false)}
                      className="text-[#94A3B8] hover:text-white md:hidden"
                      aria-label="Close Table of Contents"
                    >
                      <X size={14} />
                    </button>
                  </div>
                  <div className="space-y-1">
                    {epubChapters.map((ch, idx) => (
                      <button
                        key={`${ch.id}_${idx}`}
                        type="button"
                        onClick={() => {
                          setEpubChapterIdx(idx);
                          if (typeof window !== 'undefined' && window.innerWidth < 768) {
                            setShowToc(false);
                          }
                        }}
                        className={`w-full truncate rounded-lg px-2.5 py-2 text-left text-xs transition-colors ${
                          idx === epubChapterIdx
                            ? 'bg-[#8B5CF6]/20 font-medium text-white'
                            : 'text-[#94A3B8] hover:bg-[#111622] hover:text-[#F1F5F9]'
                        }`}
                      >
                        {ch.title}
                      </button>
                    ))}
                  </div>
                </aside>
              </>
            )}

            <div className={`flex-1 overflow-y-auto px-4 py-6 pb-safe transition-colors sm:px-6 sm:py-10 ${themeClasses[epubTheme]}`}>
              {epubLoading ? (
                <div className="mx-auto max-w-2xl py-20 text-center text-sm opacity-70">
                  Loading chapters...
                </div>
              ) : epubError ? (
                <div className="mx-auto max-w-xl rounded-xl border border-red-500/30 bg-red-950/30 p-6 text-sm text-red-200">
                  {epubError}
                </div>
              ) : currentChapter ? (
                <article
                  onMouseUp={() => {
                    const sel = window.getSelection()?.toString().trim() || '';
                    if (sel && !sel.includes(' ') && sel.length >= 2 && sel.length <= 32) {
                      void handleLookupWord(sel);
                    }
                  }}
                  className={`mx-auto ${widthClasses[epubWidth]} space-y-5 ${
                    epubSerif ? 'font-serif-reader' : ''
                  }`}
                  style={{ fontSize: `${epubFontSize}px`, lineHeight: epubLineHeight }}
                >
                  {currentChapter.blocks.map((block, idx) => {
                    const isHighlighted = activeBookNotes.some(
                      (n) => n.chapterIndex === epubChapterIdx && n.excerpt && block.text.includes(n.excerpt)
                    );
                    const isSpoken = ttsBlockIdx === idx && ttsPlaying;
                    const blockContent =
                      showEpubSearch && epubSearchQuery.trim().length >= 2
                        ? renderHighlightedText(block.text, epubSearchQuery)
                        : block.text;
                    if (block.tag === 'h1') {
                      return (
                        <h1 key={idx} className={`font-display text-2xl font-bold pt-2 ${isSpoken ? 'rounded bg-emerald-500/15 px-2' : ''}`}>
                          {blockContent}
                        </h1>
                      );
                    }
                    if (block.tag === 'h2') {
                      return (
                        <h2 key={idx} className={`font-display text-xl font-semibold pt-2 ${isSpoken ? 'rounded bg-emerald-500/15 px-2' : ''}`}>
                          {blockContent}
                        </h2>
                      );
                    }
                    if (block.tag === 'h3') {
                      return (
                        <h3 key={idx} className={`font-display text-lg font-semibold pt-1 ${isSpoken ? 'rounded bg-emerald-500/15 px-2' : ''}`}>
                          {blockContent}
                        </h3>
                      );
                    }
                    if (block.tag === 'blockquote') {
                      return (
                        <blockquote
                          key={idx}
                          className={`rounded-lg border border-current/15 bg-current/5 p-4 italic opacity-90 ${isSpoken ? 'ring-1 ring-emerald-400' : ''}`}
                        >
                          {blockContent}
                        </blockquote>
                      );
                    }
                    if (block.tag === 'li') {
                      return (
                        <p key={idx} className={`pl-5 ${isSpoken ? 'rounded bg-emerald-500/15' : ''}`}>
                          • {blockContent}
                        </p>
                      );
                    }
                    return (
                      <p
                        key={idx}
                        onClick={() => {
                          const sel = window.getSelection()?.toString().trim() || '';
                          if (sel && !sel.includes(' ')) return;
                          setSelectedHighlightExcerpt(block.text.slice(0, 180));
                          setShowNotesPanel(true);
                        }}
                        title="Click paragraph to highlight/note, or highlight any single word to define"
                        className={`cursor-pointer rounded px-1.5 py-0.5 transition-colors hover:bg-[#8B5CF6]/10 ${
                          isHighlighted ? 'border-l-2 border-[#8B5CF6] bg-[#8B5CF6]/15 pl-3' : ''
                        } ${isSpoken ? 'ring-1 ring-emerald-400/70 bg-emerald-500/15' : ''}`}
                      >
                        {blockContent}
                      </p>
                    );
                  })}

                  <div className="flex items-center justify-between border-t border-current/15 pt-8">
                    <button
                      type="button"
                      disabled={epubChapterIdx <= 0}
                      onClick={() => setEpubChapterIdx((i) => Math.max(0, i - 1))}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-current/20 px-4 py-2 text-xs font-medium disabled:opacity-30"
                    >
                      <ChevronLeft size={14} />
                      Previous Chapter
                    </button>
                    <button
                      type="button"
                      disabled={epubChapterIdx >= epubChapters.length - 1}
                      onClick={() =>
                        setEpubChapterIdx((i) => Math.min(epubChapters.length - 1, i + 1))
                      }
                      className="inline-flex items-center gap-1.5 rounded-lg border border-current/20 px-4 py-2 text-xs font-medium disabled:opacity-30"
                    >
                      Next Chapter
                      <ChevronRight size={14} />
                    </button>
                  </div>
                </article>
              ) : (
                <div className="mx-auto max-w-xl py-20 text-center text-sm opacity-70">
                  No readable text blocks found in this EPUB.
                </div>
              )}
            </div>

            {showDictDrawer && (
              <aside className="fixed inset-y-0 right-0 z-40 flex w-72 max-w-[85vw] shrink-0 flex-col border-l border-[#1E293B] bg-[#07090F] p-3 pt-[max(0.75rem,env(safe-area-inset-top))] shadow-2xl md:static md:pt-3 md:shadow-none">
                <div className="mb-2 flex items-center justify-between">
                  <p className="text-xs font-semibold text-[#38BDF8]">Dictionary Lookup</p>
                  <button
                    type="button"
                    onClick={() => setShowDictDrawer(false)}
                    className="text-[#94A3B8] hover:text-white"
                  >
                    <X size={13} />
                  </button>
                </div>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void handleLookupWord(dictQuery);
                  }}
                  className="flex gap-1.5 pb-3 border-b border-[#1E293B]"
                >
                  <input
                    type="text"
                    value={dictQuery}
                    onChange={(e) => setDictQuery(e.target.value)}
                    placeholder="Type or select a word..."
                    className="h-8 min-w-0 flex-1 rounded-lg border border-[#1E293B] bg-[#111622] px-2.5 text-xs text-white"
                  />
                  <button
                    type="submit"
                    disabled={dictLoading}
                    className="h-8 rounded-lg bg-[#38BDF8] px-2.5 text-xs font-semibold text-[#07090F]"
                  >
                    {dictLoading ? '...' : 'Go'}
                  </button>
                </form>
                <div className="mt-3 flex-1 overflow-y-auto space-y-2 text-xs">
                  {dictError && (
                    <p className="rounded-lg border border-red-500/30 bg-red-950/30 p-2 text-red-200">{dictError}</p>
                  )}
                  {dictResult ? (
                    <div className="space-y-2">
                      <div>
                        <p className="font-display text-base font-bold text-white">{dictResult.word}</p>
                        {dictResult.phonetic && (
                          <p className="font-mono-data text-[11px] text-[#38BDF8]">{dictResult.phonetic}</p>
                        )}
                      </div>
                      {dictResult.meanings.map((m, i) => (
                        <div key={i} className="rounded-lg border border-[#1E293B] bg-[#111622] p-2.5 space-y-1">
                          <p className="text-[10px] font-semibold uppercase tracking-wider text-[#A78BFA]">
                            {m.partOfSpeech}
                          </p>
                          {m.definitions.slice(0, 3).map((d, j) => (
                            <div key={j} className="text-[11px] text-[#E2E8F0]">
                              <p>• {d.definition}</p>
                              {d.example && (
                                <p className="mt-0.5 italic text-[#94A3B8]">&ldquo;{d.example}&rdquo;</p>
                              )}
                            </div>
                          ))}
                        </div>
                      ))}
                    </div>
                  ) : !dictLoading && !dictError ? (
                    <p className="text-[11px] text-[#64748B]">
                      Highlight any single word while reading to look up its phonetic &amp; definition instantly.
                    </p>
                  ) : null}
                </div>
              </aside>
            )}

            {showNotesPanel && (
              <aside className="fixed inset-y-0 right-0 z-40 flex w-72 max-w-[85vw] shrink-0 flex-col border-l border-[#1E293B] bg-[#07090F] p-3 pt-[max(0.75rem,env(safe-area-inset-top))] shadow-2xl md:static md:pt-3 md:shadow-none">
                <div className="mb-2 flex items-center justify-between">
                  <p className="text-xs font-semibold text-[#F1F5F9]">Highlights &amp; Notes</p>
                  <button
                    type="button"
                    onClick={() => setShowNotesPanel(false)}
                    className="text-[#94A3B8] hover:text-white md:hidden"
                    aria-label="Close Highlights"
                  >
                    <X size={13} />
                  </button>
                </div>
                <div className="space-y-2 border-b border-[#1E293B] pb-3">
                  <textarea
                    rows={2}
                    value={selectedHighlightExcerpt}
                    onChange={(e) => setSelectedHighlightExcerpt(e.target.value)}
                    placeholder="Click any paragraph or paste excerpt..."
                    className="w-full rounded-lg border border-[#1E293B] bg-[#111622] p-2 text-[11px] text-[#E2E8F0]"
                  />
                  <input
                    type="text"
                    value={noteInput}
                    onChange={(e) => setNoteInput(e.target.value)}
                    placeholder="Add reading note..."
                    className="h-8 w-full rounded-lg border border-[#1E293B] bg-[#111622] px-2.5 text-xs text-[#F1F5F9]"
                  />
                  <button
                    type="button"
                    onClick={() => saveEpubNote(selectedHighlightExcerpt, noteInput)}
                    className="w-full rounded-lg bg-[#8B5CF6] py-1.5 text-xs font-semibold text-white hover:bg-[#7C3AED]"
                  >
                    Save Highlight
                  </button>
                </div>
                <div className="mt-3 flex-1 space-y-2 overflow-y-auto">
                  {activeBookNotes.length === 0 ? (
                    <p className="text-[11px] text-[#64748B]">
                      Click any paragraph in the book to highlight it and attach a note.
                    </p>
                  ) : (
                    activeBookNotes.map((entry) => (
                      <div key={entry.id} className="rounded-lg border border-[#1E293B] bg-[#111622] p-2.5 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => setEpubChapterIdx(entry.chapterIndex)}
                            className="truncate font-mono-data text-[10px] text-[#A78BFA] hover:underline"
                          >
                            {entry.chapterTitle}
                          </button>
                          <button
                            type="button"
                            onClick={() => deleteEpubNote(entry.id)}
                            className="text-[10px] text-[#64748B] hover:text-rose-400"
                          >
                            Delete
                          </button>
                        </div>
                        {entry.excerpt && (
                          <p className="mt-1 border-l-2 border-[#8B5CF6] pl-2 text-[11px] italic text-[#CBD5E1]">
                            &ldquo;{entry.excerpt}&rdquo;
                          </p>
                        )}
                        {entry.note && <p className="mt-1 text-[11px] text-[#F1F5F9]">{entry.note}</p>}
                      </div>
                    ))
                  )}
                </div>
              </aside>
            )}
          </div>
        </div>
      )}

      {/* CBZ Comic / Manga Viewer Modal */}
      {activeCbz && (
        <div
          className="fixed inset-0 z-50 flex flex-col bg-[#07090F]"
          role="dialog"
          aria-modal="true"
          aria-label={`Comic Viewer: ${activeCbz.title}`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-[#1E293B] bg-[#0A0D14] px-3 pt-[max(0.625rem,env(safe-area-inset-top))] pb-2.5 sm:px-4">
            <div className="min-w-0">
              <p className="truncate font-display text-sm font-semibold text-[#F1F5F9]">
                {activeCbz.title}
              </p>
              <p className="font-mono-data text-xs text-[#94A3B8]">
                {cbzPages.length > 0
                  ? `Page ${cbzPageIdx + 1}${nextCbzSrc ? `–${cbzPageIdx + 2}` : ''} of ${cbzPages.length} · ${cbzRtl ? 'Manga RTL' : 'Western LTR'}`
                  : 'CBZ Viewer'}
              </p>
            </div>

            <div className="flex max-w-full items-center gap-2 overflow-x-auto no-scrollbar shrink-0 sm:flex-wrap">
              <button
                type="button"
                onClick={() => setCbzRtl((r) => !r)}
                className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 ${
                  cbzRtl
                    ? 'border-[#8B5CF6] bg-[#8B5CF6]/20 text-white'
                    : 'border-[#1E293B] bg-[#111622] text-[#CBD5E1]'
                }`}
              >
                <ArrowLeftRight size={13} />
                {cbzRtl ? 'RTL (Manga)' : 'LTR (Comic)'}
              </button>

              <button
                type="button"
                onClick={() => {
                  setCbzWebtoonMode((w) => {
                    const next = !w;
                    if (next) setCbzDoublePage(false);
                    return next;
                  });
                }}
                className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 ${
                  cbzWebtoonMode
                    ? 'border-[#8B5CF6] bg-[#8B5CF6]/20 text-white'
                    : 'border-[#1E293B] bg-[#111622] text-[#CBD5E1]'
                }`}
              >
                <ScrollText size={13} />
                {cbzWebtoonMode ? 'Webtoon Strip' : 'Paged'}
              </button>

              <button
                type="button"
                onClick={() => setCbzDoublePage((d) => !d)}
                disabled={cbzWebtoonMode}
                className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 disabled:opacity-40 ${
                  cbzDoublePage
                    ? 'border-[#8B5CF6] bg-[#8B5CF6]/20 text-white'
                    : 'border-[#1E293B] bg-[#111622] text-[#CBD5E1]'
                }`}
              >
                <Columns2 size={13} />
                {cbzDoublePage ? '2-Page Spread' : 'Single Page'}
              </button>

              <button
                type="button"
                onClick={() => setCbzAutoTrim((t) => !t)}
                className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 ${
                  cbzAutoTrim
                    ? 'border-[#8B5CF6] bg-[#8B5CF6]/20 text-white'
                    : 'border-[#1E293B] bg-[#111622] text-[#CBD5E1]'
                }`}
                title="Crop white/black scanner borders"
              >
                <Crop size={13} />
                Auto-Trim
              </button>

              <button
                type="button"
                onClick={() => setCbzFitMode((m) => (m === 'height' ? 'width' : 'height'))}
                className="rounded-lg border border-[#1E293B] bg-[#111622] px-2.5 py-1.5 text-xs font-medium text-[#F1F5F9] whitespace-nowrap shrink-0"
              >
                Fit: {cbzFitMode === 'height' ? 'Height' : 'Width'}
              </button>

              <div className="flex items-center gap-1 rounded-lg border border-[#1E293B] bg-[#111622] px-1.5 py-1">
                <button
                  type="button"
                  onClick={() => setCbzZoomPct((z) => Math.max(50, z - 25))}
                  aria-label="Zoom out comic page"
                  className="p-0.5 text-[#94A3B8] hover:text-white"
                >
                  <Minus size={13} />
                </button>
                <button
                  type="button"
                  onClick={() => setCbzZoomPct(100)}
                  title="Reset Zoom to 100%"
                  className="font-mono-data tabular-nums px-1 text-xs text-[#F1F5F9] hover:text-[#8B5CF6]"
                >
                  {cbzZoomPct}%
                </button>
                <button
                  type="button"
                  onClick={() => setCbzZoomPct((z) => Math.min(200, z + 25))}
                  aria-label="Zoom in comic page"
                  className="p-0.5 text-[#94A3B8] hover:text-white"
                >
                  <Plus size={13} />
                </button>
              </div>

              {cbzPages.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowCbzPageGrid((v) => !v)}
                  className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 ${
                    showCbzPageGrid
                      ? 'border-[#8B5CF6] bg-[#8B5CF6]/20 text-white'
                      : 'border-[#1E293B] bg-[#111622] text-[#CBD5E1]'
                  }`}
                >
                  <LayoutGrid size={13} />
                  Pages
                </button>
              )}

              {!cbzWebtoonMode && (
                <button
                  type="button"
                  onClick={() => setCbzAutoFlipSec((s) => (s === 0 ? 5 : s === 5 ? 10 : 0))}
                  className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 ${
                    cbzAutoFlipSec > 0
                      ? 'border-emerald-500/60 bg-emerald-500/20 text-emerald-200'
                      : 'border-[#1E293B] bg-[#111622] text-[#CBD5E1]'
                  }`}
                  title="Automatically flip comic pages every 5s or 10s"
                >
                  <Play size={12} />
                  {cbzAutoFlipSec > 0 ? `Auto-Flip ${cbzAutoFlipSec}s` : 'Auto-Flip'}
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  const next = !showAniListDrawer;
                  setShowAniListDrawer(next);
                  if (next && !anilistQuery) {
                    setAnilistQuery(activeCbz.title);
                  }
                }}
                className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 ${
                  showAniListDrawer
                    ? 'border-[#38BDF8] bg-[#38BDF8]/15 text-[#38BDF8]'
                    : 'border-[#1E293B] bg-[#111622] text-[#CBD5E1]'
                }`}
              >
                <Sparkles size={13} />
                AniList
              </button>

              <button
                type="button"
                onClick={() => {
                  setActiveCbz(null);
                  setShowAniListDrawer(false);
                  setShowCbzPageGrid(false);
                }}
                aria-label="Close Comic Viewer"
                className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#1E293B] bg-[#111622] text-[#94A3B8] hover:text-white"
              >
                <X size={16} />
              </button>
            </div>
          </div>

          <div className="relative flex min-h-0 flex-1 overflow-hidden">
            {showCbzPageGrid && cbzPages.length > 0 && (
              <aside className="fixed inset-y-0 left-0 z-40 w-64 max-w-[80vw] shrink-0 overflow-y-auto border-r border-[#1E293B] bg-[#0A0D14] p-3 pt-[max(0.75rem,env(safe-area-inset-top))] space-y-2.5 shadow-2xl md:static md:pt-3 md:shadow-none">
                <div className="flex items-center justify-between">
                  <span className="font-display text-xs font-semibold tracking-wide text-[#94A3B8] uppercase">
                    All Pages ({cbzPages.length})
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowCbzPageGrid(false)}
                    aria-label="Close Page Thumbnails"
                    className="text-[#94A3B8] hover:text-white"
                  >
                    <X size={13} />
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  {cbzPages.map((pg, idx) => {
                    const thumbSrc = pg.objectUrl || buildCbzPageImageUrl(bridgeSettings, activeCbz, idx);
                    const isActivePg = idx === cbzPageIdx || (nextCbzSrc && idx === cbzPageIdx + 1);
                    return (
                      <button
                        key={`pg_thumb_${idx}`}
                        type="button"
                        onClick={() => {
                          setCbzPageIdx(idx);
                        }}
                        className={`group overflow-hidden rounded-lg border p-1 text-left transition-colors ${
                          isActivePg
                            ? 'border-[#8B5CF6] bg-[#8B5CF6]/20'
                            : 'border-[#1E293B] bg-[#111622] hover:border-[#334155]'
                        }`}
                      >
                        <img
                          src={thumbSrc}
                          alt={`Page ${idx + 1}`}
                          referrerPolicy="no-referrer"
                          loading="lazy"
                          className="aspect-[3/4] w-full rounded object-cover"
                        />
                        <p className="font-mono-data tabular-nums mt-1 text-center text-[10px] text-[#CBD5E1]">
                          {idx + 1}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </aside>
            )}

            <div
              className={`relative flex min-h-0 flex-1 overflow-auto bg-[#05070B] p-4 ${
                cbzWebtoonMode
                  ? 'flex-col items-center justify-start'
                  : cbzZoomPct > 100
                  ? 'items-start justify-center'
                  : 'items-center justify-center'
              }`}
            >
              {cbzLoading ? (
                <p className="text-sm text-[#94A3B8]">Unpacking comic archive...</p>
              ) : cbzError ? (
                <div className="max-w-md rounded-xl border border-red-500/30 bg-red-950/30 p-5 text-sm text-red-200">
                  {cbzError}
                </div>
              ) : cbzWebtoonMode && cbzPages.length > 0 ? (
                <div
                  className="mx-auto flex w-full flex-col items-center gap-1"
                  style={{ maxWidth: `${Math.round(768 * (cbzZoomPct / 100))}px` }}
                >
                  {cbzPages.map((pg, idx) => {
                    const src = pg.objectUrl || buildCbzPageImageUrl(bridgeSettings, activeCbz, idx);
                    return (
                      <div key={idx} className={`w-full ${cbzAutoTrim ? 'overflow-hidden rounded' : ''}`}>
                        <img
                          src={src}
                          alt={`Webtoon Page ${idx + 1}`}
                          referrerPolicy="no-referrer"
                          loading="lazy"
                          onClick={() => setCbzPageIdx(idx)}
                          className={`w-full h-auto block ${cbzAutoTrim ? 'scale-[1.06]' : ''}`}
                        />
                      </div>
                    );
                  })}
                </div>
              ) : currentCbzSrc ? (
                <div
                  className={`flex items-center justify-center gap-2 ${
                    cbzRtl && nextCbzSrc ? 'flex-row-reverse' : 'flex-row'
                  }`}
                >
                  <div className={cbzAutoTrim ? 'overflow-hidden rounded shadow-2xl' : ''}>
                    <img
                      src={currentCbzSrc}
                      alt={`Page ${cbzPageIdx + 1}`}
                      referrerPolicy="no-referrer"
                      style={
                        cbzZoomPct !== 100
                          ? cbzFitMode === 'height'
                            ? {
                                height: `${Math.round(86 * (cbzZoomPct / 100))}vh`,
                                maxHeight: 'none',
                                maxWidth: 'none',
                                width: 'auto',
                              }
                            : {
                                width: `${Math.round(896 * (cbzZoomPct / 100))}px`,
                                maxWidth: 'none',
                                height: 'auto',
                              }
                          : undefined
                      }
                      className={`${
                        cbzZoomPct === 100
                          ? cbzFitMode === 'height'
                            ? nextCbzSrc
                              ? 'max-h-[84vh] max-w-[48vw] w-auto rounded shadow-2xl'
                              : 'max-h-[86vh] w-auto rounded shadow-2xl'
                            : 'h-auto w-full max-w-4xl rounded shadow-2xl'
                          : 'rounded shadow-2xl'
                      } ${cbzAutoTrim ? 'scale-[1.06] transition-transform' : ''}`}
                    />
                  </div>
                  {nextCbzSrc && (
                    <div className={cbzAutoTrim ? 'overflow-hidden rounded shadow-2xl' : ''}>
                      <img
                        src={nextCbzSrc}
                        alt={`Page ${cbzPageIdx + 2}`}
                        referrerPolicy="no-referrer"
                        style={
                          cbzZoomPct !== 100
                            ? cbzFitMode === 'height'
                              ? {
                                  height: `${Math.round(84 * (cbzZoomPct / 100))}vh`,
                                  maxHeight: 'none',
                                  maxWidth: 'none',
                                  width: 'auto',
                                }
                              : {
                                  width: `${Math.round(640 * (cbzZoomPct / 100))}px`,
                                  maxWidth: 'none',
                                  height: 'auto',
                                }
                            : undefined
                        }
                        className={`${
                          cbzZoomPct === 100
                            ? cbzFitMode === 'height'
                              ? 'max-h-[84vh] max-w-[48vw] w-auto rounded shadow-2xl'
                              : 'h-auto w-full max-w-4xl rounded shadow-2xl'
                            : 'rounded shadow-2xl'
                        } ${cbzAutoTrim ? 'scale-[1.06] transition-transform' : ''}`}
                      />
                    </div>
                  )}
                </div>
              ) : (
                <div className="flex flex-col items-center gap-2 text-[#94A3B8]">
                  <ImageIcon size={28} />
                  <p className="text-sm">No pages found in this CBZ archive.</p>
                </div>
              )}
            </div>

            {showAniListDrawer && (
              <aside className="w-80 shrink-0 overflow-y-auto border-l border-[#1E293B] bg-[#0A0D14] p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <p className="font-display text-xs font-semibold uppercase tracking-wide text-[#38BDF8]">
                    AniList Manga Sync
                  </p>
                  <button
                    type="button"
                    onClick={() => setShowAniListDrawer(false)}
                    className="text-[#94A3B8] hover:text-white"
                  >
                    <X size={14} />
                  </button>
                </div>

                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    if (!anilistQuery.trim()) return;
                    setSearchingAniList(true);
                    try {
                      const matches = await searchAniList(anilistQuery.trim(), 'MANGA');
                      setAnilistMatches(matches);
                      if (matches[0]) setSelectedAniList(matches[0]);
                    } finally {
                      setSearchingAniList(false);
                    }
                  }}
                  className="flex gap-1.5"
                >
                  <input
                    type="text"
                    value={anilistQuery}
                    onChange={(e) => setAnilistQuery(e.target.value)}
                    placeholder="Manga title..."
                    className="h-8 min-w-0 flex-1 rounded-lg border border-[#1E293B] bg-[#111622] px-2.5 text-xs text-white"
                  />
                  <button
                    type="submit"
                    disabled={searchingAniList}
                    className="h-8 rounded-lg bg-[#2563EB] px-2.5 text-xs font-medium text-white disabled:opacity-50"
                  >
                    {searchingAniList ? '...' : 'Find'}
                  </button>
                </form>

                {selectedAniList && (
                  <div className="space-y-2 rounded-xl border border-[#1E293B] bg-[#111622] p-3 text-xs">
                    {selectedAniList.coverImage && (
                      <img
                        src={selectedAniList.coverImage}
                        alt={selectedAniList.title}
                        className="h-36 w-full rounded-lg object-cover"
                      />
                    )}
                    <p className="font-semibold text-white">{selectedAniList.title}</p>
                    {selectedAniList.nativeTitle && (
                      <p className="text-[11px] text-[#94A3B8]">{selectedAniList.nativeTitle}</p>
                    )}
                    <p className="font-mono-data text-[11px] text-[#94A3B8]">
                      {[
                        selectedAniList.year ? String(selectedAniList.year) : null,
                        selectedAniList.chapters ? `${selectedAniList.chapters} ch` : null,
                        selectedAniList.averageScore ? `★ ${selectedAniList.averageScore}%` : null,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                    {selectedAniList.description && (
                      <p className="line-clamp-4 text-[11px] leading-relaxed text-[#CBD5E1]">
                        {selectedAniList.description}
                      </p>
                    )}
                  </div>
                )}

                <div className="space-y-1.5">
                  {anilistMatches.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setSelectedAniList(m)}
                      className={`w-full rounded-lg border p-2 text-left text-xs transition-colors ${
                        selectedAniList?.id === m.id
                          ? 'border-[#38BDF8] bg-[#38BDF8]/10 text-white'
                          : 'border-[#1E293B] bg-[#111622] text-[#CBD5E1] hover:border-[#334155]'
                      }`}
                    >
                      <p className="truncate font-medium">{m.title}</p>
                      <p className="font-mono-data text-[10px] text-[#94A3B8]">
                        {m.type} {m.chapters ? `· ${m.chapters} chapters` : ''}
                      </p>
                    </button>
                  ))}
                </div>
              </aside>
            )}
          </div>

          {cbzPages.length > 0 && (
            <div className="flex items-center justify-between gap-4 border-t border-[#1E293B] bg-[#0A0D14] px-4 py-2.5">
              <button
                type="button"
                disabled={cbzRtl ? cbzPageIdx >= cbzPages.length - 1 : cbzPageIdx <= 0}
                onClick={() => advanceCbz(cbzRtl ? 1 : -1)}
                className="inline-flex items-center gap-1 rounded-lg border border-[#1E293B] bg-[#111622] px-3 py-1.5 text-xs font-medium text-[#F1F5F9] disabled:opacity-40 whitespace-nowrap shrink-0"
              >
                <ChevronLeft size={14} />
                {cbzRtl ? 'Next' : 'Prev'}
              </button>

              <input
                type="range"
                aria-label="Comic Page Scrubber"
                min={0}
                max={Math.max(0, cbzPages.length - 1)}
                value={cbzPageIdx}
                onChange={(e) => setCbzPageIdx(Number(e.target.value))}
                className="h-1.5 flex-1 accent-[#8B5CF6]"
              />

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const parsed = Number(cbzPageJumpInput.trim());
                  if (Number.isFinite(parsed) && parsed >= 1) {
                    const clamped = Math.min(cbzPages.length - 1, Math.max(0, Math.floor(parsed) - 1));
                    setCbzPageIdx(clamped);
                    setCbzPageJumpInput('');
                  }
                }}
                className="hidden sm:flex items-center gap-1.5 shrink-0"
              >
                <input
                  type="number"
                  min={1}
                  max={cbzPages.length}
                  value={cbzPageJumpInput}
                  onChange={(e) => setCbzPageJumpInput(e.target.value)}
                  placeholder={String(cbzPageIdx + 1)}
                  aria-label="Jump to comic page number"
                  className="h-7 w-14 rounded-md border border-[#1E293B] bg-[#111622] px-2 text-center font-mono-data tabular-nums text-xs text-white placeholder:text-[#94A3B8]"
                />
                <span className="font-mono-data tabular-nums text-xs text-[#94A3B8]">
                  / {cbzPages.length}
                </span>
              </form>

              <button
                type="button"
                disabled={cbzRtl ? cbzPageIdx <= 0 : cbzPageIdx >= cbzPages.length - 1}
                onClick={() => advanceCbz(cbzRtl ? -1 : 1)}
                className="inline-flex items-center gap-1 rounded-lg border border-[#1E293B] bg-[#111622] px-3 py-1.5 text-xs font-medium text-[#F1F5F9] disabled:opacity-40 whitespace-nowrap shrink-0"
              >
                {cbzRtl ? 'Prev' : 'Next'}
                <ChevronRight size={14} />
              </button>
            </div>
          )}
        </div>
      )}

      {/* Inline PDF / Document Viewer Modal */}
      {activePdf && (
        <div
          className="fixed inset-0 z-50 flex flex-col bg-[#07090F]"
          role="dialog"
          aria-modal="true"
          aria-label={`Document Viewer: ${activePdf.title}`}
        >
          <div className="flex items-center justify-between gap-4 border-b border-[#1E293B] bg-[#0A0D14] px-4 py-2.5">
            <div className="min-w-0">
              <p className="truncate font-display text-sm font-semibold text-[#F1F5F9]">
                {activePdf.title}
              </p>
              <p className="font-mono-data text-xs text-[#94A3B8]">
                {activePdf.extension.toUpperCase()} · {formatBytes(activePdf.sizeBytes)}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {activePdf.extension.toLowerCase() === '.pdf' && (
                <>
                  <button
                    type="button"
                    onClick={() => setPdfNightInvert((v) => !v)}
                    title="Invert PDF brightness for dark-room reading"
                    className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium whitespace-nowrap ${
                      pdfNightInvert
                        ? 'border-[#8B5CF6] bg-[#8B5CF6]/20 text-[#DDD6FE]'
                        : 'border-[#1E293B] bg-[#111622] text-[#F1F5F9] hover:bg-[#161D2D]'
                    }`}
                  >
                    <Moon size={13} />
                    Night Ink
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      try {
                        pdfIframeRef.current?.contentWindow?.print();
                      } catch {
                        // ignore cross-origin restrictions
                      }
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#111622] px-3 py-1.5 text-xs font-medium text-[#F1F5F9] hover:bg-[#161D2D] whitespace-nowrap"
                  >
                    <Printer size={13} />
                    Print
                  </button>
                </>
              )}
              <a
                href={activePdf.streamUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#111622] px-3 py-1.5 text-xs font-medium text-[#F1F5F9] hover:bg-[#161D2D]"
              >
                <ExternalLink size={13} />
                Open Raw
              </a>
              {(activePdf.downloadUrl || activePdf.streamUrl) && (
                <a
                  href={activePdf.downloadUrl || activePdf.streamUrl}
                  download={activePdf.filename}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#111622] px-3 py-1.5 text-xs font-medium text-[#F1F5F9] hover:bg-[#161D2D]"
                >
                  <Download size={13} />
                  Download
                </a>
              )}
              <button
                type="button"
                onClick={() => setActivePdf(null)}
                aria-label="Close Document Viewer"
                className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#1E293B] bg-[#111622] text-[#94A3B8] hover:text-white"
              >
                <X size={16} />
              </button>
            </div>
          </div>

          <div className="flex-1 bg-[#111622] overflow-hidden">
            {activePdf.extension.toLowerCase() === '.pdf' ? (
              <iframe
                ref={pdfIframeRef}
                src={activePdf.streamUrl}
                title={activePdf.title}
                className={`h-full w-full border-0 transition-[filter] duration-200 ${
                  pdfNightInvert ? 'invert hue-rotate-180 brightness-95' : ''
                }`}
              />
            ) : (
              <div className="flex h-full flex-col items-center justify-center p-8 text-center">
                <Headphones size={28} className="text-[#8B5CF6]" />
                <p className="mt-3 text-sm text-[#F1F5F9]">
                  Inline preview is supported for `.epub`, `.cbz`, and `.pdf`.
                </p>
                <p className="mt-1 text-xs text-[#94A3B8]">
                  Use the Download button above to save `{activePdf.filename}` locally.
                </p>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
});
