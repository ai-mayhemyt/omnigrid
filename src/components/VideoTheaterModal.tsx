import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Captions,
  Download,
  Maximize2,
  PictureInPicture2,
  Play,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { MediaItem, PlaybackProgress } from '../types/omnigrid';
import { formatBytes, groupCinemaByFolder } from '../utils/format';

interface VideoTheaterModalProps {
  activeVideo: MediaItem | null;
  playlistItems: MediaItem[];
  progressMap: Record<string, PlaybackProgress>;
  onSelectVideo: (item: MediaItem | null) => void;
  onSaveProgress: (progress: PlaybackProgress) => void;
}

export const VideoTheaterModal: React.FC<VideoTheaterModalProps> = ({
  activeVideo,
  playlistItems,
  progressMap,
  onSelectVideo,
  onSaveProgress,
}) => {
  const [playbackRate, setPlaybackRate] = useState(1);
  const [subtitlesEnabled, setSubtitlesEnabled] = useState(true);
  const [localSubUrl, setLocalSubUrl] = useState<string | null>(null);
  const [muted, setMuted] = useState(false);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const subInputRef = useRef<HTMLInputElement | null>(null);

  const activeGroup = useMemo(() => {
    if (!activeVideo) return null;
    const groups = groupCinemaByFolder(playlistItems);
    return groups.find((g) => g.items.some((i) => i.id === activeVideo.id)) || null;
  }, [activeVideo, playlistItems]);

  useEffect(() => {
    setLocalSubUrl(null);
    const el = videoRef.current;
    if (!el || !activeVideo) return;

    const saved = progressMap[activeVideo.id];
    const handleLoaded = () => {
      if (saved && saved.positionSec > 5 && saved.positionSec < (el.duration || Infinity) - 10) {
        el.currentTime = saved.positionSec;
      }
      el.playbackRate = playbackRate;
    };

    el.addEventListener('loadedmetadata', handleLoaded);
    return () => el.removeEventListener('loadedmetadata', handleLoaded);
  }, [activeVideo?.id]);

  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.playbackRate = playbackRate;
    }
  }, [playbackRate]);

  useEffect(() => {
    if (!activeVideo) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) {
        return;
      }
      const el = videoRef.current;
      if (!el) return;
      if (e.key === 'Escape') {
        onSelectVideo(null);
      } else if (e.key === ' ' || e.key === 'k') {
        e.preventDefault();
        if (el.paused) el.play().catch(() => {});
        else el.pause();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        el.currentTime = Math.min(el.duration || el.currentTime + 10, el.currentTime + 10);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        el.currentTime = Math.max(0, el.currentTime - 10);
      } else if (e.key === 'f') {
        e.preventDefault();
        el.requestFullscreen?.().catch(() => {});
      } else if (e.key === 'm') {
        e.preventDefault();
        el.muted = !el.muted;
        setMuted(el.muted);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeVideo, onSelectVideo]);

  if (!activeVideo) return null;

  const activeTrackUrl = localSubUrl || activeVideo.subtitleUrl;

  const handleTimeUpdate = () => {
    const el = videoRef.current;
    if (!el || !Number.isFinite(el.duration) || el.duration <= 0) return;
    onSaveProgress({
      itemId: activeVideo.id,
      kind: 'cinema',
      title: activeVideo.title,
      subtitle: activeVideo.relativePath,
      artworkUrl: activeVideo.artworkUrl,
      positionSec: el.currentTime,
      durationSec: el.duration,
      updatedAt: Date.now(),
    });
  };

  const handleAttachSubtitle = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setLocalSubUrl(URL.createObjectURL(file));
    setSubtitlesEnabled(true);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col bg-[#05070B]/98 backdrop-blur-md"
      role="dialog"
      aria-modal="true"
      aria-label={`Playing ${activeVideo.title}`}
    >
      <div className="flex items-center justify-between gap-4 border-b border-[#1E293B] px-5 py-3">
        <div className="min-w-0">
          <p className="truncate font-display text-base font-semibold text-[#F1F5F9]">
            {activeVideo.title}
          </p>
          <p className="font-mono-data truncate text-xs text-[#94A3B8]">
            {activeVideo.relativePath} · {formatBytes(activeVideo.sizeBytes)}
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <input
            ref={subInputRef}
            type="file"
            accept=".vtt,.srt"
            onChange={handleAttachSubtitle}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => subInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#111622] px-3 py-1.5 text-xs font-medium text-[#F1F5F9] hover:bg-[#161D2D] whitespace-nowrap shrink-0"
          >
            <Captions size={14} />
            Load Subtitle
          </button>

          {activeTrackUrl && (
            <button
              type="button"
              onClick={() => setSubtitlesEnabled((s) => !s)}
              className={`rounded-lg border px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 ${
                subtitlesEnabled
                  ? 'border-[#2563EB] bg-[#2563EB]/20 text-[#F1F5F9]'
                  : 'border-[#1E293B] bg-[#111622] text-[#94A3B8]'
              }`}
            >
              CC {subtitlesEnabled ? 'On' : 'Off'}
            </button>
          )}

          <select
            aria-label="Playback Speed"
            value={playbackRate}
            onChange={(e) => setPlaybackRate(Number(e.target.value))}
            className="h-8 rounded-lg border border-[#1E293B] bg-[#111622] px-2 font-mono-data text-xs text-[#F1F5F9]"
          >
            <option value={0.75}>0.75x</option>
            <option value={1}>1.0x</option>
            <option value={1.25}>1.25x</option>
            <option value={1.5}>1.5x</option>
            <option value={2}>2.0x</option>
          </select>

          <button
            type="button"
            onClick={() => {
              const el = videoRef.current;
              if (el) {
                el.muted = !el.muted;
                setMuted(el.muted);
              }
            }}
            aria-label={muted ? 'Unmute' : 'Mute'}
            className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#1E293B] bg-[#111622] text-[#94A3B8] hover:text-[#F1F5F9]"
          >
            {muted ? <VolumeX size={15} /> : <Volume2 size={15} />}
          </button>

          <button
            type="button"
            onClick={() => videoRef.current?.requestPictureInPicture?.().catch(() => {})}
            aria-label="Picture in Picture"
            className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#1E293B] bg-[#111622] text-[#94A3B8] hover:text-[#F1F5F9]"
          >
            <PictureInPicture2 size={15} />
          </button>

          <button
            type="button"
            onClick={() => videoRef.current?.requestFullscreen?.().catch(() => {})}
            aria-label="Fullscreen"
            className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#1E293B] bg-[#111622] text-[#94A3B8] hover:text-[#F1F5F9]"
          >
            <Maximize2 size={15} />
          </button>

          {activeVideo.downloadUrl && (
            <a
              href={activeVideo.downloadUrl}
              download={activeVideo.filename}
              className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#1E293B] bg-[#111622] text-[#94A3B8] hover:text-[#F1F5F9]"
              aria-label="Download Video"
            >
              <Download size={15} />
            </a>
          )}

          <button
            type="button"
            onClick={() => onSelectVideo(null)}
            aria-label="Close Theater Player"
            className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#1E293B] bg-[#111622] text-[#94A3B8] hover:text-white"
          >
            <X size={16} />
          </button>
        </div>
      </div>

      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        <div className="flex flex-1 items-center justify-center bg-black p-4">
          <video
            ref={videoRef}
            key={activeVideo.streamUrl}
            src={activeVideo.streamUrl}
            controls
            autoPlay
            playsInline
            crossOrigin="anonymous"
            onTimeUpdate={handleTimeUpdate}
            className="max-h-full w-full max-w-6xl rounded-lg bg-black shadow-2xl"
          >
            {activeTrackUrl && subtitlesEnabled && (
              <track kind="subtitles" src={activeTrackUrl} default label="Subtitles" />
            )}
          </video>
        </div>

        {activeGroup && activeGroup.items.length > 1 && (
          <aside className="w-full shrink-0 overflow-y-auto border-t border-[#1E293B] bg-[#0A0D14] p-4 lg:w-80 lg:border-t-0 lg:border-l">
            <h3 className="font-display mb-3 text-sm font-semibold text-[#F1F5F9]">
              {activeGroup.folder}
            </h3>
            <div className="space-y-1.5">
              {activeGroup.items.map((ep, idx) => {
                const isCurrent = ep.id === activeVideo.id;
                return (
                  <button
                    key={ep.id}
                    type="button"
                    onClick={() => onSelectVideo(ep)}
                    className={`flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-xs transition-colors ${
                      isCurrent
                        ? 'bg-[#2563EB]/20 text-white'
                        : 'text-[#94A3B8] hover:bg-[#111622] hover:text-[#F1F5F9]'
                    }`}
                  >
                    <span className="font-mono-data w-5 shrink-0 text-[#94A3B8]">
                      {isCurrent ? <Play size={12} className="text-[#2563EB]" /> : idx + 1}
                    </span>
                    <span className="truncate font-medium">{ep.title}</span>
                  </button>
                );
              })}
            </div>
          </aside>
        )}
      </div>
    </div>
  );
};
