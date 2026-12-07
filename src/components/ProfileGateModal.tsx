import React, { useState } from 'react';
import { Lock, Plus, Shield, ShieldAlert, Trash2, UserCheck, Users, X } from 'lucide-react';
import { AgeRatingCap, ParentalPolicy, UserProfile } from '../types/omnigrid';
import { fetchParentalPolicy, saveParentalPolicy } from '../services/bridge-mega';

interface ProfileGateModalProps {
  isOpen: boolean;
  profiles: UserProfile[];
  activeProfile: UserProfile;
  onClose: () => void;
  onSelectProfile: (profile: UserProfile, pin?: string) => Promise<{ ok: boolean; error?: string }>;
  onCreateProfile: (payload: {
    name: string;
    avatarColor: string;
    avatarEmoji: string;
    pin?: string;
    kidSafe: boolean;
    allowedLibraries: string[];
  }) => Promise<void>;
  onDeleteProfile: (profileId: string) => Promise<void>;
}

const AVATAR_COLORS = ['#2563EB', '#06B6D4', '#8B5CF6', '#EC4899', '#F59E0B', '#10B981'];
const AVATAR_EMOJIS = ['🎬', '🎧', '📚', '📺', '🚀', '🎮', '🦊', '🌟'];
const LIBRARY_OPTIONS = [
  { id: 'movies', label: 'Movies' },
  { id: 'tv', label: 'TV Shows' },
  { id: 'youtube', label: 'YouTube' },
  { id: 'gallery', label: 'Shorts & Gallery' },
  { id: 'music', label: 'Music' },
  { id: 'comics', label: 'Comics' },
  { id: 'books', label: 'Books & Audiobooks' },
];

export const ProfileGateModal: React.FC<ProfileGateModalProps> = ({
  isOpen,
  profiles,
  activeProfile,
  onClose,
  onSelectProfile,
  onCreateProfile,
  onDeleteProfile,
}) => {
  const [pinTarget, setPinTarget] = useState<UserProfile | null>(null);
  const [pinInput, setPinInput] = useState('');
  const [pinError, setPinError] = useState<string | null>(null);

  const [showCreate, setShowCreate] = useState(false);
  const [name, setName] = useState('');
  const [avatarColor, setAvatarColor] = useState(AVATAR_COLORS[0]);
  const [avatarEmoji, setAvatarEmoji] = useState(AVATAR_EMOJIS[0]);
  const [newPin, setNewPin] = useState('');
  const [kidSafe, setKidSafe] = useState(false);
  const [allowedLibs, setAllowedLibs] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  // Per-profile Parental Controls editor
  const [editingPolicyFor, setEditingPolicyFor] = useState<UserProfile | null>(null);
  const [policyDraft, setPolicyDraft] = useState<ParentalPolicy | null>(null);
  const [policyPin, setPolicyPin] = useState('');
  const [policyBlockedGenres, setPolicyBlockedGenres] = useState('');
  const [policyMsg, setPolicyMsg] = useState<string | null>(null);

  if (!isOpen) return null;

  const handlePickProfile = async (profile: UserProfile) => {
    setPinError(null);
    if (profile.id === activeProfile.id) {
      onClose();
      return;
    }
    if (profile.hasPin) {
      setPinTarget(profile);
      setPinInput('');
      return;
    }
    setBusy(true);
    const res = await onSelectProfile(profile);
    setBusy(false);
    if (res.ok) onClose();
    else setPinError(res.error || 'Unable to switch profile.');
  };

  const handleVerifyPin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pinTarget) return;
    setBusy(true);
    const res = await onSelectProfile(pinTarget, pinInput);
    setBusy(false);
    if (res.ok) {
      setPinTarget(null);
      setPinInput('');
      onClose();
    } else {
      setPinError(res.error || 'Incorrect PIN.');
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    try {
      await onCreateProfile({
        name: name.trim(),
        avatarColor,
        avatarEmoji,
        pin: newPin.trim() || undefined,
        kidSafe,
        allowedLibraries: kidSafe ? allowedLibs : [],
      });
      setName('');
      setNewPin('');
      setKidSafe(false);
      setAllowedLibs([]);
      setShowCreate(false);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-md">
      <div className="w-full max-w-2xl overflow-hidden rounded-2xl border border-[#1E293B] bg-[#0B0F18] shadow-2xl">
        <div className="flex items-center justify-between border-b border-[#1E293B] px-6 py-4">
          <div className="flex items-center gap-2.5">
            <Users size={18} className="text-[#38BDF8]" />
            <h2 className="font-display text-lg font-bold text-[#F1F5F9]">
              Viewer Profiles & Watch States
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Profiles Modal"
            className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#1E293B] bg-[#111622] text-[#94A3B8] hover:text-white"
          >
            <X size={16} />
          </button>
        </div>

        <div className="p-6 space-y-6 max-h-[80vh] overflow-y-auto">
          {pinTarget ? (
            <form onSubmit={handleVerifyPin} className="rounded-xl border border-[#1E293B] bg-[#111622] p-5 space-y-4">
              <div className="flex items-center gap-3">
                <div
                  className="flex h-11 w-11 items-center justify-center rounded-xl text-xl"
                  style={{ backgroundColor: pinTarget.avatarColor }}
                >
                  {pinTarget.avatarEmoji || pinTarget.name.slice(0, 1).toUpperCase()}
                </div>
                <div>
                  <p className="font-display text-sm font-semibold text-[#F1F5F9]">
                    Enter PIN for {pinTarget.name}
                  </p>
                  <p className="text-xs text-[#94A3B8]">Profile protected with scrypt PIN lock</p>
                </div>
              </div>
              <input
                type="password"
                inputMode="numeric"
                autoFocus
                value={pinInput}
                onChange={(e) => setPinInput(e.target.value)}
                placeholder="Enter numeric PIN..."
                className="h-10 w-full rounded-lg border border-[#1E293B] bg-[#07090F] px-3 font-mono-data text-sm text-[#F1F5F9]"
              />
              {pinError && <p className="text-xs text-red-400">{pinError}</p>}
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setPinTarget(null);
                    setPinError(null);
                  }}
                  className="rounded-lg border border-[#1E293B] px-3.5 py-2 text-xs text-[#94A3B8] hover:text-white"
                >
                  Back
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="rounded-lg bg-[#2563EB] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1D4ED8] disabled:opacity-50"
                >
                  Unlock Profile
                </button>
              </div>
            </form>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                {profiles.map((p) => {
                  const isCurrent = p.id === activeProfile.id;
                  return (
                    <div
                      key={p.id}
                      className={`group relative rounded-xl border p-4 transition-colors ${
                        isCurrent
                          ? 'border-[#2563EB] bg-[#161D2D]'
                          : 'border-[#1E293B] bg-[#111622] hover:border-[#334155]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => handlePickProfile(p)}
                        disabled={busy}
                        className="flex w-full flex-col items-center text-center"
                      >
                        <div
                          className="flex h-14 w-14 items-center justify-center rounded-2xl text-2xl shadow-lg"
                          style={{ backgroundColor: p.avatarColor }}
                        >
                          {p.avatarEmoji || p.name.slice(0, 1).toUpperCase()}
                        </div>
                        <p className="mt-3 flex items-center gap-1.5 font-display text-sm font-semibold text-[#F1F5F9]">
                          <span>{p.name}</span>
                          {p.hasPin && <Lock size={12} className="text-[#94A3B8]" />}
                        </p>
                        <p className="mt-0.5 text-[11px] text-[#94A3B8]">
                          {isCurrent
                            ? 'Active now'
                            : p.kidSafe
                            ? 'Kid-Safe Filter'
                            : 'Full Library'}
                        </p>
                      </button>

                      {isCurrent && (
                        <span className="absolute top-2.5 left-2.5 text-[#38BDF8]" title="Active">
                          <UserCheck size={14} />
                        </span>
                      )}

                      {p.id !== 'default' && (
                        <button
                          type="button"
                          onClick={() => onDeleteProfile(p.id)}
                          aria-label={`Delete ${p.name}`}
                          className="absolute top-2.5 right-2.5 rounded-md p-1 text-[#94A3B8] opacity-0 transition-opacity hover:bg-red-950/50 hover:text-red-300 group-hover:opacity-100"
                        >
                          <Trash2 size={13} />
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={async () => {
                          setPolicyMsg(null);
                          setPolicyPin('');
                          const pol = await fetchParentalPolicy(p.id);
                          setPolicyDraft(pol);
                          setPolicyBlockedGenres((pol.blockedGenres || []).join(', '));
                          setEditingPolicyFor(p);
                        }}
                        className="mt-2.5 inline-flex w-full items-center justify-center gap-1 rounded-lg border border-[#1E293B] bg-[#0A0D14] py-1 text-[11px] text-[#94A3B8] hover:border-[#38BDF8] hover:text-white"
                      >
                        <ShieldAlert size={11} />
                        Parental Controls
                      </button>
                    </div>
                  );
                })}

                <button
                  type="button"
                  onClick={() => setShowCreate((v) => !v)}
                  className="flex flex-col items-center justify-center rounded-xl border border-dashed border-[#334155] bg-[#0A0D14] p-4 text-[#94A3B8] hover:border-[#2563EB] hover:text-white"
                >
                  <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-[#1E293B] bg-[#111622]">
                    <Plus size={22} />
                  </div>
                  <p className="mt-3 text-xs font-semibold">Add Profile</p>
                </button>
              </div>

              {editingPolicyFor && policyDraft && (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    setPolicyMsg(null);
                    setBusy(true);
                    try {
                      const saved = await saveParentalPolicy(editingPolicyFor.id, {
                        pin: policyPin.trim() || undefined,
                        maxAgeRating: policyDraft.maxAgeRating,
                        blockedGenres: policyBlockedGenres
                          .split(',')
                          .map((s) => s.trim())
                          .filter(Boolean),
                        blockedLibraries: policyDraft.blockedLibraries,
                      });
                      setPolicyDraft(saved);
                      setPolicyMsg(`Parental restrictions updated for ${editingPolicyFor.name}.`);
                    } catch (err) {
                      setPolicyMsg(err instanceof Error ? err.message : 'Unable to save restrictions.');
                    } finally {
                      setBusy(false);
                    }
                  }}
                  className="rounded-xl border border-amber-500/30 bg-[#111622] p-5 space-y-4"
                >
                  <div className="flex items-center justify-between">
                    <h3 className="flex items-center gap-2 font-display text-sm font-semibold text-white">
                      <ShieldAlert size={15} className="text-amber-400" />
                      Parental Locks · {editingPolicyFor.name}
                    </h3>
                    <button
                      type="button"
                      onClick={() => setEditingPolicyFor(null)}
                      className="text-xs text-[#94A3B8] hover:text-white"
                    >
                      Close
                    </button>
                  </div>

                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-xs text-[#94A3B8]">
                        Max Maturity Rating
                      </label>
                      <select
                        value={policyDraft.maxAgeRating}
                        onChange={(e) =>
                          setPolicyDraft({
                            ...policyDraft,
                            maxAgeRating: e.target.value as AgeRatingCap,
                          })
                        }
                        className="h-9 w-full rounded-lg border border-[#1E293B] bg-[#07090F] px-3 text-xs text-white"
                      >
                        <option value="ALL">Unrestricted (ALL)</option>
                        <option value="G">G (General)</option>
                        <option value="PG">PG</option>
                        <option value="PG-13">PG-13</option>
                        <option value="R">R</option>
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-xs text-[#94A3B8]">
                        Verify PIN {editingPolicyFor.hasPin ? '(Required)' : '(Optional)'}
                      </label>
                      <input
                        type="password"
                        inputMode="numeric"
                        value={policyPin}
                        onChange={(e) => setPolicyPin(e.target.value)}
                        placeholder={editingPolicyFor.hasPin ? 'Profile PIN...' : 'No PIN set'}
                        className="h-9 w-full rounded-lg border border-[#1E293B] bg-[#07090F] px-3 font-mono-data text-xs text-white"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="mb-1 block text-xs text-[#94A3B8]">
                      Blocked Genres (comma-separated)
                    </label>
                    <input
                      type="text"
                      value={policyBlockedGenres}
                      onChange={(e) => setPolicyBlockedGenres(e.target.value)}
                      placeholder="Horror, Thriller, Crime"
                      className="h-9 w-full rounded-lg border border-[#1E293B] bg-[#07090F] px-3 text-xs text-white"
                    />
                  </div>

                  <div>
                    <p className="mb-1.5 text-xs text-[#94A3B8]">Blocked Libraries</p>
                    <div className="flex flex-wrap gap-2">
                      {LIBRARY_OPTIONS.map((lib) => {
                        const blocked = policyDraft.blockedLibraries.includes(lib.id);
                        return (
                          <label
                            key={lib.id}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#07090F] px-2.5 py-1 text-xs text-[#CBD5E1]"
                          >
                            <input
                              type="checkbox"
                              checked={blocked}
                              onChange={(e) =>
                                setPolicyDraft({
                                  ...policyDraft,
                                  blockedLibraries: e.target.checked
                                    ? [...policyDraft.blockedLibraries, lib.id]
                                    : policyDraft.blockedLibraries.filter((x) => x !== lib.id),
                                })
                              }
                            />
                            Lock {lib.label}
                          </label>
                        );
                      })}
                    </div>
                  </div>

                  {policyMsg && <p className="text-xs text-cyan-300">{policyMsg}</p>}

                  <div className="flex justify-end gap-2">
                    <button
                      type="submit"
                      disabled={busy}
                      className="rounded-lg bg-amber-500 px-4 py-1.5 text-xs font-semibold text-black hover:bg-amber-400"
                    >
                      Save Parental Locks
                    </button>
                  </div>
                </form>
              )}

              {showCreate && (
                <form
                  onSubmit={handleCreate}
                  className="rounded-xl border border-[#1E293B] bg-[#111622] p-5 space-y-4"
                >
                  <h3 className="font-display text-sm font-semibold text-[#F1F5F9]">
                    Create New Profile
                  </h3>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-xs text-[#94A3B8]">Profile Name</label>
                      <input
                        type="text"
                        required
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        placeholder="e.g. Living Room, Alex, Kids"
                        className="h-9 w-full rounded-lg border border-[#1E293B] bg-[#07090F] px-3 text-xs text-[#F1F5F9]"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs text-[#94A3B8]">
                        Optional PIN Lock
                      </label>
                      <input
                        type="password"
                        inputMode="numeric"
                        value={newPin}
                        onChange={(e) => setNewPin(e.target.value)}
                        placeholder="Leave blank for no PIN"
                        className="h-9 w-full rounded-lg border border-[#1E293B] bg-[#07090F] px-3 font-mono-data text-xs text-[#F1F5F9]"
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-4">
                    <div className="flex items-center gap-1.5">
                      {AVATAR_COLORS.map((c) => (
                        <button
                          key={c}
                          type="button"
                          onClick={() => setAvatarColor(c)}
                          className={`h-6 w-6 rounded-full border-2 ${
                            avatarColor === c ? 'border-white scale-110' : 'border-transparent'
                          }`}
                          style={{ backgroundColor: c }}
                        />
                      ))}
                    </div>
                    <div className="flex items-center gap-1">
                      {AVATAR_EMOJIS.map((em) => (
                        <button
                          key={em}
                          type="button"
                          onClick={() => setAvatarEmoji(em)}
                          className={`flex h-7 w-7 items-center justify-center rounded-lg border text-sm ${
                            avatarEmoji === em
                              ? 'border-[#2563EB] bg-[#2563EB]/20'
                              : 'border-[#1E293B] bg-[#07090F]'
                          }`}
                        >
                          {em}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-2 border-t border-[#1E293B] pt-3">
                    <label className="flex items-center gap-2 text-xs text-[#F1F5F9]">
                      <input
                        type="checkbox"
                        checked={kidSafe}
                        onChange={(e) => setKidSafe(e.target.checked)}
                        className="accent-[#2563EB]"
                      />
                      <Shield size={13} className="text-[#10B981]" />
                      Restrict this profile to selected libraries
                    </label>
                    {kidSafe && (
                      <div className="flex flex-wrap gap-2 pl-5">
                        {LIBRARY_OPTIONS.map((lib) => {
                          const checked = allowedLibs.includes(lib.id);
                          return (
                            <label
                              key={lib.id}
                              className="inline-flex items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#07090F] px-2.5 py-1 text-xs text-[#CBD5E1]"
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={(e) =>
                                  setAllowedLibs((prev) =>
                                    e.target.checked
                                      ? [...prev, lib.id]
                                      : prev.filter((x) => x !== lib.id)
                                  )
                                }
                              />
                              {lib.label}
                            </label>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setShowCreate(false)}
                      className="rounded-lg border border-[#1E293B] px-3.5 py-1.5 text-xs text-[#94A3B8] hover:text-white"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={busy}
                      className="rounded-lg bg-[#2563EB] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#1D4ED8]"
                    >
                      Save Profile
                    </button>
                  </div>
                </form>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};
