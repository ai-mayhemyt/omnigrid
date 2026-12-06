import React, { useEffect, useState } from 'react';
import { Check, Edit3, Image as ImageIcon, RefreshCw, Trash2, Upload, X } from 'lucide-react';
import { MediaItem, ServerCatalogResponse } from '../types/omnigrid';
import { editItemMetadata } from '../services/bridge';

interface MetadataEditorModalProps {
  item: MediaItem | null;
  onClose: () => void;
  onSaved: (
    itemId: string,
    patch: Partial<MediaItem>,
    updatedCatalog?: ServerCatalogResponse
  ) => void;
}

function readImageAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Could not read selected image.'));
      }
    };
    reader.onerror = () => reject(new Error('Image upload failed.'));
    reader.readAsDataURL(file);
  });
}

export const MetadataEditorModal: React.FC<MetadataEditorModalProps> = ({
  item,
  onClose,
  onSaved,
}) => {
  const [title, setTitle] = useState('');
  const [artist, setArtist] = useState('');
  const [album, setAlbum] = useState('');
  const [year, setYear] = useState('');
  const [rating, setRating] = useState('');
  const [runtimeMin, setRuntimeMin] = useState('');
  const [tagline, setTagline] = useState('');
  const [overview, setOverview] = useState('');
  const [genresText, setGenresText] = useState('');
  const [castText, setCastText] = useState('');
  const [posterUrl, setPosterUrl] = useState('');
  const [backdropUrl, setBackdropUrl] = useState('');
  const [logoUrl, setLogoUrl] = useState('');

  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!item) return;
    setTitle(item.title || '');
    setArtist(item.artist || '');
    setAlbum(item.album || '');
    setYear(item.year ? String(item.year) : '');
    setRating(item.rating || '');
    setRuntimeMin(item.runtimeMin ? String(item.runtimeMin) : '');
    setTagline(item.tagline || '');
    setOverview(item.description || '');
    setGenresText((item.genres || []).join(', '));
    setCastText((item.cast || []).join(', '));
    setPosterUrl(item.artworkUrl || '');
    setBackdropUrl(item.backdropUrl || '');
    setLogoUrl(item.logoUrl || '');
    setError(null);
  }, [item]);

  useEffect(() => {
    if (!item) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [item, onClose]);

  if (!item) return null;

  const handleImageUpload = async (
    file: File,
    setter: React.Dispatch<React.SetStateAction<string>>
  ) => {
    if (file.size > 9 * 1024 * 1024) {
      setError('Image must be smaller than 9 MB.');
      return;
    }
    try {
      const dataUri = await readImageAsDataUrl(file);
      setter(dataUri);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to read image.');
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      setError('Title cannot be empty.');
      return;
    }

    const parsedGenres = genresText
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const parsedCast = castText
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const parsedRuntime = runtimeMin.trim() ? Number(runtimeMin) : undefined;

    setIsSaving(true);
    setError(null);

    try {
      if (item.isLocal) {
        onSaved(item.id, {
          title: title.trim(),
          artist: artist.trim() || undefined,
          album: album.trim() || undefined,
          year: year.trim() || undefined,
          rating: rating.trim() || undefined,
          runtimeMin: Number.isFinite(parsedRuntime) ? parsedRuntime : undefined,
          tagline: tagline.trim() || undefined,
          description: overview.trim() || undefined,
          genres: parsedGenres.length > 0 ? parsedGenres : undefined,
          cast: parsedCast.length > 0 ? parsedCast : undefined,
          artworkUrl: posterUrl.trim() || undefined,
          backdropUrl: backdropUrl.trim() || undefined,
          logoUrl: logoUrl.trim() || undefined,
        });
        onClose();
        return;
      }

      const res = await editItemMetadata({
        id: item.id,
        kind: item.kind,
        sourceLibrary: item.sourceLibrary,
        title: title.trim(),
        artist: artist.trim(),
        album: album.trim(),
        year: year.trim(),
        relativePath: item.relativePath,
        overview: overview.trim(),
        tagline: tagline.trim(),
        rating: rating.trim(),
        runtimeMin: Number.isFinite(parsedRuntime) ? parsedRuntime : undefined,
        genres: parsedGenres,
        cast: parsedCast,
        posterUrl: posterUrl.trim(),
        backdropUrl: backdropUrl.trim(),
        logoUrl: logoUrl.trim(),
      });

      const ts = Date.now();
      const isServerItem = item.streamUrl.startsWith('/api/server/');
      const patch: Partial<MediaItem> = {
        title: res.record.title || title.trim(),
        artist: res.record.artist || (artist.trim() || undefined),
        album: res.record.album || (album.trim() || undefined),
        year: res.record.year || (year.trim() || undefined),
        rating: res.record.rating || (rating.trim() || undefined),
        runtimeMin: res.record.runtimeMin,
        tagline: res.record.tagline || (tagline.trim() || undefined),
        description: res.record.overview || (overview.trim() || undefined),
        genres: res.record.genres,
        cast: res.record.cast,
        artworkUrl: posterUrl.trim()
          ? posterUrl.trim().startsWith('data:')
            ? posterUrl.trim()
            : isServerItem
            ? `/api/server/artwork?id=${encodeURIComponent(item.id)}&t=${ts}`
            : res.record.posterUrl || posterUrl.trim()
          : undefined,
        backdropUrl: backdropUrl.trim()
          ? backdropUrl.trim().startsWith('data:')
            ? backdropUrl.trim()
            : isServerItem
            ? `/api/server/artwork?id=${encodeURIComponent(item.id)}&variant=backdrop&t=${ts}`
            : res.record.backdropUrl || backdropUrl.trim()
          : undefined,
        logoUrl: logoUrl.trim()
          ? logoUrl.trim().startsWith('data:')
            ? logoUrl.trim()
            : isServerItem
            ? `/api/server/artwork?id=${encodeURIComponent(item.id)}&variant=logo&t=${ts}`
            : res.record.logoUrl || logoUrl.trim()
          : undefined,
      };

      onSaved(item.id, patch, res.catalog);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save metadata edits.');
    } finally {
      setIsSaving(false);
    }
  };

  const renderArtworkInput = (
    label: string,
    value: string,
    setter: React.Dispatch<React.SetStateAction<string>>,
    placeholder: string,
    previewClass: string
  ) => (
    <div className="space-y-2 rounded-xl border border-[#1E293B] bg-[#0A0D14]/80 p-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-semibold text-[#F1F5F9]">{label}</span>
        <div className="flex items-center gap-1.5">
          <label className="inline-flex cursor-pointer items-center gap-1 rounded border border-[#1E293B] bg-[#111622] px-2 py-1 text-[11px] font-medium text-[#38BDF8] hover:border-[#2563EB]">
            <Upload size={11} />
            Upload
            <input
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) handleImageUpload(file, setter);
                e.target.value = '';
              }}
            />
          </label>
          {value && (
            <button
              type="button"
              onClick={() => setter('')}
              aria-label={`Clear ${label}`}
              className="inline-flex items-center gap-1 rounded border border-[#1E293B] bg-[#111622] px-2 py-1 text-[11px] text-[#94A3B8] hover:text-red-400"
            >
              <Trash2 size={11} />
              Clear
            </button>
          )}
        </div>
      </div>

      <div className="flex items-center gap-3">
        <div
          className={`flex shrink-0 items-center justify-center overflow-hidden rounded-lg border border-[#1E293B] bg-[#07090F] ${previewClass}`}
        >
          {value ? (
            <img
              src={value}
              alt={label}
              referrerPolicy="no-referrer"
              className="h-full w-full object-contain"
            />
          ) : (
            <ImageIcon size={16} className="text-[#94A3B8]/50" />
          )}
        </div>
        <input
          type="text"
          value={value.startsWith('data:') ? '[Uploaded Local Image Data URI]' : value}
          onChange={(e) => setter(e.target.value)}
          placeholder={placeholder}
          className="h-9 min-w-0 flex-1 rounded-lg border border-[#1E293B] bg-[#07090F] px-3 font-mono-data text-xs text-[#F1F5F9] placeholder:text-[#94A3B8]/40"
        />
      </div>
    </div>
  );

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label={`Edit Metadata: ${item.title}`}
    >
      <form
        onSubmit={handleSave}
        className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-[#1E293B] bg-[#0B0F18] shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-[#1E293B] px-6 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#2563EB]/15 text-[#38BDF8]">
              <Edit3 size={17} />
            </div>
            <div>
              <h2 className="font-display text-base font-bold text-[#F1F5F9]">Edit Metadata</h2>
              <p className="font-mono-data max-w-md truncate text-[11px] text-[#94A3B8]">
                {item.relativePath || item.filename}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close Metadata Editor"
            className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#1E293B] bg-[#111622] text-[#94A3B8] hover:text-white"
          >
            <X size={16} />
          </button>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto p-6">
          {error && (
            <div className="rounded-lg border border-red-500/30 bg-red-950/30 px-4 py-2.5 text-xs text-red-200">
              {error}
            </div>
          )}

          {/* Core Text Fields */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-1.5 sm:col-span-2">
              <label className="block text-xs font-medium text-[#94A3B8]">Title</label>
              <input
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="h-10 w-full rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3 text-sm text-[#F1F5F9]"
              />
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-[#94A3B8]">
                Artist / Creator / Director
              </label>
              <input
                type="text"
                value={artist}
                onChange={(e) => setArtist(e.target.value)}
                placeholder="Optional creator or artist"
                className="h-9 w-full rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3 text-xs text-[#F1F5F9]"
              />
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-[#94A3B8]">Album / Series</label>
              <input
                type="text"
                value={album}
                onChange={(e) => setAlbum(e.target.value)}
                placeholder="Optional album or series name"
                className="h-9 w-full rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3 text-xs text-[#F1F5F9]"
              />
            </div>

            <div className="grid grid-cols-3 gap-2 sm:col-span-2">
              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-[#94A3B8]">Year</label>
                <input
                  type="text"
                  value={year}
                  onChange={(e) => setYear(e.target.value)}
                  placeholder="2025"
                  className="h-9 w-full rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3 font-mono-data text-xs text-[#F1F5F9]"
                />
              </div>
              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-[#94A3B8]">Rating</label>
                <input
                  type="text"
                  value={rating}
                  onChange={(e) => setRating(e.target.value)}
                  placeholder="8.4"
                  className="h-9 w-full rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3 font-mono-data text-xs text-[#F1F5F9]"
                />
              </div>
              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-[#94A3B8]">Runtime (min)</label>
                <input
                  type="number"
                  min={0}
                  value={runtimeMin}
                  onChange={(e) => setRuntimeMin(e.target.value)}
                  placeholder="120"
                  className="h-9 w-full rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3 font-mono-data text-xs text-[#F1F5F9]"
                />
              </div>
            </div>

            <div className="space-y-1.5 sm:col-span-2">
              <label className="block text-xs font-medium text-[#94A3B8]">Tagline</label>
              <input
                type="text"
                value={tagline}
                onChange={(e) => setTagline(e.target.value)}
                placeholder="Short theatrical tagline..."
                className="h-9 w-full rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3 text-xs text-[#F1F5F9]"
              />
            </div>

            <div className="space-y-1.5 sm:col-span-2">
              <label className="block text-xs font-medium text-[#94A3B8]">
                Description / Overview
              </label>
              <textarea
                rows={3}
                value={overview}
                onChange={(e) => setOverview(e.target.value)}
                placeholder="Synopsis or notes..."
                className="w-full rounded-lg border border-[#1E293B] bg-[#0A0D14] p-3 text-xs leading-relaxed text-[#F1F5F9]"
              />
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-[#94A3B8]">
                Genres (comma-separated)
              </label>
              <input
                type="text"
                value={genresText}
                onChange={(e) => setGenresText(e.target.value)}
                placeholder="Sci-Fi, Action, Thriller"
                className="h-9 w-full rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3 text-xs text-[#F1F5F9]"
              />
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-[#94A3B8]">
                Cast / Credits (comma-separated)
              </label>
              <input
                type="text"
                value={castText}
                onChange={(e) => setCastText(e.target.value)}
                placeholder="Actor One, Actor Two"
                className="h-9 w-full rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3 text-xs text-[#F1F5F9]"
              />
            </div>
          </div>

          {/* Jellyfin-Style Artwork Overrides (Poster, Horizontal Backdrop, ClearLogo) */}
          <div className="space-y-3">
            <p className="font-display text-xs font-semibold uppercase tracking-wide text-[#94A3B8]">
              Artwork &amp; Logos (URL or Upload Image)
            </p>
            {renderArtworkInput(
              'Primary Poster / Cover Art',
              posterUrl,
              setPosterUrl,
              'https://... or upload an image file',
              'h-16 w-12'
            )}
            {renderArtworkInput(
              'Horizontal Thumbnail / Backdrop (16:9)',
              backdropUrl,
              setBackdropUrl,
              'https://... wide 16:9 backdrop image URL',
              'h-12 w-20'
            )}
            {renderArtworkInput(
              'Transparent Film / Show ClearLogo (PNG)',
              logoUrl,
              setLogoUrl,
              'https://... transparent PNG title logo URL',
              'h-12 w-24'
            )}
          </div>
        </div>

        <div className="flex items-center justify-end gap-3 border-t border-[#1E293B] bg-[#07090F] px-6 py-4">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-[#1E293B] bg-[#111622] px-4 py-2 text-xs font-medium text-[#CBD5E1] hover:text-white"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={isSaving}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#2563EB] px-5 py-2 text-xs font-semibold text-white hover:bg-[#1D4ED8] disabled:opacity-50"
          >
            {isSaving ? <RefreshCw size={14} className="animate-spin" /> : <Check size={14} />}
            {isSaving ? 'Saving Metadata...' : 'Save Metadata'}
          </button>
        </div>
      </form>
    </div>
  );
};
