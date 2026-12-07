import React, { useEffect, useState } from 'react';
import { Check, Download, MessageSquarePlus, Trash2, X } from 'lucide-react';
import { HouseholdRequestItem } from '../types/omnigrid';
import {
  createHouseholdRequest,
  deleteHouseholdRequest,
  fetchHouseholdRequests,
  updateHouseholdRequestStatus,
} from '../services/bridge-mega';

interface RequestsBoardModalProps {
  isOpen: boolean;
  activeProfileName: string;
  onClose: () => void;
  onSendToGrabber?: (query: string) => void;
}

export const RequestsBoardModal: React.FC<RequestsBoardModalProps> = ({
  isOpen,
  activeProfileName,
  onClose,
  onSendToGrabber,
}) => {
  const [requests, setRequests] = useState<HouseholdRequestItem[]>([]);
  const [title, setTitle] = useState('');
  const [mediaType, setMediaType] = useState<HouseholdRequestItem['mediaType']>('movie');
  const [note, setNote] = useState('');

  useEffect(() => {
    if (isOpen) fetchHouseholdRequests().then(setRequests);
  }, [isOpen]);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    const list = await createHouseholdRequest({
      title: title.trim(),
      mediaType,
      requestedBy: activeProfileName || 'Household',
      note: note.trim() || undefined,
    });
    setRequests(list);
    setTitle('');
    setNote('');
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-md">
      <div className="flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-[#1E293B] bg-[#0B0F18] shadow-2xl">
        <div className="flex items-center justify-between border-b border-[#1E293B] px-5 py-4">
          <div className="flex items-center gap-2.5">
            <MessageSquarePlus size={18} className="text-[#10B981]" />
            <div>
              <h2 className="font-display text-base font-bold text-white">
                Household Media Request Board
              </h2>
              <p className="text-[11px] text-[#94A3B8]">
                Request movies, TV shows, albums, or books for the library
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-[#1E293B] bg-[#111622] p-2 text-[#94A3B8] hover:text-white"
          >
            <X size={16} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="border-b border-[#1E293B] bg-[#111622] p-4 space-y-2.5">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Title (e.g. Dune Part Two)..."
              className="sm:col-span-2 h-9 rounded-lg border border-[#1E293B] bg-[#07090F] px-3 text-xs text-white"
            />
            <select
              value={mediaType}
              onChange={(e) => setMediaType(e.target.value as HouseholdRequestItem['mediaType'])}
              className="h-9 rounded-lg border border-[#1E293B] bg-[#07090F] px-2.5 text-xs text-white"
            >
              <option value="movie">Movie</option>
              <option value="tv">TV Show</option>
              <option value="music">Album / Artist</option>
              <option value="book">Book / Comic</option>
            </select>
          </div>
          <div className="flex gap-2">
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Optional note (e.g. 4K HDR or Season 3)..."
              className="h-9 flex-1 rounded-lg border border-[#1E293B] bg-[#07090F] px-3 text-xs text-white"
            />
            <button
              type="submit"
              className="rounded-lg bg-[#10B981] px-4 py-2 text-xs font-semibold text-[#052E16] hover:bg-[#34D399]"
            >
              Submit Request
            </button>
          </div>
        </form>

        <div className="flex-1 overflow-y-auto p-5 space-y-2.5">
          {requests.length === 0 ? (
            <p className="py-10 text-center text-xs text-[#64748B]">
              No household requests yet. Add one above!
            </p>
          ) : (
            requests.map((r) => (
              <div
                key={r.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#1E293B] bg-[#111622] px-4 py-3"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="rounded bg-[#1E293B] px-1.5 py-0.5 text-[10px] uppercase text-[#94A3B8]">
                      {r.mediaType}
                    </span>
                    <p className="truncate text-xs font-semibold text-white">{r.title}</p>
                    <span className="rounded-full bg-[#2563EB]/20 px-2 py-0.5 text-[10px] font-semibold uppercase text-[#93C5FD]">
                      {r.status}
                    </span>
                  </div>
                  <p className="mt-1 text-[11px] text-[#94A3B8]">
                    Requested by {r.requestedBy} {r.note ? `· ${r.note}` : ''}
                  </p>
                </div>
                <div className="flex items-center gap-1.5">
                  {onSendToGrabber && (
                    <button
                      type="button"
                      onClick={() => {
                        void updateHouseholdRequestStatus(r.id, 'grabbed').then(setRequests);
                        onSendToGrabber(r.title);
                        onClose();
                      }}
                      className="inline-flex items-center gap-1 rounded-lg bg-[#2563EB]/20 px-2.5 py-1 text-[11px] text-[#93C5FD] hover:bg-[#2563EB]/30"
                    >
                      <Download size={12} /> Grab
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void updateHouseholdRequestStatus(r.id, 'available').then(setRequests)}
                    className="inline-flex items-center gap-1 rounded-lg bg-emerald-500/15 px-2.5 py-1 text-[11px] text-emerald-300 hover:bg-emerald-500/25"
                    title="Mark Available"
                  >
                    <Check size={12} /> Available
                  </button>
                  <button
                    type="button"
                    onClick={() => void deleteHouseholdRequest(r.id).then(setRequests)}
                    className="rounded-lg p-1.5 text-[#64748B] hover:text-red-400"
                    title="Delete Request"
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
