import React, { useEffect, useState } from 'react';
import {
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  FolderOpen,
  Headphones,
  Image as ImageIcon,
  List,
  Minus,
  Pause,
  Play,
  Plus,
  Search,
  X,
} from 'lucide-react';
import {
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
} from '../services/bridge';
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
}

type ReaderTheme = 'obsidian' | 'sepia' | 'paper';

export const LibraryView: React.FC<LibraryViewProps> = ({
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
}) => {
  const [filter, setFilter] = useState<'all' | 'ebooks' | 'comics' | 'audiobooks'>(initialFilter);
  const [search, setSearch] = useState('');

  useEffect(() => {
    setFilter(initialFilter);
  }, [initialFilter]);

  // Reader modal states
  const [activeEpub, setActiveEpub] = useState<MediaItem | null>(null);
  const [epubChapters, setEpubChapters] = useState<EpubChapter[]>([]);
  const [epubChapterIdx, setEpubChapterIdx] = useState(0);
  const [epubLoading, setEpubLoading] = useState(false);
  const [epubError, setEpubError] = useState<string | null>(null);
  const [epubTheme, setEpubTheme] = useState<ReaderTheme>('obsidian');
  const [epubFontSize, setEpubFontSize] = useState(17);
  const [epubSerif, setEpubSerif] = useState(true);
  const [showToc, setShowToc] = useState(true);

  const [activeCbz, setActiveCbz] = useState<MediaItem | null>(null);
  const [cbzPages, setCbzPages] = useState<CbzPageEntry[]>([]);
  const [cbzPageIdx, setCbzPageIdx] = useState(0);
  const [cbzLoading, setCbzLoading] = useState(false);
  const [cbzError, setCbzError] = useState<string | null>(null);
  const [cbzFitMode, setCbzFitMode] = useState<'height' | 'width'>('height');

  const [activePdf, setActivePdf] = useState<MediaItem | null>(null);

  const openBookItem = async (item: MediaItem) => {
    const ext = item.extension.toLowerCase().replace('.', '');
    if (ext === 'epub') {
      setActiveEpub(item);
      setEpubLoading(true);
      setEpubError(null);
      setEpubChapters([]);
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

  // Persist EPUB chapter progress
  useEffect(() => {
    if (!activeEpub || epubChapters.length === 0) return;
    onSaveReadingProgress({
      itemId: activeEpub.id,
      chapterIndex: epubChapterIdx,
      updatedAt: Date.now(),
    });
  }, [activeEpub?.id, epubChapterIdx, epubChapters.length]);

  // Persist CBZ page progress & bind keyboard arrows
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
      if (e.key === 'Escape') {
        setActiveCbz(null);
      } else if (e.key === 'ArrowRight' || e.key === 'PageDown' || e.key === ' ') {
        e.preventDefault();
        setCbzPageIdx((p) => Math.min(Math.max(0, cbzPages.length - 1), p + 1));
      } else if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
        e.preventDefault();
        setCbzPageIdx((p) => Math.max(0, p - 1));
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
  }, [activeCbz, cbzPageIdx, cbzPages.length]);

  const combined = [...books, ...audiobooks].filter((item) => {
    const ext = item.extension.toLowerCase().replace('.', '');
    if (filter === 'ebooks') return ['epub', 'pdf', 'mobi', 'azw3'].includes(ext);
    if (filter === 'comics') return ['cbz', 'cbr'].includes(ext);
    if (filter === 'audiobooks') return item.kind === 'audiobook' || ext === 'm4b';
    return true;
  });

  const filtered = combined.filter((item) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      item.title.toLowerCase().includes(q) ||
      (item.artist || '').toLowerCase().includes(q) ||
      item.filename.toLowerCase().includes(q)
    );
  });

  const currentChapter = epubChapters[epubChapterIdx];
  const currentCbzEntry = cbzPages[cbzPageIdx];
  const currentCbzSrc = activeCbz
    ? currentCbzEntry?.objectUrl || buildCbzPageImageUrl(bridgeSettings, activeCbz, cbzPageIdx)
    : '';

  const themeClasses: Record<ReaderTheme, string> = {
    obsidian: 'bg-[#0A0D14] text-[#E2E8F0]',
    sepia: 'bg-[#F4ECD8] text-[#3B2F21]',
    paper: 'bg-[#FFFFFF] text-[#111827]',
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
        <div className="grid grid-cols-2 gap-5 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
          {filtered.map((item) => {
            const isAudio = item.kind === 'audiobook' || item.extension.toLowerCase() === '.m4b';
            const isCurrentAudio = isAudio && activeAudiobook?.id === item.id;
            const audioProg = progressMap[item.id];
            const readProg = readingProgressMap[item.id];
            const audioPct =
              audioProg && audioProg.durationSec > 0
                ? Math.min(100, Math.round((audioProg.positionSec / audioProg.durationSec) * 100))
                : 0;

            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  if (isAudio) {
                    if (isCurrentAudio) onTogglePlay();
                    else onPlayAudiobook(item);
                  } else {
                    openBookItem(item);
                  }
                }}
                className="group flex flex-col text-left"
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
            );
          })}
        </div>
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
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#1E293B] bg-[#0A0D14] px-4 py-2.5">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={() => setShowToc((s) => !s)}
                className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#1E293B] bg-[#111622] text-[#F1F5F9] hover:bg-[#161D2D]"
                aria-label="Toggle Table of Contents"
              >
                <List size={16} />
              </button>
              <div className="min-w-0">
                <p className="truncate font-display text-sm font-semibold text-[#F1F5F9]">
                  {activeEpub.title}
                </p>
                <p className="font-mono-data truncate text-xs text-[#94A3B8]">
                  {epubChapters.length > 0
                    ? `Chapter ${epubChapterIdx + 1} of ${epubChapters.length}`
                    : 'EPUB Reader'}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1 rounded-lg border border-[#1E293B] bg-[#111622] p-0.5">
                {(['obsidian', 'sepia', 'paper'] as const).map((theme) => (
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
                    {theme}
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
                onClick={() => setActiveEpub(null)}
                aria-label="Close EPUB Reader"
                className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#1E293B] bg-[#111622] text-[#94A3B8] hover:text-white"
              >
                <X size={16} />
              </button>
            </div>
          </div>

          {/* Reader Body */}
          <div className="flex min-h-0 flex-1">
            {showToc && (
              <aside className="w-64 shrink-0 overflow-y-auto border-r border-[#1E293B] bg-[#07090F] p-3">
                <p className="mb-2 px-2 text-xs font-semibold text-[#94A3B8]">
                  Table of Contents
                </p>
                <div className="space-y-1">
                  {epubChapters.map((ch, idx) => (
                    <button
                      key={`${ch.id}_${idx}`}
                      type="button"
                      onClick={() => setEpubChapterIdx(idx)}
                      className={`w-full truncate rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors ${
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
            )}

            <div className={`flex-1 overflow-y-auto px-6 py-10 transition-colors ${themeClasses[epubTheme]}`}>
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
                  className={`mx-auto max-w-2xl space-y-5 leading-relaxed ${
                    epubSerif ? 'font-serif-reader' : ''
                  }`}
                  style={{ fontSize: `${epubFontSize}px` }}
                >
                  {currentChapter.blocks.map((block, idx) => {
                    if (block.tag === 'h1') {
                      return (
                        <h1 key={idx} className="font-display text-2xl font-bold pt-2">
                          {block.text}
                        </h1>
                      );
                    }
                    if (block.tag === 'h2') {
                      return (
                        <h2 key={idx} className="font-display text-xl font-semibold pt-2">
                          {block.text}
                        </h2>
                      );
                    }
                    if (block.tag === 'h3') {
                      return (
                        <h3 key={idx} className="font-display text-lg font-semibold pt-1">
                          {block.text}
                        </h3>
                      );
                    }
                    if (block.tag === 'blockquote') {
                      return (
                        <blockquote
                          key={idx}
                          className="rounded-lg border border-current/15 bg-current/5 p-4 italic opacity-90"
                        >
                          {block.text}
                        </blockquote>
                      );
                    }
                    if (block.tag === 'li') {
                      return (
                        <p key={idx} className="pl-5">
                          • {block.text}
                        </p>
                      );
                    }
                    return <p key={idx}>{block.text}</p>;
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
          </div>
        </div>
      )}

      {/* CBZ Comic Viewer Modal */}
      {activeCbz && (
        <div
          className="fixed inset-0 z-50 flex flex-col bg-[#07090F]"
          role="dialog"
          aria-modal="true"
          aria-label={`Comic Viewer: ${activeCbz.title}`}
        >
          <div className="flex items-center justify-between gap-4 border-b border-[#1E293B] bg-[#0A0D14] px-4 py-2.5">
            <div className="min-w-0">
              <p className="truncate font-display text-sm font-semibold text-[#F1F5F9]">
                {activeCbz.title}
              </p>
              <p className="font-mono-data text-xs text-[#94A3B8]">
                {cbzPages.length > 0
                  ? `Page ${cbzPageIdx + 1} of ${cbzPages.length} · Use Arrow keys`
                  : 'CBZ Viewer'}
              </p>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setCbzFitMode((m) => (m === 'height' ? 'width' : 'height'))}
                className="rounded-lg border border-[#1E293B] bg-[#111622] px-3 py-1.5 text-xs font-medium text-[#F1F5F9] whitespace-nowrap shrink-0"
              >
                Fit: {cbzFitMode === 'height' ? 'Height' : 'Width'}
              </button>

              <button
                type="button"
                onClick={() => setActiveCbz(null)}
                aria-label="Close Comic Viewer"
                className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#1E293B] bg-[#111622] text-[#94A3B8] hover:text-white"
              >
                <X size={16} />
              </button>
            </div>
          </div>

          <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-auto bg-[#05070B] p-4">
            {cbzLoading ? (
              <p className="text-sm text-[#94A3B8]">Unpacking comic archive...</p>
            ) : cbzError ? (
              <div className="max-w-md rounded-xl border border-red-500/30 bg-red-950/30 p-5 text-sm text-red-200">
                {cbzError}
              </div>
            ) : currentCbzSrc ? (
              <img
                src={currentCbzSrc}
                alt={`Page ${cbzPageIdx + 1}`}
                referrerPolicy="no-referrer"
                className={
                  cbzFitMode === 'height'
                    ? 'max-h-full w-auto rounded shadow-2xl'
                    : 'h-auto w-full max-w-4xl rounded shadow-2xl'
                }
              />
            ) : (
              <div className="flex flex-col items-center gap-2 text-[#94A3B8]">
                <ImageIcon size={28} />
                <p className="text-sm">No pages found in this CBZ archive.</p>
              </div>
            )}
          </div>

          {cbzPages.length > 0 && (
            <div className="flex items-center justify-between gap-4 border-t border-[#1E293B] bg-[#0A0D14] px-4 py-2.5">
              <button
                type="button"
                disabled={cbzPageIdx <= 0}
                onClick={() => setCbzPageIdx((p) => Math.max(0, p - 1))}
                className="inline-flex items-center gap-1 rounded-lg border border-[#1E293B] bg-[#111622] px-3 py-1.5 text-xs font-medium text-[#F1F5F9] disabled:opacity-40"
              >
                <ChevronLeft size={14} />
                Prev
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

              <button
                type="button"
                disabled={cbzPageIdx >= cbzPages.length - 1}
                onClick={() => setCbzPageIdx((p) => Math.min(cbzPages.length - 1, p + 1))}
                className="inline-flex items-center gap-1 rounded-lg border border-[#1E293B] bg-[#111622] px-3 py-1.5 text-xs font-medium text-[#F1F5F9] disabled:opacity-40"
              >
                Next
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
            <div className="flex items-center gap-2 shrink-0">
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

          <div className="flex-1 bg-[#111622]">
            {activePdf.extension.toLowerCase() === '.pdf' ? (
              <iframe
                src={activePdf.streamUrl}
                title={activePdf.title}
                className="h-full w-full border-0"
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
};
