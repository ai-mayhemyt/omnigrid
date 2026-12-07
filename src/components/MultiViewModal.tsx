import React, { useState } from 'react';
import { LayoutGrid, Volume2, VolumeX, X } from 'lucide-react';
import { LiveTvChannel, MediaItem } from '../types/omnigrid';

interface MultiViewModalProps {
  isOpen: boolean;
  channels: LiveTvChannel[];
  videos: MediaItem[];
  onClose: () => void;
}

export const MultiViewModal: React.FC<MultiViewModalProps> = ({
  isOpen,
  channels,
  videos,
  onClose,
}) => {
  const [tileCount, setTileCount] = useState<2 | 4>(4);
  const [focusedTile, setFocusedTile] = useState(0);
  const [selections, setSelections] = useState<string[]>(() =>
    channels.slice(0, 4).map((c) => `tv:${c.id}`)
  );

  if (!isOpen) return null;

  const resolveTile = (key: string) => {
    if (key.startsWith('tv:')) {
      const ch = channels.find((c) => c.id === key.slice(3));
      if (ch) {
        return {
          title: ch.name,
          src: `/api/livetv/stream?url=${encodeURIComponent(ch.url)}`,
        };
      }
    }
    if (key.startsWith('vid:')) {
      const v = videos.find((x) => x.id === key.slice(4));
      if (v) return { title: v.title, src: v.streamUrl };
    }
    return null;
  };

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-black p-3 sm:p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#1E293B] bg-[#0B0F18] px-4 py-2.5">
        <div className="flex items-center gap-2.5">
          <LayoutGrid size={18} className="text-[#38BDF8]" />
          <h2 className="font-display text-sm font-bold text-white">
            Multi-View Split Screen ({tileCount} Tiles)
          </h2>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setTileCount(2)}
            className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
              tileCount === 2 ? 'bg-[#2563EB] text-white' : 'bg-[#111622] text-[#94A3B8]'
            }`}
          >
            Dual (2)
          </button>
          <button
            type="button"
            onClick={() => setTileCount(4)}
            className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
              tileCount === 4 ? 'bg-[#2563EB] text-white' : 'bg-[#111622] text-[#94A3B8]'
            }`}
          >
            Quad (4)
          </button>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-[#1E293B] bg-[#111622] p-2 text-[#94A3B8] hover:text-white"
          >
            <X size={16} />
          </button>
        </div>
      </div>

      <div
        className={`grid flex-1 gap-3 ${
          tileCount === 2 ? 'grid-cols-1 md:grid-cols-2' : 'grid-cols-1 sm:grid-cols-2 grid-rows-2'
        }`}
      >
        {Array.from({ length: tileCount }).map((_, idx) => {
          const sel = selections[idx] || '';
          const resolved = resolveTile(sel);
          const isAudioFocused = focusedTile === idx;
          return (
            <div
              key={idx}
              className={`relative flex flex-col overflow-hidden rounded-xl border bg-[#0A0D14] ${
                isAudioFocused ? 'border-[#38BDF8] shadow-[0_0_20px_rgba(56,189,248,0.2)]' : 'border-[#1E293B]'
              }`}
            >
              <div className="flex items-center justify-between gap-2 border-b border-[#1E293B] bg-[#111622] px-3 py-1.5">
                <select
                  value={sel}
                  onChange={(e) =>
                    setSelections((prev) => {
                      const next = [...prev];
                      next[idx] = e.target.value;
                      return next;
                    })
                  }
                  className="max-w-[72%] rounded border border-[#1E293B] bg-[#07090F] px-2 py-1 text-xs text-white"
                >
                  <option value="">Select stream or video...</option>
                  {channels.slice(0, 60).map((c) => (
                    <option key={`tv:${c.id}`} value={`tv:${c.id}`}>
                      TV · {c.name}
                    </option>
                  ))}
                  {videos.slice(0, 40).map((v) => (
                    <option key={`vid:${v.id}`} value={`vid:${v.id}`}>
                      Video · {v.title}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => setFocusedTile(idx)}
                  className={`inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-semibold ${
                    isAudioFocused
                      ? 'bg-[#38BDF8] text-[#04141A]'
                      : 'bg-[#0B0F18] text-[#94A3B8] hover:text-white'
                  }`}
                >
                  {isAudioFocused ? <Volume2 size={12} /> : <VolumeX size={12} />}
                  {isAudioFocused ? 'Audio On' : 'Muted'}
                </button>
              </div>
              <div className="relative flex-1 bg-black">
                {resolved ? (
                  <video
                    src={resolved.src}
                    autoPlay
                    playsInline
                    muted={!isAudioFocused}
                    controls
                    className="h-full w-full object-contain"
                  />
                ) : (
                  <div className="flex h-full items-center justify-center text-xs text-[#64748B]">
                    Pick a channel or video above
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
