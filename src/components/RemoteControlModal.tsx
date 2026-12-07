import React, { useEffect, useState } from 'react';
import {
  Cast,
  FastForward,
  Pause,
  Play,
  RefreshCw,
  Rewind,
  SkipBack,
  SkipForward,
  Tv,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { MediaItem, RemoteControlCommand, RemoteDeviceSession } from '../types/omnigrid';
import { fetchRemoteDevices, sendRemoteCommand } from '../services/bridge-mega';
import { formatDuration } from '../utils/format';

interface RemoteControlModalProps {
  isOpen: boolean;
  localDeviceId: string;
  allItems: MediaItem[];
  onClose: () => void;
}

export const RemoteControlModal: React.FC<RemoteControlModalProps> = ({
  isOpen,
  localDeviceId,
  allItems,
  onClose,
}) => {
  const [devices, setDevices] = useState<RemoteDeviceSession[]>([]);
  const [selectedId, setSelectedId] = useState<string>('');
  const [castQuery, setCastQuery] = useState('');
  const [notice, setNotice] = useState<string | null>(null);

  const load = async () => {
    const list = await fetchRemoteDevices();
    setDevices(list);
    if (!selectedId && list.length > 0) {
      const other = list.find((d) => d.deviceId !== localDeviceId) || list[0];
      setSelectedId(other.deviceId);
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    void load();
    const timer = window.setInterval(load, 4000);
    return () => window.clearInterval(timer);
  }, [isOpen]);

  if (!isOpen) return null;

  const target = devices.find((d) => d.deviceId === selectedId) || null;

  const dispatch = async (
    action: RemoteControlCommand['action'],
    value?: number,
    mediaId?: string
  ) => {
    if (!target) return;
    try {
      await sendRemoteCommand({
        targetDeviceId: target.deviceId,
        action,
        value,
        mediaId,
        senderName: 'Mobile Remote',
      });
      setNotice(`Sent ${action} to ${target.name}`);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Unable to send command');
    }
  };

  const castCandidates = castQuery.trim()
    ? allItems
        .filter((i) => i.title.toLowerCase().includes(castQuery.toLowerCase()))
        .slice(0, 6)
    : [];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-md">
      <div className="w-full max-w-xl overflow-hidden rounded-2xl border border-[#1E293B] bg-[#0B0F18] shadow-2xl">
        <div className="flex items-center justify-between border-b border-[#1E293B] px-5 py-4">
          <div className="flex items-center gap-2.5">
            <Cast size={18} className="text-[#38BDF8]" />
            <div>
              <h2 className="font-display text-base font-bold text-white">
                Phone-to-TV Remote Control
              </h2>
              <p className="text-[11px] text-[#94A3B8]">
                Control playback or cast media to any open OmniGrid screen
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={load}
              className="rounded-lg border border-[#1E293B] bg-[#111622] p-2 text-[#94A3B8] hover:text-white"
              title="Refresh active screens"
            >
              <RefreshCw size={14} />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-[#1E293B] bg-[#111622] p-2 text-[#94A3B8] hover:text-white"
            >
              <X size={15} />
            </button>
          </div>
        </div>

        <div className="p-5 space-y-5 max-h-[80vh] overflow-y-auto">
          <div>
            <p className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-[#94A3B8]">
              Active Screens ({devices.length})
            </p>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {devices.map((d) => (
                <button
                  key={d.deviceId}
                  type="button"
                  onClick={() => setSelectedId(d.deviceId)}
                  className={`flex items-center gap-3 rounded-xl border p-3 text-left transition ${
                    selectedId === d.deviceId
                      ? 'border-[#38BDF8] bg-[#2563EB]/15'
                      : 'border-[#1E293B] bg-[#111622]'
                  }`}
                >
                  <Tv size={18} className="text-[#38BDF8] shrink-0" />
                  <div className="min-w-0">
                    <p className="truncate text-xs font-semibold text-white">
                      {d.name} {d.deviceId === localDeviceId ? '(This Device)' : ''}
                    </p>
                    <p className="truncate text-[11px] text-[#94A3B8]">
                      {d.nowPlayingTitle || d.platform}
                    </p>
                  </div>
                </button>
              ))}
            </div>
          </div>

          {target && (
            <div className="rounded-xl border border-[#1E293B] bg-[#111622] p-4 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-[11px] uppercase tracking-wider text-[#38BDF8]">Now Controlling</p>
                  <p className="truncate font-display text-sm font-bold text-white">
                    {target.nowPlayingTitle || 'Idle on Hub'}
                  </p>
                </div>
                {typeof target.positionSec === 'number' && typeof target.durationSec === 'number' && (
                  <span className="font-mono-data text-xs text-[#94A3B8]">
                    {formatDuration(target.positionSec)} / {formatDuration(target.durationSec)}
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => dispatch('prev')}
                  className="rounded-xl border border-[#1E293B] bg-[#0B0F18] p-3 text-[#CBD5E1] hover:text-white"
                  title="Previous"
                >
                  <SkipBack size={18} />
                </button>
                <button
                  type="button"
                  onClick={() => dispatch('seek', Math.max(0, (target.positionSec || 0) - 15))}
                  className="rounded-xl border border-[#1E293B] bg-[#0B0F18] p-3 text-[#CBD5E1] hover:text-white"
                  title="Rewind 15s"
                >
                  <Rewind size={18} />
                </button>
                <button
                  type="button"
                  onClick={() => dispatch(target.paused ? 'play' : 'pause')}
                  className="rounded-xl bg-[#2563EB] px-6 py-3 text-white hover:bg-[#1D4ED8]"
                >
                  {target.paused ? <Play size={20} fill="currentColor" /> : <Pause size={20} />}
                </button>
                <button
                  type="button"
                  onClick={() => dispatch('seek', (target.positionSec || 0) + 15)}
                  className="rounded-xl border border-[#1E293B] bg-[#0B0F18] p-3 text-[#CBD5E1] hover:text-white"
                  title="Forward 15s"
                >
                  <FastForward size={18} />
                </button>
                <button
                  type="button"
                  onClick={() => dispatch('next')}
                  className="rounded-xl border border-[#1E293B] bg-[#0B0F18] p-3 text-[#CBD5E1] hover:text-white"
                  title="Next"
                >
                  <SkipForward size={18} />
                </button>
              </div>

              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => dispatch('mute')}
                  className="rounded-lg border border-[#1E293B] bg-[#0B0F18] p-2 text-[#94A3B8] hover:text-white"
                >
                  <VolumeX size={15} />
                </button>
                <Volume2 size={15} className="text-[#94A3B8]" />
                <input
                  type="range"
                  min={0}
                  max={100}
                  defaultValue={Math.round((target.volume ?? 0.9) * 100)}
                  onChange={(e) => dispatch('volume', Number(e.target.value) / 100)}
                  className="flex-1 accent-[#38BDF8]"
                />
              </div>

              <div className="border-t border-[#1E293B] pt-3 space-y-2">
                <label className="block text-[11px] font-semibold text-[#94A3B8]">
                  Cast / Play Media on {target.name}
                </label>
                <input
                  type="text"
                  value={castQuery}
                  onChange={(e) => setCastQuery(e.target.value)}
                  placeholder="Type movie, track, or video title to cast..."
                  className="h-9 w-full rounded-lg border border-[#1E293B] bg-[#07090F] px-3 text-xs text-white"
                />
                {castCandidates.length > 0 && (
                  <div className="space-y-1">
                    {castCandidates.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          dispatch('load_item', undefined, item.id);
                          setCastQuery('');
                        }}
                        className="flex w-full items-center justify-between rounded-lg border border-[#1E293B] bg-[#0B0F18] px-3 py-2 text-left text-xs text-white hover:border-[#38BDF8]"
                      >
                        <span className="truncate">{item.title}</span>
                        <span className="ml-2 text-[10px] uppercase text-[#38BDF8]">Cast</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {notice && (
            <p className="rounded-lg border border-[#38BDF8]/30 bg-[#38BDF8]/10 px-3 py-2 text-xs text-[#BAE6FD]">
              {notice}
            </p>
          )}
        </div>
      </div>
    </div>
  );
};
