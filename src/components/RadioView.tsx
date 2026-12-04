import React, { useState } from 'react';
import {
  Car,
  Image as ImageIcon,
  Pause,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import { RadioNowPlaying, RadioStation } from '../types/omnigrid';
import { MediaArtwork } from './MediaArtwork';

interface RadioViewProps {
  stations: RadioStation[];
  activeStation: RadioStation | null;
  nowPlaying: RadioNowPlaying | null;
  isPlaying: boolean;
  isRefreshingMeta: boolean;
  pollIntervalSec: number;
  hiddenCount?: number;
  onPlayStation: (station: RadioStation) => void;
  onTogglePlay: () => void;
  onRefreshNowPlaying: () => void;
  onAddCustomStation: (station: Omit<RadioStation, 'id' | 'isCustom'>) => void;
  onDeleteStation: (id: string) => void;
  onUpdateStationLogo: (id: string, logoUrl: string) => void;
  onRestoreHiddenPresets?: () => void;
}

export const RadioView: React.FC<RadioViewProps> = ({
  stations,
  activeStation,
  nowPlaying,
  isPlaying,
  isRefreshingMeta,
  pollIntervalSec,
  hiddenCount = 0,
  onPlayStation,
  onTogglePlay,
  onRefreshNowPlaying,
  onAddCustomStation,
  onDeleteStation,
  onUpdateStationLogo,
  onRestoreHiddenPresets,
}) => {
  const [showAddForm, setShowAddForm] = useState(false);
  const [newName, setNewName] = useState('');
  const [newUrl, setNewUrl] = useState('');
  const [newTags, setNewTags] = useState('');
  const [newLogoUrl, setNewLogoUrl] = useState('');

  const [editingLogoId, setEditingLogoId] = useState<string | null>(null);
  const [logoDraft, setLogoDraft] = useState('');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim() || !newUrl.trim()) return;
    onAddCustomStation({
      name: newName.trim(),
      url: newUrl.trim(),
      tags: newTags.trim() || 'Custom Stream',
      favicon: newLogoUrl.trim() || undefined,
    });
    setNewName('');
    setNewUrl('');
    setNewTags('');
    setNewLogoUrl('');
    setShowAddForm(false);
  };

  const handleSaveLogo = (stationId: string) => {
    onUpdateStationLogo(stationId, logoDraft.trim());
    setEditingLogoId(null);
    setLogoDraft('');
  };

  // Prioritize dynamic song album cover art when ICY metadata resolves it,
  // falling back cleanly to the station's custom logo / favicon.
  const displayArt =
    nowPlaying?.artworkUrl || nowPlaying?.stationFavicon || activeStation?.favicon;
  const stationLogo = activeStation?.favicon || nowPlaying?.stationFavicon;
  const hasSongArt = Boolean(nowPlaying?.artworkUrl);

  const displayTrack =
    nowPlaying?.trackTitle ||
    nowPlaying?.streamTitle ||
    (activeStation ? 'Tuning live stream metadata...' : 'Select a broadcast to tune');
  const displayArtist =
    nowPlaying?.artist ||
    nowPlaying?.stationName ||
    activeStation?.name ||
    'Live ICY Radio Deck';

  return (
    <div className="space-y-8 pb-10">
      {/* Immersive CarPlay / Tidal Blurred-Artwork Stage */}
      <section className="relative overflow-hidden rounded-2xl border border-[#1E293B] bg-[#0B0E15] p-6 md:p-8">
        {displayArt && (
          <img
            src={displayArt}
            alt=""
            aria-hidden="true"
            referrerPolicy="no-referrer"
            className="absolute inset-0 h-full w-full scale-125 object-cover opacity-20 blur-3xl transition-opacity duration-700"
          />
        )}
        <div className="absolute inset-0 bg-gradient-to-r from-[#0A0D14]/90 via-[#0A0D14]/70 to-[#0A0D14]/85" />

        <div className="relative z-10 grid grid-cols-1 gap-8 lg:grid-cols-12 lg:items-center">
          <div className="relative lg:col-span-4 xl:col-span-3">
            <MediaArtwork
              src={displayArt}
              alt={displayTrack}
              kind="radio"
              className="w-full rounded-2xl border border-white/10 shadow-2xl"
              aspectClass="aspect-square"
              iconSize={44}
            />
            {hasSongArt && stationLogo && stationLogo !== displayArt && (
              <img
                src={stationLogo}
                alt={activeStation?.name || 'Station Logo'}
                referrerPolicy="no-referrer"
                className="absolute right-3 bottom-3 h-11 w-11 rounded-lg border border-white/20 bg-[#0A0D14]/90 object-cover shadow-lg"
              />
            )}
          </div>

          <div className="flex flex-col justify-between space-y-6 lg:col-span-8 xl:col-span-9">
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-xs font-medium text-[#F59E0B]">
                  <span>
                    {activeStation
                      ? nowPlaying?.icySupported
                        ? 'Live ICY Broadcast'
                        : 'Live Audio Broadcast'
                      : 'Radio Tuners Ready'}
                  </span>
                  {nowPlaying?.bitrate && (
                    <span className="font-mono-data text-[#CBD5E1]">
                      · {nowPlaying.bitrate} kbps
                    </span>
                  )}
                  {nowPlaying?.contentType && (
                    <span className="font-mono-data text-[#CBD5E1]">
                      · {nowPlaying.contentType}
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  {activeStation && (
                    <button
                      type="button"
                      onClick={onRefreshNowPlaying}
                      disabled={isRefreshingMeta}
                      className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-black/40 px-3.5 py-1.5 text-xs font-medium text-[#F1F5F9] backdrop-blur-md hover:bg-white/10 disabled:opacity-50 whitespace-nowrap shrink-0"
                    >
                      <RefreshCw size={13} className={isRefreshingMeta ? 'animate-spin' : ''} />
                      Refresh Art
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setShowAddForm((v) => !v)}
                    className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-black/40 px-3.5 py-1.5 text-xs font-medium text-[#F1F5F9] backdrop-blur-md hover:bg-white/10 whitespace-nowrap shrink-0"
                  >
                    <Plus size={14} />
                    Add Station
                  </button>
                </div>
              </div>

              <h1
                className="font-display text-3xl font-extrabold tracking-tight text-white md:text-4xl"
                style={{ textWrap: 'balance' }}
              >
                {displayTrack}
              </h1>

              <div className="flex items-center gap-2.5">
                {stationLogo && (
                  <img
                    src={stationLogo}
                    alt=""
                    referrerPolicy="no-referrer"
                    className="h-6 w-6 shrink-0 rounded border border-white/15 bg-[#0A0D14] object-cover"
                  />
                )}
                <p className="text-base text-[#CBD5E1] md:text-lg">
                  {displayArtist}
                  {activeStation && displayArtist !== activeStation.name
                    ? ` · ${activeStation.name}`
                    : ''}
                </p>
              </div>

              {nowPlaying?.streamTitle && (
                <p className="font-mono-data text-xs text-[#94A3B8]">
                  ICY StreamTitle · {nowPlaying.streamTitle}
                </p>
              )}
            </div>

            <div className="flex flex-col gap-4 border-t border-white/10 pt-5 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-3">
                {activeStation ? (
                  <button
                    type="button"
                    onClick={onTogglePlay}
                    className="inline-flex h-11 items-center gap-2 rounded-full bg-[#F59E0B] px-6 text-sm font-semibold text-[#07090F] transition-transform hover:scale-[1.03] hover:bg-[#FBBF24] whitespace-nowrap shrink-0"
                  >
                    {isPlaying ? (
                      <Pause size={16} fill="currentColor" />
                    ) : (
                      <Play size={16} fill="currentColor" />
                    )}
                    {isPlaying ? 'Pause Stream' : 'Resume Stream'}
                  </button>
                ) : (
                  stations[0] && (
                    <button
                      type="button"
                      onClick={() => onPlayStation(stations[0])}
                      className="inline-flex h-11 items-center gap-2 rounded-full bg-[#F59E0B] px-6 text-sm font-semibold text-[#07090F] transition-transform hover:scale-[1.03] hover:bg-[#FBBF24] whitespace-nowrap shrink-0"
                    >
                      <Play size={16} fill="currentColor" />
                      Tune {stations[0].name}
                    </button>
                  )
                )}
              </div>

              <div className="flex items-center gap-2 text-xs text-[#CBD5E1]">
                <Car size={16} className="shrink-0 text-[#F59E0B]" />
                <span>
                  CarPlay / Lockscreen artwork sync every{' '}
                  <span className="font-mono-data text-white">{pollIntervalSec}s</span>
                </span>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Add Custom Station Form */}
      {showAddForm && (
        <form
          onSubmit={handleSubmit}
          className="grid grid-cols-1 gap-3 rounded-xl border border-[#1E293B] bg-[#111622] p-5 md:grid-cols-6"
        >
          <input
            type="text"
            required
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="Station Name (e.g. Radio Paradise)"
            className="h-10 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3 text-sm text-[#F1F5F9] placeholder:text-[#94A3B8]/60 md:col-span-2"
          />
          <input
            type="url"
            required
            value={newUrl}
            onChange={(e) => setNewUrl(e.target.value)}
            placeholder="Stream URL (MP3/AAC/.pls/.m3u)"
            className="h-10 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3 text-sm text-[#F1F5F9] placeholder:text-[#94A3B8]/60 md:col-span-2"
          />
          <input
            type="url"
            value={newLogoUrl}
            onChange={(e) => setNewLogoUrl(e.target.value)}
            placeholder="Logo URL (optional)"
            className="h-10 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3 text-sm text-[#F1F5F9] placeholder:text-[#94A3B8]/60"
          />
          <div className="flex gap-2">
            <input
              type="text"
              value={newTags}
              onChange={(e) => setNewTags(e.target.value)}
              placeholder="Genre"
              className="h-10 min-w-0 flex-1 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3 text-sm text-[#F1F5F9] placeholder:text-[#94A3B8]/60"
            />
            <button
              type="submit"
              className="h-10 rounded-lg bg-[#F59E0B] px-4 text-xs font-semibold text-[#07090F] hover:bg-[#FBBF24] whitespace-nowrap shrink-0"
            >
              Save
            </button>
          </div>
        </form>
      )}

      {/* Streaming-Style Station Shelf */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-xl font-bold text-[#F1F5F9]">Broadcast Stations</h2>
            <p className="text-xs text-[#94A3B8]">
              Set custom station logos anytime — live track album art automatically overlays when
              a song is playing.
            </p>
          </div>
          {hiddenCount > 0 && onRestoreHiddenPresets && (
            <button
              type="button"
              onClick={onRestoreHiddenPresets}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#111622] px-3 py-1.5 text-xs font-medium text-[#CBD5E1] hover:text-white"
            >
              <RotateCcw size={13} />
              Restore {hiddenCount} Removed Preset{hiddenCount === 1 ? '' : 's'}
            </button>
          )}
        </div>

        {stations.length === 0 ? (
          <div className="rounded-xl border border-[#1E293B] bg-[#111622] p-12 text-center text-sm text-[#94A3B8]">
            No radio stations configured. Add a custom stream URL above or restore removed presets.
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-5 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
            {stations.map((station) => {
              const isCurrent = activeStation?.id === station.id;
              const isEditingLogo = editingLogoId === station.id;
              const cardArt = isCurrent && nowPlaying?.artworkUrl ? nowPlaying.artworkUrl : station.favicon;

              return (
                <div key={station.id} className="group relative text-left">
                  <button
                    type="button"
                    onClick={() => (isCurrent ? onTogglePlay() : onPlayStation(station))}
                    className="w-full text-left"
                  >
                    <div
                      className={`relative overflow-hidden rounded-xl border bg-[#111622] ${
                        isCurrent ? 'border-[#F59E0B]' : 'border-[#1E293B]'
                      }`}
                    >
                      <MediaArtwork
                        src={cardArt}
                        alt={station.name}
                        kind="radio"
                        aspectClass="aspect-square"
                        className="transition-transform duration-300 group-hover:scale-105"
                      />
                      {isCurrent && nowPlaying?.artworkUrl && station.favicon && (
                        <img
                          src={station.favicon}
                          alt=""
                          referrerPolicy="no-referrer"
                          className="absolute bottom-3 left-3 h-8 w-8 rounded-md border border-white/20 bg-[#0A0D14]/90 object-cover shadow"
                        />
                      )}
                      <div
                        className={`absolute right-3 bottom-3 flex h-11 w-11 items-center justify-center rounded-full bg-[#F59E0B] text-[#07090F] shadow-xl transition-all ${
                          isCurrent
                            ? 'translate-y-0 opacity-100'
                            : 'translate-y-2 opacity-0 group-hover:translate-y-0 group-hover:opacity-100'
                        }`}
                      >
                        {isCurrent && isPlaying ? (
                          <Pause size={17} fill="currentColor" />
                        ) : (
                          <Play size={17} fill="currentColor" />
                        )}
                      </div>
                    </div>
                    <p className="mt-2.5 truncate text-sm font-semibold text-[#F1F5F9]">
                      {station.name}
                    </p>
                    <p className="truncate text-xs text-[#94A3B8]">
                      {station.tags || 'Live Radio'}
                    </p>
                  </button>

                  {/* Station Card Actions (Edit Logo & Delete — works on all stations & touch devices) */}
                  <div className="absolute top-2.5 right-2.5 flex items-center gap-1.5 opacity-90 transition-opacity sm:opacity-0 sm:group-hover:opacity-100">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        if (isEditingLogo) {
                          setEditingLogoId(null);
                        } else {
                          setEditingLogoId(station.id);
                          setLogoDraft(station.favicon || '');
                        }
                      }}
                      title="Set Station Logo URL"
                      aria-label={`Set logo for ${station.name}`}
                      className="flex h-7 w-7 items-center justify-center rounded-full bg-black/75 text-[#CBD5E1] backdrop-blur-md hover:text-[#F59E0B]"
                    >
                      <ImageIcon size={13} />
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onDeleteStation(station.id);
                      }}
                      title="Delete Station"
                      aria-label={`Delete ${station.name}`}
                      className="flex h-7 w-7 items-center justify-center rounded-full bg-black/75 text-[#CBD5E1] backdrop-blur-md hover:text-red-400"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>

                  {isEditingLogo && (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        handleSaveLogo(station.id);
                      }}
                      className="mt-2 space-y-2 rounded-lg border border-[#1E293B] bg-[#111622] p-2.5"
                    >
                      <input
                        type="url"
                        value={logoDraft}
                        onChange={(e) => setLogoDraft(e.target.value)}
                        placeholder="https://... logo URL"
                        className="h-8 w-full rounded border border-[#1E293B] bg-[#0A0D14] px-2 text-xs text-[#F1F5F9]"
                      />
                      <div className="flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => setEditingLogoId(null)}
                          className="rounded px-2 py-1 text-[11px] text-[#94A3B8] hover:text-white"
                        >
                          Cancel
                        </button>
                        <button
                          type="submit"
                          className="rounded bg-[#F59E0B] px-2.5 py-1 text-[11px] font-semibold text-[#07090F] hover:bg-[#FBBF24]"
                        >
                          Save Logo
                        </button>
                      </div>
                    </form>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
};
