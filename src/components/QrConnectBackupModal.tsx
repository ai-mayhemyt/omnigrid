import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import {
  Check,
  Copy,
  Download,
  QrCode,
  RefreshCw,
  Upload,
  X,
} from 'lucide-react';
import { ServerNetworkInfo } from '../types/omnigrid';
import { fetchServerNetworkInfo, restoreBackupArchive } from '../services/bridge-pro';

interface QrConnectBackupModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const QrConnectBackupModal: React.FC<QrConnectBackupModalProps> = ({ isOpen, onClose }) => {
  const [netInfo, setNetInfo] = useState<ServerNetworkInfo | null>(null);
  const [selectedUrl, setSelectedUrl] = useState('');
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [copied, setCopied] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    fetchServerNetworkInfo()
      .then((info) => {
        setNetInfo(info);
        const preferred =
          info.tailscaleUrls[0] || info.localUrls[0] || window.location.origin;
        setSelectedUrl(preferred);
      })
      .catch(() => {
        setSelectedUrl(window.location.origin);
      });
  }, [isOpen]);

  useEffect(() => {
    if (!selectedUrl) return;
    QRCode.toDataURL(selectedUrl, {
      width: 220,
      margin: 2,
      color: { dark: '#0A0D14', light: '#F1F5F9' },
    })
      .then((url) => setQrDataUrl(url))
      .catch(() => setQrDataUrl(''));
  }, [selectedUrl]);

  if (!isOpen) return null;

  const allUrls = Array.from(
    new Set([
      ...(netInfo?.tailscaleUrls || []),
      ...(netInfo?.localUrls || []),
      window.location.origin,
    ])
  );

  const handleCopy = () => {
    navigator.clipboard?.writeText(selectedUrl).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleRestoreFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      await restoreBackupArchive(parsed);
      setStatusMsg('Backup archive restored cleanly.');
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Failed to restore backup.');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Pair Device & Server Backup"
    >
      <div className="w-full max-w-lg rounded-2xl border border-[#1E293B] bg-[#0F141F] p-6 shadow-2xl">
        <div className="mb-4 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <QrCode size={18} className="text-cyan-400" />
            <h2 className="text-base font-semibold text-[#F1F5F9]">
              Pair Mobile / TV & Config Backup
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-[#94A3B8] hover:bg-[#1E293B] hover:text-[#F1F5F9]"
          >
            <X size={16} />
          </button>
        </div>

        <div className="flex flex-col items-center gap-4 rounded-xl border border-[#1E293B] bg-[#0A0D14] p-5 sm:flex-row">
          <div className="shrink-0 overflow-hidden rounded-xl bg-[#F1F5F9] p-1.5">
            {qrDataUrl ? (
              <img src={qrDataUrl} alt="Server QR Code" className="h-36 w-36" />
            ) : (
              <div className="flex h-36 w-36 items-center justify-center text-xs text-slate-700">
                <RefreshCw size={18} className="animate-spin" />
              </div>
            )}
          </div>
          <div className="min-w-0 flex-1 space-y-2.5">
            <p className="text-xs font-medium text-[#94A3B8]">
              Scan with your phone, iPad, or TV browser ({netInfo?.hostname || 'Server'})
            </p>
            <select
              value={selectedUrl}
              onChange={(e) => setSelectedUrl(e.target.value)}
              className="w-full rounded-lg border border-[#1E293B] bg-[#121824] px-2.5 py-2 text-xs font-mono text-[#F1F5F9]"
            >
              {allUrls.map((u) => (
                <option key={u} value={u}>
                  {u.includes('100.') ? `Tailscale · ${u}` : u}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#121824] px-3 py-1.5 text-xs font-medium text-[#F1F5F9] hover:border-[#2563EB]"
            >
              {copied ? <Check size={13} className="text-emerald-400" /> : <Copy size={13} />}
              {copied ? 'Copied URL' : 'Copy Address'}
            </button>
          </div>
        </div>

        <div className="mt-5 rounded-xl border border-[#1E293B] bg-[#0A0D14] p-4">
          <p className="text-xs font-semibold text-[#F1F5F9]">Server Configuration Snapshot</p>
          <p className="mt-1 text-xs text-[#64748B]">
            Export or restore bookmarks, virtual channels, Live TV preferences, watchlist, and schedules.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <a
              href="/api/server/backup/export"
              download="omnigrid-backup.json"
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#2563EB] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#3B82F6]"
            >
              <Download size={13} />
              Export Backup JSON
            </a>
            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#121824] px-3.5 py-2 text-xs font-medium text-[#F1F5F9] hover:border-[#334155]">
              <Upload size={13} />
              Restore Backup
              <input
                type="file"
                accept=".json,application/json"
                className="hidden"
                onChange={(e) => handleRestoreFile(e.target.files?.[0])}
              />
            </label>
          </div>
          {statusMsg && <p className="mt-2.5 text-xs text-cyan-300">{statusMsg}</p>}
        </div>
      </div>
    </div>
  );
};
