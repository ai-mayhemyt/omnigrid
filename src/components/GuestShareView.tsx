import React, { useEffect, useState } from 'react';
import { AlertCircle, Clock, Film, Play } from 'lucide-react';
import { fetchPublicSharePayload } from '../services/bridge-pro';

interface GuestShareViewProps {
  token: string;
}

export const GuestShareView: React.FC<GuestShareViewProps> = ({ token }) => {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [shareMeta, setShareMeta] = useState<{
    title: string;
    expiresAt: number;
  } | null>(null);
  const [items, setItems] = useState<
    Array<{ id: string; title: string; extension: string; streamUrl: string }>
  >([]);
  const [activeIdx, setActiveIdx] = useState(0);

  useEffect(() => {
    setLoading(true);
    fetchPublicSharePayload(token)
      .then((res) => {
        setShareMeta(res.share);
        setItems(res.items);
        setError(null);
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Share link invalid or expired'))
      .finally(() => setLoading(false));
  }, [token]);

  const current = items[activeIdx];
  const isAudio =
    current && ['.mp3', '.flac', '.m4a', '.m4b', '.ogg', '.opus', '.wav'].includes(current.extension.toLowerCase());

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-[#06090F] p-6 text-[#F1F5F9]">
      <div className="w-full max-w-4xl rounded-2xl border border-[#1E293B] bg-[#0F141F] p-6 shadow-2xl">
        <div className="mb-4 flex items-center justify-between border-b border-[#1E293B] pb-4">
          <div className="flex items-center gap-2.5">
            <Film size={20} className="text-[#2563EB]" />
            <div>
              <h1 className="text-lg font-semibold">{shareMeta?.title || 'Shared Media'}</h1>
              {shareMeta && (
                <p className="flex items-center gap-1.5 text-xs text-[#64748B]">
                  <Clock size={12} /> Expires {new Date(shareMeta.expiresAt).toLocaleString()}
                </p>
              )}
            </div>
          </div>
          <span className="rounded-md border border-[#1E293B] bg-[#121824] px-2.5 py-1 text-[11px] text-[#94A3B8]">
            Guest Link
          </span>
        </div>

        {loading ? (
          <p className="py-16 text-center text-sm text-[#64748B]">Loading shared media...</p>
        ) : error ? (
          <div className="flex flex-col items-center gap-2 py-16 text-center text-rose-300">
            <AlertCircle size={28} />
            <p className="text-sm font-medium">{error}</p>
          </div>
        ) : !current ? (
          <p className="py-16 text-center text-sm text-[#64748B]">No playable items in this share.</p>
        ) : (
          <div className="space-y-4">
            <div className="overflow-hidden rounded-xl bg-black">
              {isAudio ? (
                <div className="p-8 text-center">
                  <p className="mb-4 text-base font-medium">{current.title}</p>
                  <audio controls autoPlay src={current.streamUrl} className="w-full" />
                </div>
              ) : (
                <video
                  key={current.id}
                  src={current.streamUrl}
                  controls
                  autoPlay
                  playsInline
                  className="aspect-video w-full"
                />
              )}
            </div>

            {items.length > 1 && (
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {items.map((it, idx) => (
                  <button
                    key={it.id}
                    type="button"
                    onClick={() => setActiveIdx(idx)}
                    className={`flex items-center gap-2.5 rounded-lg border px-3 py-2 text-left text-xs ${
                      idx === activeIdx
                        ? 'border-[#2563EB] bg-[#2563EB]/15 text-white'
                        : 'border-[#1E293B] bg-[#0A0D14] text-[#CBD5E1]'
                    }`}
                  >
                    <Play size={13} />
                    <span className="truncate">{it.title}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
