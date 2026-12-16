import React, { useEffect, useMemo, useState } from 'react';
import {
  BellPlus,
  Calendar,
  Download,
  FileDown,
  Headphones,
  Radio,
  RefreshCw,
  Search,
  Trash2,
  Tv,
  X,
} from 'lucide-react';
import { CalendarEventItem } from '../types/omnigrid';
import { fetchScheduleCalendar } from '../services/bridge-mega';

interface CalendarModalProps {
  isOpen: boolean;
  onClose: () => void;
}

interface CustomReminder {
  id: string;
  title: string;
  subtitle?: string;
  scheduledAt: number;
}

type MergedCalendarItem = {
  id: string;
  type: CalendarEventItem['type'] | 'reminder';
  title: string;
  subtitle?: string;
  scheduledAt: number;
  isLocalReminder?: boolean;
};

const REMINDERS_KEY = 'omnigrid_calendar_reminders_v1';

function loadReminders(): CustomReminder[] {
  try {
    const raw = localStorage.getItem(REMINDERS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((r) => r && typeof r.title === 'string')
      .map((r) => ({
        id: String(r.id || `rem_${Date.now()}`),
        title: r.title,
        subtitle: typeof r.subtitle === 'string' ? r.subtitle : undefined,
        scheduledAt:
          typeof r.scheduledAt === 'number'
            ? r.scheduledAt
            : Number.isNaN(new Date(r.scheduledAt).getTime())
            ? Date.now()
            : new Date(r.scheduledAt).getTime(),
      }));
  } catch {
    return [];
  }
}

function formatIcsUtc(dateVal: number | string): string {
  const d = new Date(dateVal);
  if (Number.isNaN(d.getTime())) {
    return new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
  }
  return d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
}

function escapeIcsText(val: string): string {
  return val.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n');
}

export const CalendarModal: React.FC<CalendarModalProps> = ({ isOpen, onClose }) => {
  const [events, setEvents] = useState<CalendarEventItem[]>([]);
  const [reminders, setReminders] = useState<CustomReminder[]>(() => loadReminders());
  const [filter, setFilter] = useState<'all' | 'dvr' | 'grabber' | 'podcast' | 'reminder'>('all');
  const [search, setSearch] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [showAddForm, setShowAddForm] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newSubtitle, setNewSubtitle] = useState('');
  const [newDateTime, setNewDateTime] = useState(() => {
    const d = new Date(Date.now() + 3600_000);
    d.setMinutes(0, 0, 0);
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:00`;
  });

  const loadCalendar = () => {
    setRefreshing(true);
    fetchScheduleCalendar()
      .then(setEvents)
      .finally(() => setRefreshing(false));
  };

  useEffect(() => {
    if (isOpen) {
      loadCalendar();
    }
  }, [isOpen]);

  useEffect(() => {
    try {
      localStorage.setItem(REMINDERS_KEY, JSON.stringify(reminders));
    } catch {
      // ignore storage quota errors
    }
  }, [reminders]);

  const mergedEvents = useMemo<MergedCalendarItem[]>(() => {
    const combined: MergedCalendarItem[] = [
      ...events,
      ...reminders.map((r) => ({
        id: r.id,
        type: 'reminder' as const,
        title: r.title,
        subtitle: r.subtitle || 'Personal Watch Reminder',
        scheduledAt: r.scheduledAt,
        isLocalReminder: true,
      })),
    ];
    return combined.sort((a, b) => a.scheduledAt - b.scheduledAt);
  }, [events, reminders]);

  if (!isOpen) return null;

  const q = search.trim().toLowerCase();
  const visible = mergedEvents.filter((e) => {
    if (filter !== 'all' && e.type !== filter) return false;
    if (!q) return true;
    return e.title.toLowerCase().includes(q) || (e.subtitle || '').toLowerCase().includes(q);
  });

  const handleAddReminder = (e: React.FormEvent) => {
    e.preventDefault();
    const title = newTitle.trim();
    if (!title) return;
    const parsedDate = new Date(newDateTime);
    const ts = Number.isNaN(parsedDate.getTime()) ? Date.now() : parsedDate.getTime();
    setReminders((prev) => [
      ...prev,
      {
        id: `rem_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        title,
        subtitle: newSubtitle.trim() || 'Personal Watch Reminder',
        scheduledAt: ts,
      },
    ]);
    setNewTitle('');
    setNewSubtitle('');
    setShowAddForm(false);
  };

  const handleDeleteReminder = (id: string) => {
    setReminders((prev) => prev.filter((r) => r.id !== id));
  };

  const handleExportIcs = () => {
    const source = visible.length > 0 ? visible : mergedEvents;
    if (source.length === 0) return;
    const lines = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//OmniGrid//Media Schedule//EN',
      'CALSCALE:GREGORIAN',
    ];
    for (const ev of source) {
      const startMs = Number(ev.scheduledAt) || Date.now();
      const endMs = startMs + 3600_000;
      lines.push(
        'BEGIN:VEVENT',
        `UID:${escapeIcsText(ev.id)}@omnigrid.local`,
        `DTSTAMP:${formatIcsUtc(Date.now())}`,
        `DTSTART:${formatIcsUtc(startMs)}`,
        `DTEND:${formatIcsUtc(endMs)}`,
        `SUMMARY:${escapeIcsText(ev.title)}`,
        ev.subtitle ? `DESCRIPTION:${escapeIcsText(ev.subtitle)}` : '',
        'END:VEVENT'
      );
    }
    lines.push('END:VCALENDAR');
    const blob = new Blob([lines.filter(Boolean).join('\r\n')], {
      type: 'text/calendar;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'omnigrid-schedule.ics';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-md">
      <div className="flex max-h-[86vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-[#1E293B] bg-[#0B0F18] shadow-2xl">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1E293B] px-5 py-4">
          <div className="flex items-center gap-2.5">
            <Calendar size={18} className="text-[#F59E0B]" />
            <div>
              <h2 className="font-display text-base font-bold text-white">
                DVR, Grabber &amp; Release Calendar
              </h2>
              <p className="text-[11px] text-[#94A3B8]">
                Scheduled recordings, radio timers, podcast drops, and personal watch reminders
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowAddForm((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold whitespace-nowrap shrink-0 ${
                showAddForm
                  ? 'border-[#F59E0B] bg-[#F59E0B]/20 text-[#FCD34D]'
                  : 'border-[#1E293B] bg-[#111622] text-[#CBD5E1] hover:text-white'
              }`}
            >
              <BellPlus size={14} />
              Add Reminder
            </button>
            <button
              type="button"
              onClick={handleExportIcs}
              disabled={mergedEvents.length === 0}
              title="Download schedule as .ics calendar file"
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#111622] px-2.5 py-1.5 text-xs font-semibold text-[#CBD5E1] hover:text-white disabled:opacity-40 whitespace-nowrap shrink-0"
            >
              <FileDown size={14} />
              Export .ics
            </button>
            <button
              type="button"
              onClick={loadCalendar}
              disabled={refreshing}
              aria-label="Refresh Calendar"
              title="Refresh schedule"
              className="rounded-lg border border-[#1E293B] bg-[#111622] p-2 text-[#94A3B8] hover:text-white disabled:opacity-50"
            >
              <RefreshCw size={15} className={refreshing ? 'animate-spin' : ''} />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Calendar"
              className="rounded-lg border border-[#1E293B] bg-[#111622] p-2 text-[#94A3B8] hover:text-white"
            >
              <X size={16} />
            </button>
          </div>
        </div>

        {showAddForm && (
          <form
            onSubmit={handleAddReminder}
            className="grid grid-cols-1 gap-2 border-b border-[#1E293B] bg-[#0F1523] px-5 py-3 sm:grid-cols-12"
          >
            <input
              type="text"
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              placeholder="Title (e.g., Movie Night or Season Finale)..."
              required
              className="h-8 rounded-lg border border-[#1E293B] bg-[#111622] px-2.5 text-xs text-white placeholder:text-[#64748B] sm:col-span-5"
            />
            <input
              type="text"
              value={newSubtitle}
              onChange={(e) => setNewSubtitle(e.target.value)}
              placeholder="Note / channel (optional)"
              className="h-8 rounded-lg border border-[#1E293B] bg-[#111622] px-2.5 text-xs text-white placeholder:text-[#64748B] sm:col-span-3"
            />
            <input
              type="datetime-local"
              value={newDateTime}
              onChange={(e) => setNewDateTime(e.target.value)}
              aria-label="Reminder date and time"
              className="h-8 rounded-lg border border-[#1E293B] bg-[#111622] px-2 font-mono-data text-[11px] text-white sm:col-span-3"
            />
            <button
              type="submit"
              className="h-8 rounded-lg bg-[#F59E0B] px-3 text-xs font-bold text-[#07090F] hover:bg-[#FBBF24] sm:col-span-1"
            >
              Save
            </button>
          </form>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1E293B] px-5 py-2.5">
          <div className="flex flex-wrap gap-1.5">
            {(['all', 'dvr', 'grabber', 'podcast', 'reminder'] as const).map((t) => {
              const count =
                t === 'all' ? mergedEvents.length : mergedEvents.filter((e) => e.type === t).length;
              return (
                <button
                  key={t}
                  type="button"
                  onClick={() => setFilter(t)}
                  className={`rounded-lg px-3 py-1 text-xs font-semibold capitalize ${
                    filter === t ? 'bg-[#2563EB] text-white' : 'bg-[#111622] text-[#94A3B8] hover:text-white'
                  }`}
                >
                  {t} ({count})
                </button>
              );
            })}
          </div>
          <div className="relative">
            <Search
              size={12}
              className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-[#64748B]"
            />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter schedule..."
              aria-label="Filter calendar events"
              className="h-7 w-40 rounded-lg border border-[#1E293B] bg-[#111622] pl-7 pr-2 text-xs text-white placeholder:text-[#64748B]"
            />
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-2.5">
          {visible.length === 0 ? (
            <p className="py-12 text-center text-xs text-[#64748B]">
              No scheduled DVR recordings, grabber syncs, or personal watch reminders yet.
            </p>
          ) : (
            visible.map((ev) => (
              <div
                key={ev.id}
                className="flex items-center justify-between gap-3 rounded-xl border border-[#1E293B] bg-[#111622] px-4 py-3"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#0A0D14] text-[#38BDF8]">
                    {ev.type === 'grabber' ? (
                      <Download size={16} />
                    ) : ev.type === 'podcast' ? (
                      <Headphones size={16} />
                    ) : ev.type === 'reminder' ? (
                      <BellPlus size={16} className="text-[#F59E0B]" />
                    ) : ev.subtitle?.includes('Radio') ? (
                      <Radio size={16} className="text-[#F59E0B]" />
                    ) : (
                      <Tv size={16} />
                    )}
                  </div>
                  <div className="min-w-0">
                    <p className="truncate text-xs font-semibold text-white">{ev.title}</p>
                    <p className="truncate text-[11px] text-[#94A3B8]">{ev.subtitle}</p>
                  </div>
                </div>
                <div className="flex items-center gap-3 shrink-0">
                  <div className="text-right">
                    <p className="font-mono-data text-xs text-[#F1F5F9] tabular-nums">
                      {new Date(ev.scheduledAt).toLocaleDateString([], { month: 'short', day: 'numeric' })}
                    </p>
                    <p className="font-mono-data text-[11px] text-[#64748B] tabular-nums">
                      {new Date(ev.scheduledAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </p>
                  </div>
                  {ev.isLocalReminder && (
                    <button
                      type="button"
                      onClick={() => handleDeleteReminder(ev.id)}
                      aria-label={`Delete reminder ${ev.title}`}
                      className="rounded-lg p-1.5 text-[#64748B] hover:bg-white/5 hover:text-rose-400"
                    >
                      <Trash2 size={14} />
                    </button>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};

