import React, { useEffect, useRef, useState } from 'react';
import { Maximize2, Move, Pause, Play, Volume2, VolumeX, X } from 'lucide-react';
import { MediaItem } from '../types/omnigrid';

interface VideoMiniPlayerProps {
  item: MediaItem | null;
  resumeTimeSec: number;
  onExpand: (currentSec: number) => void;
  onClose: () => void;
  onProgressTick?: (currentSec: number, durationSec: number) => void;
}

export const VideoMiniPlayer: React.FC<VideoMiniPlayerProps> = ({
  item,
  resumeTimeSec,
  onExpand,
  onClose,
  onProgressTick,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [isPlaying, setIsPlaying] = useState(true);
  const [muted, setMuted] = useState(false);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const dragRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(
    null
  );

  useEffect(() => {
    const el = videoRef.current;
    if (!el || !item) return;
    if (resumeTimeSec > 1) {
      const seek = () => {
        if (Math.abs(el.currentTime - resumeTimeSec) > 1.5) {
          el.currentTime = resumeTimeSec;
        }
      };
      el.addEventListener('loadedmetadata', seek, { once: true });
    }
    el.play().catch(() => {});
  }, [item?.id, resumeTimeSec]);

  useEffect(() => {
    const onPointerMove = (e: PointerEvent) => {
      if (!dragRef.current) return;
      setOffset({
        x: dragRef.current.origX + (e.clientX - dragRef.current.startX),
        y: dragRef.current.origY + (e.clientY - dragRef.current.startY),
      });
    };
    const onPointerUp = () => {
      dragRef.current = null;
    };
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
    };
  }, []);

  if (!item) return null;

  return (
    <div
      className="fixed right-3 bottom-[calc(4.5rem+env(safe-area-inset-bottom,0px))] z-40 w-64 sm:w-80 max-w-[calc(100vw-1.5rem)] overflow-hidden rounded-2xl border border-[#334155] bg-[#07090F] shadow-2xl lg:right-4 lg:bottom-20"
      style={{ transform: `translate3d(${offset.x}px, ${offset.y}px, 0)` }}
    >
      <div
        onPointerDown={(e) => {
          dragRef.current = {
            startX: e.clientX,
            startY: e.clientY,
            origX: offset.x,
            origY: offset.y,
          };
        }}
        className="flex touch-none cursor-grab items-center justify-between gap-2 border-b border-[#1E293B] bg-[#0B0F18] px-3 py-2 active:cursor-grabbing"
      >
        <div className="flex min-w-0 items-center gap-1.5">
          <Move size={13} className="shrink-0 text-[#94A3B8]" />
          <p className="truncate text-xs font-semibold text-[#F1F5F9]">{item.title}</p>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => onExpand(videoRef.current?.currentTime || resumeTimeSec)}
            aria-label="Expand Mini-Player"
            className="flex h-8 w-8 sm:h-6 sm:w-6 items-center justify-center rounded-md text-[#94A3B8] hover:bg-[#1E293B] hover:text-white"
          >
            <Maximize2 size={13} />
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Mini-Player"
            className="flex h-8 w-8 sm:h-6 sm:w-6 items-center justify-center rounded-md text-[#94A3B8] hover:bg-[#1E293B] hover:text-white"
          >
            <X size={13} />
          </button>
        </div>
      </div>

      <div className="relative aspect-video bg-black">
        <video
          ref={videoRef}
          src={item.streamUrl}
          autoPlay
          playsInline
          muted={muted}
          onPlay={() => setIsPlaying(true)}
          onPause={() => setIsPlaying(false)}
          onTimeUpdate={(e) => {
            const v = e.currentTarget;
            if (v.duration > 0) onProgressTick?.(v.currentTime, v.duration);
          }}
          className="h-full w-full object-contain"
        />
        <div className="absolute inset-x-0 bottom-0 flex items-center justify-between bg-gradient-to-t from-black/85 to-transparent px-3 py-2">
          <button
            type="button"
            onClick={() => {
              const v = videoRef.current;
              if (!v) return;
              if (v.paused) v.play().catch(() => {});
              else v.pause();
            }}
            aria-label={isPlaying ? 'Pause' : 'Play'}
            className="flex h-7 w-7 items-center justify-center rounded-full bg-white text-[#07090F]"
          >
            {isPlaying ? <Pause size={13} /> : <Play size={13} />}
          </button>
          <button
            type="button"
            onClick={() => {
              const v = videoRef.current;
              if (!v) return;
              v.muted = !v.muted;
              setMuted(v.muted);
            }}
            aria-label={muted ? 'Unmute' : 'Mute'}
            className="flex h-7 w-7 items-center justify-center rounded-full bg-black/60 text-white"
          >
            {muted ? <VolumeX size={13} /> : <Volume2 size={13} />}
          </button>
        </div>
      </div>
    </div>
  );
};
