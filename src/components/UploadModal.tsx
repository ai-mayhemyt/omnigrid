import React, { useState } from 'react';
import { CheckCircle2, FileUp, Loader2, Upload, X, AlertCircle } from 'lucide-react';
import { ServerCatalogResponse } from '../types/omnigrid';
import { uploadFileToServerLibrary } from '../services/bridge-pro';
import { formatBytes } from '../utils/format';

interface UploadModalProps {
  isOpen: boolean;
  onClose: () => void;
  onUploaded: (catalog?: ServerCatalogResponse) => void;
}

const TARGET_LIBRARIES = [
  { id: 'movies', label: 'Movies' },
  { id: 'tv', label: 'TV Shows' },
  { id: 'music', label: 'Music' },
  { id: 'books', label: 'E-Books' },
  { id: 'comics', label: 'Comics / Manga' },
  { id: 'audiobooks', label: 'Audiobooks' },
  { id: 'gallery', label: 'Shorts & Gallery' },
  { id: 'youtube', label: 'YouTube' },
];

export const UploadModal: React.FC<UploadModalProps> = ({ isOpen, onClose, onUploaded }) => {
  const [library, setLibrary] = useState('movies');
  const [files, setFiles] = useState<File[]>([]);
  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [progressMap, setProgressMap] = useState<Record<string, number>>({});
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  if (!isOpen) return null;

  const handleFiles = (incoming: FileList | null) => {
    if (!incoming) return;
    setFiles((prev) => [...prev, ...Array.from(incoming)]);
    setError(null);
    setSuccessMsg(null);
  };

  const handleUploadAll = async () => {
    if (files.length === 0) return;
    setUploading(true);
    setError(null);
    setSuccessMsg(null);
    let lastCatalog: ServerCatalogResponse | undefined;
    let uploadedCount = 0;

    try {
      for (const f of files) {
        const res = await uploadFileToServerLibrary(f, library, (pct) => {
          setProgressMap((prev) => ({ ...prev, [f.name]: pct }));
        });
        uploadedCount++;
        if (res.catalog) lastCatalog = res.catalog;
      }
      setSuccessMsg(`Uploaded ${uploadedCount} file${uploadedCount > 1 ? 's' : ''} into ${library}.`);
      setFiles([]);
      onUploaded(lastCatalog);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed');
    } finally {
      setUploading(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Upload Media Files to Server"
    >
      <div className="w-full max-w-lg rounded-2xl border border-[#1E293B] bg-[#0F141F] p-6 shadow-2xl">
        <div className="mb-4 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <FileUp size={18} className="text-[#2563EB]" />
            <h2 className="text-base font-semibold text-[#F1F5F9]">Upload to Server Library</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-[#94A3B8] hover:bg-[#1E293B] hover:text-[#F1F5F9]"
          >
            <X size={16} />
          </button>
        </div>

        <div className="mb-4">
          <label className="mb-1.5 block text-xs font-medium text-[#94A3B8]">
            Destination Server Library
          </label>
          <select
            value={library}
            onChange={(e) => setLibrary(e.target.value)}
            className="w-full rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3 py-2 text-sm text-[#F1F5F9]"
          >
            {TARGET_LIBRARIES.map((lib) => (
              <option key={lib.id} value={lib.id}>
                {lib.label}
              </option>
            ))}
          </select>
        </div>

        <label
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            handleFiles(e.dataTransfer.files);
          }}
          className={`flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed p-8 text-center transition-colors ${
            dragging
              ? 'border-[#2563EB] bg-[#2563EB]/10'
              : 'border-[#1E293B] bg-[#0A0D14] hover:border-[#334155]'
          }`}
        >
          <Upload size={26} className="mb-2 text-[#64748B]" />
          <p className="text-sm font-medium text-[#F1F5F9]">
            Drag & drop videos, music, books, or photos
          </p>
          <p className="mt-1 text-xs text-[#64748B]">Or click to browse files on your device (up to 512 MB per file)</p>
          <input
            type="file"
            multiple
            className="hidden"
            onChange={(e) => handleFiles(e.target.files)}
          />
        </label>

        {files.length > 0 && (
          <div className="mt-4 max-h-40 space-y-2 overflow-y-auto">
            {files.map((f, idx) => (
              <div
                key={`${f.name}_${idx}`}
                className="flex items-center justify-between gap-2 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3 py-2 text-xs"
              >
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium text-[#F1F5F9]">{f.name}</p>
                  <p className="font-mono-data text-[11px] text-[#64748B]">
                    {formatBytes(f.size)}
                    {progressMap[f.name] !== undefined ? ` · ${progressMap[f.name]}%` : ''}
                  </p>
                </div>
                {!uploading && (
                  <button
                    type="button"
                    onClick={() => setFiles((prev) => prev.filter((_, i) => i !== idx))}
                    className="text-[#64748B] hover:text-rose-400"
                  >
                    <X size={14} />
                  </button>
                )}
              </div>
            ))}
          </div>
        )}

        {error && (
          <div className="mt-3 flex items-center gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
            <AlertCircle size={14} />
            <span>{error}</span>
          </div>
        )}
        {successMsg && (
          <div className="mt-3 flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300">
            <CheckCircle2 size={14} />
            <span>{successMsg}</span>
          </div>
        )}

        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-[#1E293B] px-4 py-2 text-xs font-medium text-[#94A3B8] hover:text-[#F1F5F9]"
          >
            Close
          </button>
          <button
            type="button"
            disabled={uploading || files.length === 0}
            onClick={handleUploadAll}
            className="inline-flex items-center gap-2 rounded-lg bg-[#2563EB] px-4 py-2 text-xs font-medium text-white hover:bg-[#3B82F6] disabled:opacity-50"
          >
            {uploading ? <Loader2 size={14} className="animate-spin" /> : <Upload size={14} />}
            {uploading ? 'Uploading...' : `Upload ${files.length || ''} File${files.length === 1 ? '' : 's'}`}
          </button>
        </div>
      </div>
    </div>
  );
};
