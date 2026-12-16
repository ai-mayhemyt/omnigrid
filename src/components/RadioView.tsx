import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Bookmark,
  CalendarClock,
  Car,
  Check,
  CircleDot,
  Clock,
  Copy,
  Download,
  Edit3,
  Globe,
  History,
  Image as ImageIcon,
  Pause,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Server,
  Shuffle,
  Square,
  Star,
  Trash2,
  Upload,
  UserCheck,
  X,
} from 'lucide-react';
import {
  RadioDirectoryStation,
  RadioHistoryEntry,
  RadioIcyNowPlaying,
  RadioNowPlaying,
  RadioPresetSlot,
  RadioRecordingEntry,
  RadioShowSchedule,
  RadioStation,
  StreamHealthResult,
} from '../types/omnigrid';
import {
  checkStreamsHealth,
  fetchRadioRecordings,
  startRadioRecording,
  stopRadioRecording,
} from '../services/bridge-pro';
import {
  createRadioSchedule,
  deleteRadioSchedule,
  fetchRadioHistory,
  fetchRadioIcyNowPlaying,
  fetchRadioPresets,
  fetchRadioSchedules,
  saveRadioPreset,
  searchRadioDirectory,
} from '../services/bridge-mega';
import { MediaArtwork } from './MediaArtwork';

interface RadioViewProps {
  stations: RadioStation[];
  activeStation: RadioStation | null;
  nowPlaying: RadioNowPlaying | null;
  isPlaying: boolean;
  isRefreshingMeta: boolean;
  isSyncingBridge?: boolean;
  pollIntervalSec: number;
  hiddenCount?: number;
  sleepRemainingSec?: number | null;
  onSetSleepMinutes?: (min: number) => void;
  onCancelSleep?: () => void;
  onOpenArtist?: (artistName: string) => void;
  onSendToGrabber?: (query: string) => void;
  onPlayStation: (station: RadioStation) => void;
  onTogglePlay: () => void;
  onRefreshNowPlaying: () => void;
  onSyncBridge?: () => void;
  onAddCustomStation: (station: Omit<RadioStation, 'id' | 'isCustom'>) => void;
  onDeleteStation: (id: string) => void;
  onUpdateStation: (id: string, updates: Partial<RadioStation>) => void;
  onRestoreHiddenPresets?: () => void;
}

export const RadioView: React.FC<RadioViewProps> = ({
  stations,
  activeStation,
  nowPlaying,
  isPlaying,
  isRefreshingMeta,
  isSyncingBridge = false,
  pollIntervalSec,
  hiddenCount = 0,
  sleepRemainingSec = null,
  onSetSleepMinutes,
  onCancelSleep,
  onOpenArtist,
  onSendToGrabber,
  onPlayStation,
  onTogglePlay,
  onRefreshNowPlaying,
  onSyncBridge,
  onAddCustomStation,
  onDeleteStation,
  onUpdateStation,
  onRestoreHiddenPresets,
}) => {
  const [radioTab, setRadioTab] = useState<'stations' | 'directory' | 'schedules' | 'history'>('stations');
  const [stationSearch, setStationSearch] = useState('');
  const [tagFilter, setTagFilter] = useState<string>('All');
  const [copiedTrack, setCopiedTrack] = useState(false);
  const [favOnly, setFavOnly] = useState(false);
  const [favStationIds, setFavStationIds] = useState<Record<string, boolean>>(() => {
    try {
      const raw = localStorage.getItem('omnigrid_radio_favs_v1');
      return raw ? (JSON.parse(raw) as Record<string, boolean>) : {};
    } catch {
      return {};
    }
  });
  const [showAddForm, setShowAddForm] = useState(false);
  const [newName, setNewName] = useState('');
  const [newUrl, setNewUrl] = useState('');
  const [newTags, setNewTags] = useState('');
  const [newLogoUrl, setNewLogoUrl] = useState('');

  const toggleFavStation = (stationId: string) => {
    setFavStationIds((prev) => {
      const next = { ...prev };
      if (next[stationId]) {
        delete next[stationId];
      } else {
        next[stationId] = true;
      }
      try {
        localStorage.setItem('omnigrid_radio_favs_v1', JSON.stringify(next));
      } catch {
        // Ignore storage quota errors
      }
      return next;
    });
  };

  const favCount = useMemo(
    () => stations.filter((s) => Boolean(favStationIds[s.id])).length,
    [stations, favStationIds]
  );

  const stationTagChips = useMemo(() => {
    const counts = new Map<string, number>();
    for (const s of stations) {
      for (const raw of (s.tags || '').split(/[,·/|]+/)) {
        const clean = raw.trim();
        if (clean.length >= 2 && clean.length <= 24) {
          counts.set(clean, (counts.get(clean) || 0) + 1);
        }
      }
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)
      .map(([tag]) => tag);
  }, [stations]);

  const filteredStations = useMemo(() => {
    const q = stationSearch.trim().toLowerCase();
    const t = tagFilter !== 'All' ? tagFilter.toLowerCase() : '';
    return stations
      .filter((s) => {
        if (favOnly && !favStationIds[s.id]) return false;
        if (t && !(s.tags || '').toLowerCase().includes(t)) return false;
        if (!q) return true;
        return (
          s.name.toLowerCase().includes(q) ||
          (s.tags || '').toLowerCase().includes(q) ||
          s.url.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => Number(Boolean(favStationIds[b.id])) - Number(Boolean(favStationIds[a.id])));
  }, [stations, stationSearch, tagFilter, favOnly, favStationIds]);

  const handlePlayRandomStation = () => {
    const pool = filteredStations.length > 0 ? filteredStations : stations;
    if (pool.length === 0) return;
    const candidates = pool.length > 1 ? pool.filter((s) => s.id !== activeStation?.id) : pool;
    const pick = candidates[Math.floor(Math.random() * candidates.length)];
    if (pick) onPlayStation(pick);
  };

  // Full Station Edit Modal State
  const [editingStation, setEditingStation] = useState<RadioStation | null>(null);
  const [editName, setEditName] = useState('');
  const [editUrl, setEditUrl] = useState('');
  const [editBackupUrl, setEditBackupUrl] = useState('');
  const [editFavicon, setEditFavicon] = useState('');
  const [editTags, setEditTags] = useState('');

  // Stream Recording & Health Checker
  const [recordings, setRecordings] = useState<RadioRecordingEntry[]>([]);
  const [recordingBusy, setRecordingBusy] = useState(false);
  const [recNotice, setRecNotice] = useState<string | null>(null);
  const [healthMap, setHealthMap] = useState<Record<string, StreamHealthResult>>({});
  const [checkingHealth, setCheckingHealth] = useState(false);

  // Mega Radio State (ICY live, Presets 1-12, Directory, Schedules, History)
  const [liveIcy, setLiveIcy] = useState<RadioIcyNowPlaying | null>(null);
  const [historyList, setHistoryList] = useState<RadioHistoryEntry[]>([]);
  const [historySearch, setHistorySearch] = useState('');
  const [copiedHistory, setCopiedHistory] = useState(false);
  const m3uImportRef = React.useRef<HTMLInputElement | null>(null);
  const [presets, setPresets] = useState<RadioPresetSlot[]>([]);
  const [schedules, setSchedules] = useState<RadioShowSchedule[]>([]);
  const [dirQuery, setDirQuery] = useState('');
  const [dirCountry, setDirCountry] = useState('');
  const [dirResults, setDirResults] = useState<RadioDirectoryStation[]>([]);
  const [dirLoading, setDirLoading] = useState(false);

  const [schedTitle, setSchedTitle] = useState('');
  const [schedHour, setSchedHour] = useState(20);
  const [schedDur, setSchedDur] = useState(60);
  const [schedSplit, setSchedSplit] = useState(true);

  useEffect(() => {
    fetchRadioRecordings().then(setRecordings);
    fetchRadioPresets().then(setPresets);
    fetchRadioHistory().then(setHistoryList);
    fetchRadioSchedules().then(setSchedules);
  }, []);

  useEffect(() => {
    if (!activeStation) {
      setLiveIcy(null);
      return;
    }
    fetchRadioIcyNowPlaying(activeStation.url, activeStation.id, activeStation.name).then((np) => {
      if (np) {
        setLiveIcy(np);
        fetchRadioHistory().then(setHistoryList);
      }
    });
  }, [activeStation?.id, activeStation?.url]);

  const filteredHistory = useMemo(() => {
    const q = historySearch.trim().toLowerCase();
    if (!q) return historyList;
    return historyList.filter(
      (h) =>
        h.streamTitle.toLowerCase().includes(q) ||
        h.stationName.toLowerCase().includes(q) ||
        (h.artist || '').toLowerCase().includes(q)
    );
  }, [historyList, historySearch]);

  const handleExportStationsM3u = () => {
    if (stations.length === 0) return;
    const lines = ['#EXTM3U'];
    for (const s of stations) {
      const attrs = [
        s.favicon ? `tvg-logo="${s.favicon.replace(/"/g, '')}"` : '',
        s.tags ? `group-title="${s.tags.replace(/"/g, '')}"` : '',
      ]
        .filter(Boolean)
        .join(' ');
      lines.push(`#EXTINF:-1${attrs ? ` ${attrs}` : ''},${s.name}`);
      lines.push(s.url);
    }
    const blob = new Blob([`${lines.join('\n')}\n`], { type: 'audio/x-mpegurl;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'omnigrid-radio-stations.m3u';
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    setRecNotice(`Exported ${stations.length} radio station${stations.length === 1 ? '' : 's'} to M3U.`);
  };

  const handleImportStationsM3u = async (file: File) => {
    try {
      const text = await file.text();
      const lines = text.split(/\r?\n/).map((l) => l.trim());
      const existing = new Set(stations.map((s) => s.url.trim().toLowerCase()));
      let pendingTitle = '';
      let pendingTags = '';
      let pendingLogo = '';
      let added = 0;

      for (const line of lines) {
        if (!line) continue;
        if (line.startsWith('#EXTINF:')) {
          const commaIdx = line.indexOf(',');
          const headerPart = commaIdx >= 0 ? line.slice(0, commaIdx) : line;
          pendingTitle = commaIdx >= 0 ? line.slice(commaIdx + 1).trim() : '';
          const grpMatch = headerPart.match(/group-title="([^"]*)"/i);
          const logoMatch = headerPart.match(/tvg-logo="([^"]*)"/i);
          pendingTags = grpMatch?.[1]?.trim() || '';
          pendingLogo = logoMatch?.[1]?.trim() || '';
          continue;
        }
        if (line.startsWith('#')) continue;
        if (/^https?:\/\//i.test(line)) {
          if (!existing.has(line.toLowerCase())) {
            existing.add(line.toLowerCase());
            let fallbackName = 'Imported Station';
            try {
              fallbackName = new URL(line).hostname.replace(/^www\./, '');
            } catch {
              // ignore
            }
            onAddCustomStation({
              name: pendingTitle || fallbackName,
              url: line,
              tags: pendingTags || 'Imported M3U',
              favicon: pendingLogo || undefined,
            });
            added += 1;
          }
          pendingTitle = '';
          pendingTags = '';
          pendingLogo = '';
        }
      }
      setRecNotice(
        added > 0
          ? `Imported ${added} new radio station${added === 1 ? '' : 's'} from ${file.name}.`
          : `No new stations found in ${file.name}.`
      );
    } catch {
      setRecNotice('Unable to read M3U playlist file.');
    }
  };

  const activeRecording = activeStation
    ? recordings.find((r) => r.stationId === activeStation.id && r.status === 'recording')
    : undefined;

  const handleToggleRecordStation = async () => {
    if (!activeStation) return;
    setRecordingBusy(true);
    setRecNotice(null);
    try {
      if (activeRecording) {
        const list = await stopRadioRecording(activeRecording.id);
        setRecordings(list);
        setRecNotice(`Saved radio capture to Music / Radio Recordings.`);
      } else {
        const res = await startRadioRecording({
          stationId: activeStation.id,
          stationName: activeStation.name,
          url: activeStation.url,
        });
        setRecordings(res.recordings);
        setRecNotice(`Recording "${activeStation.name}" to MP3...`);
      }
    } catch (err) {
      setRecNotice(err instanceof Error ? err.message : 'Recording failed');
    } finally {
      setRecordingBusy(false);
    }
  };

  const handleCheckStationHealth = async () => {
    setCheckingHealth(true);
    try {
      const results = await checkStreamsHealth(
        stations.slice(0, 35).map((s) => ({ id: s.id, url: s.url }))
      );
      const next: Record<string, StreamHealthResult> = {};
      for (const r of results) next[r.id] = r;
      setHealthMap(next);
    } finally {
      setCheckingHealth(false);
    }
  };

  const handleSearchDirectory = async (e: React.FormEvent) => {
    e.preventDefault();
    setDirLoading(true);
    try {
      const list = await searchRadioDirectory({
        q: dirQuery.trim() || undefined,
        country: dirCountry.trim() || undefined,
      });
      setDirResults(list);
    } finally {
      setDirLoading(false);
    }
  };

  const handleCreateRadioSched = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeStation || !schedTitle.trim()) return;
    const list = await createRadioSchedule({
      stationId: activeStation.id,
      stationName: activeStation.name,
      streamUrl: activeStation.url,
      showTitle: schedTitle.trim(),
      dayOfWeek: -1,
      hour: schedHour,
      minute: 0,
      durationMinutes: schedDur,
      autoSplitBySong: schedSplit,
    });
    setSchedules(list);
    setSchedTitle('');
  };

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

  const openEditStation = (station: RadioStation) => {
    setEditingStation(station);
    setEditName(station.name);
    setEditUrl(station.url);
    setEditBackupUrl(station.backupUrl || '');
    setEditFavicon(station.favicon || '');
    setEditTags(station.tags || '');
  };

  const handleSaveStationEdit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingStation || !editName.trim() || !editUrl.trim()) return;
    onUpdateStation(editingStation.id, {
      name: editName.trim(),
      url: editUrl.trim(),
      backupUrl: editBackupUrl.trim() || undefined,
      favicon: editFavicon.trim() || undefined,
      tags: editTags.trim() || 'Live Radio',
    });
    setEditingStation(null);
  };

  const handleLogoUpload = (file: File) => {
    if (file.size > 4 * 1024 * 1024) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setEditFavicon(reader.result);
      }
    };
    reader.readAsDataURL(file);
  };

  // Prioritize dynamic song album cover art when ICY metadata resolves it,
  // falling back cleanly to the station's custom logo / favicon.
  const displayArt =
    nowPlaying?.artworkUrl || nowPlaying?.stationFavicon || activeStation?.favicon;
  const stationLogo = activeStation?.favicon || nowPlaying?.stationFavicon;
  const hasSongArt = Boolean(nowPlaying?.artworkUrl);

  const displayTrack =
    nowPlaying?.trackTitle ||
    liveIcy?.track ||
    nowPlaying?.streamTitle ||
    liveIcy?.streamTitle ||
    (activeStation ? 'Tuning live stream metadata...' : 'Select a broadcast to tune');
  const displayArtist =
    nowPlaying?.artist ||
    liveIcy?.artist ||
    nowPlaying?.stationName ||
    activeStation?.name ||
    'Live ICY Radio Deck';

  return (
    <div className="space-y-6 pb-10">
      {/* Car-Style 1-12 Quick Preset Dial */}
      <div className="flex items-center gap-1.5 overflow-x-auto rounded-xl border border-[#1E293B] bg-[#0B0E15] p-2 no-scrollbar">
        <span className="px-2 text-[10px] font-bold uppercase tracking-wider text-[#F59E0B] shrink-0">
          FM Presets
        </span>
        {Array.from({ length: 12 }).map((_, i) => {
          const slot = i + 1;
          const mapped = presets.find((p) => p.slot === slot);
          const st = mapped ? stations.find((s) => s.id === mapped.stationId) : stations[i];
          const isPinned = Boolean(mapped);
          const isCur = st && activeStation?.id === st.id;
          return (
            <button
              key={slot}
              type="button"
              onClick={() => {
                if (st) onPlayStation(st);
              }}
              onContextMenu={(e) => {
                e.preventDefault();
                if (activeStation) saveRadioPreset(slot, activeStation.id).then(setPresets);
              }}
              title={
                st
                  ? `Preset ${slot}: ${st.name} (Right-click to pin current station)`
                  : `Right-click to pin current station to #${slot}`
              }
              className={`flex min-w-[92px] shrink-0 items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-left text-[11px] transition ${
                isCur
                  ? 'border-[#F59E0B] bg-[#F59E0B]/20 text-white'
                  : 'border-[#1E293B] bg-[#111622] text-[#CBD5E1] hover:border-[#F59E0B]/50'
              }`}
            >
              <span className="font-mono-data text-[10px] font-bold text-[#F59E0B]">{slot}</span>
              <span className="truncate">{st ? st.name : 'Empty'}</span>
              {isPinned && <Bookmark size={9} className="shrink-0 text-[#F59E0B]" />}
            </button>
          );
        })}
      </div>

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

                <div className="flex flex-wrap items-center gap-2">
                  {activeStation && (
                    <button
                      type="button"
                      onClick={() => {
                        onRefreshNowPlaying();
                        fetchRadioIcyNowPlaying(
                          activeStation.url,
                          activeStation.id,
                          activeStation.name
                        ).then((np) => {
                          if (np) {
                            setLiveIcy(np);
                            fetchRadioHistory().then(setHistoryList);
                          }
                        });
                      }}
                      disabled={isRefreshingMeta}
                      className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-black/40 px-3.5 py-1.5 text-xs font-medium text-[#F1F5F9] backdrop-blur-md hover:bg-white/10 disabled:opacity-50 whitespace-nowrap shrink-0"
                    >
                      <RefreshCw size={13} className={isRefreshingMeta ? 'animate-spin' : ''} />
                      Refresh ICY
                    </button>
                  )}
                  {activeStation && onSendToGrabber && liveIcy?.streamTitle && (
                    <button
                      type="button"
                      onClick={() => onSendToGrabber(liveIcy.streamTitle)}
                      className="inline-flex items-center gap-1.5 rounded-full border border-[#06B6D4]/40 bg-[#06B6D4]/15 px-3.5 py-1.5 text-xs font-medium text-[#67E8F9] hover:bg-[#06B6D4]/25 whitespace-nowrap shrink-0"
                    >
                      <Download size={13} />
                      Grab Song
                    </button>
                  )}
                  {activeStation && (liveIcy?.streamTitle || nowPlaying?.streamTitle || nowPlaying?.trackTitle) && (
                    <button
                      type="button"
                      onClick={() => {
                        const txt =
                          liveIcy?.streamTitle ||
                          nowPlaying?.streamTitle ||
                          `${nowPlaying?.artist ? `${nowPlaying.artist} - ` : ''}${nowPlaying?.trackTitle || ''}`;
                        if (!txt.trim()) return;
                        navigator.clipboard?.writeText(txt.trim()).catch(() => {});
                        setCopiedTrack(true);
                        window.setTimeout(() => setCopiedTrack(false), 2000);
                      }}
                      className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-black/40 px-3.5 py-1.5 text-xs font-medium text-[#F1F5F9] backdrop-blur-md hover:bg-white/10 whitespace-nowrap shrink-0"
                    >
                      {copiedTrack ? <Check size={13} className="text-emerald-400" /> : <Copy size={13} />}
                      {copiedTrack ? 'Copied Track' : 'Copy Track'}
                    </button>
                  )}
                  {onOpenArtist &&
                    displayArtist &&
                    displayArtist !== activeStation?.name &&
                    displayArtist !== 'Live ICY Radio Deck' && (
                      <button
                        type="button"
                        onClick={() => onOpenArtist(displayArtist)}
                        className="inline-flex items-center gap-1.5 rounded-full border border-[#A78BFA]/40 bg-[#A78BFA]/15 px-3.5 py-1.5 text-xs font-medium text-[#DDD6FE] hover:bg-[#A78BFA]/25 whitespace-nowrap shrink-0"
                      >
                        <UserCheck size={13} />
                        Artist Hub
                      </button>
                    )}
                  {onSyncBridge && (
                    <button
                      type="button"
                      onClick={onSyncBridge}
                      disabled={isSyncingBridge}
                      className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-black/40 px-3.5 py-1.5 text-xs font-medium text-[#F1F5F9] backdrop-blur-md hover:bg-white/10 disabled:opacity-50 whitespace-nowrap shrink-0"
                    >
                      <Server size={13} className={isSyncingBridge ? 'animate-pulse text-[#F59E0B]' : 'text-[#F59E0B]'} />
                      Sync MediaGrabber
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

              {(nowPlaying?.streamTitle || liveIcy?.streamTitle) && (
                <p className="font-mono-data text-xs text-[#94A3B8]">
                  ICY StreamTitle · {liveIcy?.streamTitle || nowPlaying?.streamTitle}
                  {liveIcy?.bitrateKbps ? ` · ${liveIcy.bitrateKbps} kbps` : ''}
                </p>
              )}
            </div>

            <div className="flex flex-col gap-4 border-t border-white/10 pt-5 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex flex-wrap items-center gap-3">
                {activeStation ? (
                  <>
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
                    <button
                      type="button"
                      disabled={recordingBusy}
                      onClick={handleToggleRecordStation}
                      className={`inline-flex h-11 items-center gap-2 rounded-full border px-4 text-xs font-semibold transition-colors ${
                        activeRecording
                          ? 'border-rose-500 bg-rose-600 text-white'
                          : 'border-white/15 bg-black/45 text-white hover:border-rose-400'
                      }`}
                    >
                      {activeRecording ? <Square size={13} fill="currentColor" /> : <CircleDot size={14} className="text-rose-400" />}
                      {activeRecording ? 'Stop REC' : 'Record MP3'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const emptySlot =
                          Array.from({ length: 12 }, (_, idx) => idx + 1).find(
                            (n) => !presets.some((p) => p.slot === n)
                          ) || 1;
                        saveRadioPreset(emptySlot, activeStation.id).then(setPresets);
                      }}
                      className="inline-flex h-11 items-center gap-1.5 rounded-full border border-white/15 bg-black/45 px-3.5 text-xs font-medium text-[#FCD34D] hover:border-[#F59E0B]"
                    >
                      <Bookmark size={13} /> Pin Preset
                    </button>
                  </>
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
                {onSetSleepMinutes && (
                  <button
                    type="button"
                    onClick={() =>
                      sleepRemainingSec !== null && onCancelSleep ? onCancelSleep() : onSetSleepMinutes(30)
                    }
                    className={`inline-flex h-11 items-center gap-1.5 rounded-full border px-3.5 text-xs font-medium ${
                      sleepRemainingSec !== null
                        ? 'border-[#8B5CF6] bg-[#8B5CF6]/25 text-white'
                        : 'border-white/15 bg-black/45 text-[#CBD5E1]'
                    }`}
                  >
                    <Clock size={13} />
                    {sleepRemainingSec !== null ? `Sleep ${Math.ceil(sleepRemainingSec / 60)}m` : 'Sleep 30m'}
                  </button>
                )}
                <button
                  type="button"
                  disabled={checkingHealth || stations.length === 0}
                  onClick={handleCheckStationHealth}
                  className="inline-flex h-11 items-center gap-1.5 rounded-full border border-white/15 bg-black/45 px-4 text-xs font-medium text-[#CBD5E1] hover:text-white disabled:opacity-50"
                >
                  <Activity size={14} className={checkingHealth ? 'animate-pulse text-cyan-400' : 'text-cyan-400'} />
                  {checkingHealth ? 'Checking...' : 'Check Health'}
                </button>
              </div>

              <div className="flex items-center gap-2 text-xs text-[#CBD5E1]">
                <Car size={16} className="shrink-0 text-[#F59E0B]" />
                <span>
                  {recNotice ? (
                    <span className="text-rose-300">{recNotice}</span>
                  ) : (
                    <>
                      CarPlay / Lockscreen artwork sync every{' '}
                      <span className="font-mono-data text-white">{pollIntervalSec}s</span>
                    </>
                  )}
                </span>
              </div>
            </div>
            {Object.keys(healthMap).length > 0 && (
              <div className="mt-3 flex flex-wrap items-center gap-2 text-[11px]">
                <span className="text-emerald-400 font-semibold">
                  Online: {Object.values(healthMap).filter((h) => h.online).length}
                </span>
                <span className="text-rose-400 font-semibold">
                  Offline: {Object.values(healthMap).filter((h) => !h.online).length}
                </span>
              </div>
            )}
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

      {/* Sub-navigation Tabs */}
      <div className="flex flex-wrap items-center gap-2">
        {[
          { id: 'stations', label: `Broadcast Stations (${stations.length})`, icon: Server },
          { id: 'directory', label: 'Global Directory', icon: Globe },
          { id: 'schedules', label: `Show Recorder (${schedules.length})`, icon: CalendarClock },
          { id: 'history', label: `Heard on Air (${historyList.length})`, icon: History },
        ].map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setRadioTab(t.id as typeof radioTab)}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3.5 py-2 text-xs font-semibold transition ${
                radioTab === t.id
                  ? 'border-[#F59E0B] bg-[#F59E0B] text-[#07090F]'
                  : 'border-[#1E293B] bg-[#111622] text-[#CBD5E1] hover:border-[#334155]'
              }`}
            >
              <Icon size={13} />
              {t.label}
            </button>
          );
        })}
      </div>

      {radioTab === 'directory' ? (
        <section className="space-y-4 rounded-2xl border border-[#1E293B] bg-[#111622] p-5">
          <form onSubmit={handleSearchDirectory} className="grid grid-cols-1 gap-2 sm:grid-cols-4">
            <div className="relative sm:col-span-2">
              <Search size={14} className="absolute top-1/2 left-3 -translate-y-1/2 text-[#94A3B8]" />
              <input
                type="text"
                value={dirQuery}
                onChange={(e) => setDirQuery(e.target.value)}
                placeholder="Search 30,000+ world radio stations (e.g. synthwave, BBC, jazz)..."
                className="h-9 w-full rounded-lg border border-[#1E293B] bg-[#07090F] pl-9 pr-3 text-xs text-white"
              />
            </div>
            <input
              type="text"
              value={dirCountry}
              onChange={(e) => setDirCountry(e.target.value)}
              placeholder="Country (optional, e.g. Japan)"
              className="h-9 rounded-lg border border-[#1E293B] bg-[#07090F] px-3 text-xs text-white"
            />
            <button
              type="submit"
              disabled={dirLoading}
              className="h-9 rounded-lg bg-[#F59E0B] px-4 text-xs font-bold text-[#07090F] hover:bg-[#FBBF24] disabled:opacity-50"
            >
              {dirLoading ? 'Searching...' : 'Search World Radio'}
            </button>
          </form>

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            {dirResults.map((ds) => (
              <div
                key={ds.stationuuid}
                className="flex items-center justify-between gap-3 rounded-xl border border-[#1E293B] bg-[#0A0D14] p-3"
              >
                <div className="min-w-0">
                  <p className="truncate text-xs font-semibold text-white">{ds.name}</p>
                  <p className="truncate text-[11px] text-[#94A3B8]">
                    {[ds.country, ds.codec, ds.bitrate ? `${ds.bitrate}k` : ''].filter(Boolean).join(' · ')}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    onAddCustomStation({
                      name: ds.name,
                      url: ds.url,
                      tags: ds.tags || ds.country || 'World Radio',
                      favicon: ds.favicon || undefined,
                    })
                  }
                  className="shrink-0 rounded-lg bg-[#F59E0B]/20 px-2.5 py-1.5 text-[11px] font-semibold text-[#FCD34D] hover:bg-[#F59E0B]/30"
                >
                  + Save
                </button>
              </div>
            ))}
          </div>
        </section>
      ) : radioTab === 'schedules' ? (
        <section className="space-y-4 rounded-2xl border border-[#1E293B] bg-[#111622] p-5">
          <form onSubmit={handleCreateRadioSched} className="grid grid-cols-1 gap-3 sm:grid-cols-5">
            <input
              type="text"
              required
              value={schedTitle}
              onChange={(e) => setSchedTitle(e.target.value)}
              placeholder={
                activeStation ? `Show title on ${activeStation.name}...` : 'Tune a station first...'
              }
              className="sm:col-span-2 h-9 rounded-lg border border-[#1E293B] bg-[#07090F] px-3 text-xs text-white"
            />
            <input
              type="number"
              min={0}
              max={23}
              value={schedHour}
              onChange={(e) => setSchedHour(Number(e.target.value))}
              className="h-9 rounded-lg border border-[#1E293B] bg-[#07090F] px-3 text-xs text-white"
              title="Start Hour (0-23)"
            />
            <input
              type="number"
              min={5}
              max={240}
              value={schedDur}
              onChange={(e) => setSchedDur(Number(e.target.value))}
              className="h-9 rounded-lg border border-[#1E293B] bg-[#07090F] px-3 text-xs text-white"
              title="Duration (minutes)"
            />
            <button
              type="submit"
              disabled={!activeStation}
              className="h-9 rounded-lg bg-[#F59E0B] px-3 text-xs font-bold text-[#07090F] disabled:opacity-40"
            >
              Schedule REC
            </button>
            <label className="sm:col-span-5 flex items-center gap-2 text-xs text-[#CBD5E1]">
              <input
                type="checkbox"
                checked={schedSplit}
                onChange={(e) => setSchedSplit(e.target.checked)}
                className="accent-[#F59E0B]"
              />
              Auto-split recorded MP3 by live ICY song transitions
            </label>
          </form>
          <div className="space-y-2">
            {schedules.map((s) => (
              <div
                key={s.id}
                className="flex items-center justify-between rounded-xl border border-[#1E293B] bg-[#0A0D14] px-4 py-2.5 text-xs"
              >
                <div>
                  <p className="font-semibold text-white">
                    {s.showTitle} · <span className="text-[#F59E0B]">{s.stationName}</span>
                  </p>
                  <p className="text-[11px] text-[#94A3B8]">
                    Daily at {String(s.hour).padStart(2, '0')}:00 · {s.durationMinutes}m{' '}
                    {s.autoSplitBySong ? '· Auto-Split by Song' : ''}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => deleteRadioSchedule(s.id).then(setSchedules)}
                  className="text-[#64748B] hover:text-red-400"
                >
                  <Trash2 size={14} />
                </button>
              </div>
            ))}
          </div>
        </section>
      ) : radioTab === 'history' ? (
        <section className="space-y-3 rounded-2xl border border-[#1E293B] bg-[#111622] p-5">
          {historyList.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 pb-1">
              <div className="relative min-w-[200px] flex-1 max-w-md">
                <Search
                  size={13}
                  className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-[#64748B]"
                />
                <input
                  type="search"
                  value={historySearch}
                  onChange={(e) => setHistorySearch(e.target.value)}
                  placeholder="Search heard tracks, artists, or stations..."
                  aria-label="Search heard tracks"
                  className="h-8 w-full rounded-lg border border-[#1E293B] bg-[#0A0D14] pr-3 pl-8 text-xs text-white placeholder:text-[#64748B]"
                />
              </div>
              <button
                type="button"
                disabled={filteredHistory.length === 0}
                onClick={() => {
                  const text = filteredHistory
                    .map((h) => `${h.streamTitle} (${h.stationName} · ${new Date(h.heardAt).toLocaleTimeString()})`)
                    .join('\n');
                  navigator.clipboard?.writeText(text).catch(() => {});
                  setCopiedHistory(true);
                  window.setTimeout(() => setCopiedHistory(false), 2000);
                }}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3 text-xs font-medium text-[#CBD5E1] hover:border-[#F59E0B] hover:text-white disabled:opacity-40 whitespace-nowrap shrink-0"
              >
                {copiedHistory ? <Check size={12} className="text-emerald-400" /> : <Copy size={12} />}
                {copiedHistory ? 'Copied Tracklist' : `Copy Tracklist (${filteredHistory.length})`}
              </button>
            </div>
          )}
          {historyList.length === 0 ? (
            <p className="py-8 text-center text-xs text-[#64748B]">
              No ICY tracks logged yet. Tune any station and tap Refresh ICY.
            </p>
          ) : filteredHistory.length === 0 ? (
            <p className="py-8 text-center text-xs text-[#64748B]">
              No logged tracks match "{historySearch}".
            </p>
          ) : (
            filteredHistory.map((h) => (
              <div
                key={h.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#1E293B] bg-[#0A0D14] px-4 py-2.5 text-xs"
              >
                <div className="min-w-0">
                  <p className="truncate font-semibold text-white">{h.streamTitle}</p>
                  <p className="text-[11px] text-[#94A3B8]">
                    {h.stationName} · {new Date(h.heardAt).toLocaleTimeString()}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {onOpenArtist && h.artist && (
                    <button
                      type="button"
                      onClick={() => onOpenArtist(h.artist!)}
                      className="rounded border border-[#A78BFA]/40 px-2.5 py-1 text-[11px] text-[#DDD6FE]"
                    >
                      Artist
                    </button>
                  )}
                  {onSendToGrabber && (
                    <button
                      type="button"
                      onClick={() => onSendToGrabber(h.streamTitle)}
                      className="rounded border border-[#06B6D4]/40 px-2.5 py-1 text-[11px] text-[#67E8F9]"
                    >
                      Grab
                    </button>
                  )}
                </div>
              </div>
            ))
          )}
        </section>
      ) : (
        <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-xl font-bold text-[#F1F5F9]">Broadcast Stations</h2>
            <p className="text-xs text-[#94A3B8]">
              Synced with your OmniGrid server &amp; MediaGrabber Navidrome DB — right-click a preset
              above or click Pin Preset to map 1–12.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {stations.length > 0 && (
              <>
                <div className="relative">
                  <Search size={13} className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-[#64748B]" />
                  <input
                    type="text"
                    value={stationSearch}
                    onChange={(e) => setStationSearch(e.target.value)}
                    placeholder="Filter stations or genre..."
                    aria-label="Filter broadcast stations"
                    className="h-8 w-44 rounded-lg border border-[#1E293B] bg-[#0B0E15] pl-8 pr-7 text-xs text-[#F1F5F9] placeholder:text-[#64748B] focus:border-[#F59E0B] focus:outline-none sm:w-52"
                  />
                  {stationSearch && (
                    <button
                      type="button"
                      onClick={() => setStationSearch('')}
                      aria-label="Clear station search"
                      className="absolute top-1/2 right-2 -translate-y-1/2 text-[#64748B] hover:text-white"
                    >
                      <X size={12} />
                    </button>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setFavOnly((v) => !v)}
                  className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-3 text-xs font-medium transition ${
                    favOnly
                      ? 'border-[#F59E0B] bg-[#F59E0B]/20 text-[#FCD34D]'
                      : 'border-[#1E293B] bg-[#111622] text-[#CBD5E1] hover:border-[#334155]'
                  }`}
                >
                  <Star size={12} fill={favOnly ? 'currentColor' : 'none'} className="text-[#F59E0B]" />
                  Favorites ({favCount})
                </button>
                <button
                  type="button"
                  onClick={handlePlayRandomStation}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#111622] px-3 text-xs font-medium text-[#CBD5E1] hover:border-[#F59E0B] hover:text-white"
                >
                  <Shuffle size={12} className="text-[#F59E0B]" />
                  Random Tune
                </button>
                <button
                  type="button"
                  onClick={handleExportStationsM3u}
                  title="Export all saved stations to an .m3u playlist file"
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#111622] px-3 text-xs font-medium text-[#CBD5E1] hover:border-[#F59E0B] hover:text-white whitespace-nowrap shrink-0"
                >
                  <Download size={12} />
                  Export M3U
                </button>
              </>
            )}
            <input
              ref={m3uImportRef}
              type="file"
              accept=".m3u,.m3u8"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void handleImportStationsM3u(f);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              onClick={() => m3uImportRef.current?.click()}
              title="Import radio stations from a local .m3u file"
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#111622] px-3 text-xs font-medium text-[#CBD5E1] hover:border-[#F59E0B] hover:text-white whitespace-nowrap shrink-0"
            >
              <Upload size={12} />
              Import M3U
            </button>
            {hiddenCount > 0 && onRestoreHiddenPresets && (
              <button
                type="button"
                onClick={onRestoreHiddenPresets}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#111622] px-3 text-xs font-medium text-[#CBD5E1] hover:text-white"
              >
                <RotateCcw size={13} />
                Restore {hiddenCount} Removed Preset{hiddenCount === 1 ? '' : 's'}
              </button>
            )}
          </div>
        </div>

        {stationTagChips.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            {['All', ...stationTagChips].map((tag) => (
              <button
                key={tag}
                type="button"
                onClick={() => setTagFilter(tag)}
                className={`rounded-md border px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  tagFilter === tag
                    ? 'border-[#F59E0B] bg-[#F59E0B]/20 text-[#FCD34D]'
                    : 'border-[#1E293B] bg-[#111622] text-[#94A3B8] hover:border-[#334155] hover:text-white'
                }`}
              >
                {tag}
              </button>
            ))}
          </div>
        )}

        {stations.length === 0 ? (
          <div className="rounded-xl border border-[#1E293B] bg-[#111622] p-12 text-center text-sm text-[#94A3B8]">
            No radio stations configured. Add a custom stream URL above or restore removed presets.
          </div>
        ) : filteredStations.length === 0 ? (
          <div className="flex flex-col items-center gap-3 rounded-xl border border-[#1E293B] bg-[#111622] p-10 text-center text-sm text-[#94A3B8]">
            <p>No broadcast stations match your current filter.</p>
            <button
              type="button"
              onClick={() => {
                setStationSearch('');
                setTagFilter('All');
                setFavOnly(false);
              }}
              className="rounded-lg border border-[#1E293B] bg-[#0B0E15] px-3.5 py-1.5 text-xs font-medium text-[#FCD34D] hover:border-[#F59E0B]"
            >
              Show All Stations ({stations.length})
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-5 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
            {filteredStations.map((station) => {
              const isCurrent = activeStation?.id === station.id;
              const isFav = Boolean(favStationIds[station.id]);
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

                  {/* Favorite Toggle */}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleFavStation(station.id);
                    }}
                    title={isFav ? 'Remove from Favorites' : 'Favorite Station'}
                    aria-label={isFav ? `Unfavorite ${station.name}` : `Favorite ${station.name}`}
                    className={`absolute top-2.5 left-2.5 flex h-8 w-8 items-center justify-center rounded-full bg-black/75 backdrop-blur-md transition-opacity ${
                      isFav
                        ? 'text-[#F59E0B] opacity-100'
                        : 'text-[#CBD5E1] opacity-85 hover:text-[#F59E0B] sm:opacity-0 sm:group-hover:opacity-100'
                    }`}
                  >
                    <Star size={13} fill={isFav ? 'currentColor' : 'none'} />
                  </button>

                  {/* Station Card Actions (Full Edit & Delete — persisted server-side + Navidrome bridge) */}
                  <div className="absolute top-2.5 right-2.5 flex items-center gap-1.5 opacity-90 transition-opacity sm:opacity-0 sm:group-hover:opacity-100">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        openEditStation(station);
                      }}
                      title="Edit Station & Logo"
                      aria-label={`Edit ${station.name}`}
                      className="flex h-8 w-8 items-center justify-center rounded-full bg-black/75 text-[#CBD5E1] backdrop-blur-md hover:text-[#F59E0B]"
                    >
                      <Edit3 size={13} />
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onDeleteStation(station.id);
                      }}
                      title="Delete Station"
                      aria-label={`Delete ${station.name}`}
                      className="flex h-8 w-8 items-center justify-center rounded-full bg-black/75 text-[#CBD5E1] backdrop-blur-md hover:text-red-400"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
      )}

      {/* Full Radio Station Editor Modal */}
      {editingStation && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-label={`Edit ${editingStation.name}`}
        >
          <form
            onSubmit={handleSaveStationEdit}
            className="w-full max-w-lg overflow-hidden rounded-2xl border border-[#1E293B] bg-[#0B0F18] shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-[#1E293B] px-5 py-4">
              <div>
                <h3 className="font-display text-base font-bold text-[#F1F5F9]">
                  Edit Radio Station
                </h3>
                <p className="text-xs text-[#94A3B8]">
                  Persisted server-side &amp; synced to MediaGrabber if connected.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingStation(null)}
                aria-label="Close Station Editor"
                className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#1E293B] bg-[#111622] text-[#94A3B8] hover:text-white"
              >
                <X size={15} />
              </button>
            </div>

            <div className="space-y-4 p-5">
              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-[#94A3B8]">Station Name</label>
                <input
                  type="text"
                  required
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  className="h-9 w-full rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3 text-sm text-[#F1F5F9]"
                />
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-[#94A3B8]">
                  Stream URL (MP3 / AAC / HLS / .pls)
                </label>
                <input
                  type="url"
                  required
                  value={editUrl}
                  onChange={(e) => setEditUrl(e.target.value)}
                  className="h-9 w-full rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3 font-mono-data text-xs text-[#F1F5F9]"
                />
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-[#94A3B8]">
                  Backup Failover Stream URL (Optional Auto-Fallback)
                </label>
                <input
                  type="url"
                  value={editBackupUrl}
                  onChange={(e) => setEditBackupUrl(e.target.value)}
                  placeholder="https://backup-mirror.example.com/stream.mp3"
                  className="h-9 w-full rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3 font-mono-data text-xs text-[#F1F5F9]"
                />
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label className="block text-xs font-medium text-[#94A3B8]">
                    Station Logo URL (or upload image)
                  </label>
                  <label className="inline-flex cursor-pointer items-center gap-1 rounded border border-[#1E293B] bg-[#111622] px-2 py-0.5 text-[11px] font-medium text-[#F59E0B] hover:border-[#F59E0B]">
                    <Upload size={11} />
                    Upload Logo
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) handleLogoUpload(f);
                        e.target.value = '';
                      }}
                    />
                  </label>
                </div>
                <div className="flex items-center gap-3">
                  <div className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-[#1E293B] bg-[#07090F]">
                    {editFavicon ? (
                      <img
                        src={editFavicon}
                        alt=""
                        referrerPolicy="no-referrer"
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <ImageIcon size={16} className="text-[#94A3B8]" />
                    )}
                  </div>
                  <input
                    type="text"
                    value={editFavicon.startsWith('data:') ? '[Uploaded Local Logo]' : editFavicon}
                    onChange={(e) => setEditFavicon(e.target.value)}
                    placeholder="https://... station logo URL"
                    className="h-9 min-w-0 flex-1 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3 font-mono-data text-xs text-[#F1F5F9]"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-[#94A3B8]">Genres / Tags</label>
                <input
                  type="text"
                  value={editTags}
                  onChange={(e) => setEditTags(e.target.value)}
                  placeholder="Ambient · Chill · Electronic"
                  className="h-9 w-full rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3 text-xs text-[#F1F5F9]"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2.5 border-t border-[#1E293B] bg-[#07090F] px-5 py-3.5">
              <button
                type="button"
                onClick={() => setEditingStation(null)}
                className="rounded-lg border border-[#1E293B] bg-[#111622] px-4 py-2 text-xs font-medium text-[#CBD5E1] hover:text-white"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#F59E0B] px-4 py-2 text-xs font-semibold text-[#07090F] hover:bg-[#FBBF24]"
              >
                <Check size={14} />
                Save Changes
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
