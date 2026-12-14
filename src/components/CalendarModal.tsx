import React, { useEffect, useState } from 'react';
import { Calendar, Download, Headphones, Radio, RefreshCw, Search, Tv, X } from 'lucide-react';
import { CalendarEventItem } from '../types/omnigrid';
import { fetchScheduleCalendar } from '../services/bridge-mega';

interface CalendarModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const CalendarModal: React.FC<CalendarModalProps> = ({ isOpen, onClose }) => {
  const [events, setEvents] = useState<CalendarEventItem[]>([]);
  const [filter, setFilter] = useState<'all' | 'dvr' | 'grabber' | 'podcast'>('all');
  const [search, setSearch] = useState('');
  const [refreshing, setRefreshing] = useState(false);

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

  if (!isOpen) return null;

  const q = search.trim().toLowerCase();
  const visible = events.filter((e) => {
    if (filter !== 'all' && e.type !== filter) return false;
    if (!q) return true;
    return e.title.toLowerCase().includes(q) || (e.subtitle || '').toLowerCase().includes(q);
  });

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-md">
      <div className="flex max-h-[86vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-[#1E293B] bg-[#0B0F18] shadow-2xl">
        <div className="flex items-center justify-between border-b border-[#1E293B] px-5 py-4">
          <div className="flex items-center gap-2.5">
            <Calendar size={18} className="text-[#F59E0B]" />
            <div>
              <h2 className="font-display text-base font-bold text-white">
                DVR, Grabber & Release Calendar
              </h2>
              <p className="text-[11px] text-[#94A3B8]">
                Scheduled recordings, radio timers, channel syncs, and podcast drops
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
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

        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1E293B] px-5 py-2.5">
          <div className="flex flex-wrap gap-1.5">
            {(['all', 'dvr', 'grabber', 'podcast'] as const).map((t) => {
              const count =
                t === 'all' ? events.length : events.filter((e) => e.type === t).length;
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
              No scheduled DVR recordings, grabber syncs, or radio captures yet.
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
                <div className="text-right shrink-0">
                  <p className="font-mono-data text-xs text-[#F1F5F9]">
                    {new Date(ev.scheduledAt).toLocaleDateString([], { month: 'short', day: 'numeric' })}
                  </p>
                  <p className="font-mono-data text-[11px] text-[#64748B]">
                    {new Date(ev.scheduledAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                  </p>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
