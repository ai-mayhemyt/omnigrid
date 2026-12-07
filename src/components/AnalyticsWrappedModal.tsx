import React, { useEffect, useState } from 'react';
import { BarChart3, BookOpen, Clock, Film, Music2, Sparkles, X } from 'lucide-react';
import { ProfileAnalyticsSummary } from '../types/omnigrid';
import { fetchProfileAnalytics } from '../services/bridge-pro';

interface AnalyticsWrappedModalProps {
  isOpen: boolean;
  profileId: string;
  profileName: string;
  onClose: () => void;
}

export const AnalyticsWrappedModal: React.FC<AnalyticsWrappedModalProps> = ({
  isOpen,
  profileId,
  profileName,
  onClose,
}) => {
  const [summary, setSummary] = useState<ProfileAnalyticsSummary | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setLoading(true);
    fetchProfileAnalytics(profileId)
      .then((s) => setSummary(s))
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [isOpen, profileId]);

  if (!isOpen) return null;

  const watchHours = summary ? (summary.totalWatchSec / 3600).toFixed(1) : '0.0';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Profile Activity & Wrapped Stats"
    >
      <div className="w-full max-w-xl rounded-2xl border border-[#1E293B] bg-[#0F141F] p-6 shadow-2xl">
        <div className="mb-5 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <BarChart3 size={18} className="text-violet-400" />
            <div>
              <h2 className="text-base font-semibold text-[#F1F5F9]">
                {profileName} · Activity & Wrapped
              </h2>
              <p className="text-xs text-[#64748B]">Server-tracked watch, audio, and reading stats</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-[#94A3B8] hover:bg-[#1E293B] hover:text-[#F1F5F9]"
          >
            <X size={16} />
          </button>
        </div>

        {loading || !summary ? (
          <p className="py-12 text-center text-sm text-[#64748B]">Calculating activity summary...</p>
        ) : (
          <div className="space-y-5">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-xl border border-[#1E293B] bg-[#0A0D14] p-3.5">
                <Clock size={15} className="mb-1.5 text-cyan-400" />
                <p className="font-mono-data text-xl font-bold text-[#F1F5F9]">{watchHours}h</p>
                <p className="text-[11px] text-[#64748B]">Playback Time</p>
              </div>
              <div className="rounded-xl border border-[#1E293B] bg-[#0A0D14] p-3.5">
                <Film size={15} className="mb-1.5 text-blue-400" />
                <p className="font-mono-data text-xl font-bold text-[#F1F5F9]">
                  {summary.completedVideosCount}
                </p>
                <p className="text-[11px] text-[#64748B]">Finished Videos</p>
              </div>
              <div className="rounded-xl border border-[#1E293B] bg-[#0A0D14] p-3.5">
                <Music2 size={15} className="mb-1.5 text-emerald-400" />
                <p className="font-mono-data text-xl font-bold text-[#F1F5F9]">
                  {summary.tracksPlayedCount}
                </p>
                <p className="text-[11px] text-[#64748B]">Tracks & Books</p>
              </div>
              <div className="rounded-xl border border-[#1E293B] bg-[#0A0D14] p-3.5">
                <BookOpen size={15} className="mb-1.5 text-amber-400" />
                <p className="font-mono-data text-xl font-bold text-[#F1F5F9]">
                  {summary.totalPagesRead}
                </p>
                <p className="text-[11px] text-[#64748B]">Pages / Chapters</p>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="rounded-xl border border-[#1E293B] bg-[#0A0D14] p-4">
                <h3 className="mb-2.5 flex items-center gap-1.5 text-xs font-semibold text-[#F1F5F9]">
                  <Sparkles size={13} className="text-violet-400" /> Top Genres
                </h3>
                {summary.topGenres.length === 0 ? (
                  <p className="text-xs text-[#64748B]">Play tagged media to populate top genres.</p>
                ) : (
                  <div className="space-y-1.5">
                    {summary.topGenres.map((g) => (
                      <div key={g.genre} className="flex items-center justify-between text-xs">
                        <span className="text-[#CBD5E1]">{g.genre}</span>
                        <span className="font-mono-data text-[#64748B]">{g.count}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="rounded-xl border border-[#1E293B] bg-[#0A0D14] p-4">
                <h3 className="mb-2.5 flex items-center gap-1.5 text-xs font-semibold text-[#F1F5F9]">
                  <Music2 size={13} className="text-cyan-400" /> Top Artists & Authors
                </h3>
                {summary.topArtists.length === 0 ? (
                  <p className="text-xs text-[#64748B]">Listen to tracks or audiobooks to track favorites.</p>
                ) : (
                  <div className="space-y-1.5">
                    {summary.topArtists.map((a) => (
                      <div key={a.artist} className="flex items-center justify-between text-xs">
                        <span className="truncate text-[#CBD5E1]">{a.artist}</span>
                        <span className="font-mono-data text-[#64748B]">{a.count}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
