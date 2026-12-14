import React, { useState } from 'react';
import { Clock, RotateCcw, Sliders, Volume2, X } from 'lucide-react';
import { AudioEqPresetId, AudioEqSettings } from '../types/omnigrid';
import { EQ_LABELS, EQ_PRESETS } from '../hooks/useAudioEngineEq';

interface AudioControlsModalProps {
  isOpen: boolean;
  eqSettings: AudioEqSettings;
  sleepRemainingSec: number | null;
  sleepEndOfTrack: boolean;
  silenceBoosting?: boolean;
  onClose: () => void;
  onToggleEq: () => void;
  onToggleLoudness?: () => void;
  onToggleVocalReducer?: () => void;
  onToggleSilenceSkip?: () => void;
  onApplyPreset: (preset: Exclude<AudioEqPresetId, 'custom'>) => void;
  onBandChange: (bandIdx: number, gainDb: number) => void;
  onCrossfadeChange: (sec: number) => void;
  onSetSleepMinutes: (min: number) => void;
  onToggleSleepEndOfTrack: () => void;
  onCancelSleep: () => void;
}

function formatTimer(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export const AudioControlsModal: React.FC<AudioControlsModalProps> = ({
  isOpen,
  eqSettings,
  sleepRemainingSec,
  sleepEndOfTrack,
  silenceBoosting = false,
  onClose,
  onToggleEq,
  onToggleLoudness,
  onToggleVocalReducer,
  onToggleSilenceSkip,
  onApplyPreset,
  onBandChange,
  onCrossfadeChange,
  onSetSleepMinutes,
  onToggleSleepEndOfTrack,
  onCancelSleep,
}) => {
  const [customSleepMin, setCustomSleepMin] = useState('20');

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-md">
      <div className="w-full max-w-2xl overflow-hidden rounded-2xl border border-[#1E293B] bg-[#0B0F18] shadow-2xl">
        <div className="flex items-center justify-between border-b border-[#1E293B] px-6 py-4">
          <div className="flex items-center gap-2.5">
            <Sliders size={18} className="text-[#06B6D4]" />
            <h2 className="font-display text-lg font-bold text-[#F1F5F9]">
              Audio DSP · 10-Band EQ & Sleep Timer
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Audio Controls"
            className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#1E293B] bg-[#111622] text-[#94A3B8] hover:text-white"
          >
            <X size={16} />
          </button>
        </div>

        <div className="p-6 space-y-6 max-h-[82vh] overflow-y-auto">
          {/* 10-Band Equalizer */}
          <section className="rounded-xl border border-[#1E293B] bg-[#111622] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="font-display text-sm font-semibold text-[#F1F5F9]">
                  10-Band Graphic Equalizer
                </h3>
                <p className="text-xs text-[#94A3B8]">
                  Live Web Audio peaking filters (server & local audio tracks)
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => onApplyPreset('flat')}
                  title="Reset all 10 bands to 0 dB"
                  className="inline-flex items-center gap-1 rounded-lg border border-[#1E293B] bg-[#07090F] px-2.5 py-1.5 text-xs font-medium text-[#CBD5E1] hover:border-[#334155] hover:text-white whitespace-nowrap shrink-0"
                >
                  <RotateCcw size={12} />
                  Reset Flat
                </button>
                <button
                  type="button"
                  onClick={onToggleEq}
                  className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                    eqSettings.enabled
                      ? 'border-[#06B6D4] bg-[#06B6D4]/20 text-[#22D3EE]'
                      : 'border-[#1E293B] bg-[#07090F] text-[#94A3B8]'
                  }`}
                >
                  {eqSettings.enabled ? 'EQ Active' : 'EQ Bypassed'}
                </button>
              </div>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {(Object.keys(EQ_PRESETS) as Array<Exclude<AudioEqPresetId, 'custom'>>).map(
                (presetKey) => (
                  <button
                    key={presetKey}
                    type="button"
                    onClick={() => onApplyPreset(presetKey)}
                    className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                      eqSettings.preset === presetKey
                        ? 'border-[#06B6D4] bg-[#06B6D4] text-[#07090F]'
                        : 'border-[#1E293B] bg-[#07090F] text-[#CBD5E1] hover:border-[#334155]'
                    }`}
                  >
                    {EQ_PRESETS[presetKey].label}
                  </button>
                )
              )}
            </div>

            <div className="grid grid-cols-5 gap-3 sm:grid-cols-10">
              {eqSettings.gains.map((gain, idx) => (
                <div key={EQ_LABELS[idx]} className="flex flex-col items-center gap-2">
                  <span className="font-mono-data text-[10px] text-[#06B6D4]">
                    {gain > 0 ? `+${gain}` : gain}dB
                  </span>
                  <input
                    type="range"
                    min={-12}
                    max={12}
                    step={0.5}
                    value={gain}
                    onChange={(e) => onBandChange(idx, Number(e.target.value))}
                    aria-label={`${EQ_LABELS[idx]} Hz`}
                    className="h-24 w-2 cursor-pointer accent-[#06B6D4]"
                    style={{ writingMode: 'vertical-lr', direction: 'rtl' }}
                  />
                  <span className="font-mono-data text-[10px] text-[#94A3B8]">
                    {EQ_LABELS[idx]}
                  </span>
                </div>
              ))}
            </div>
          </section>

          {/* DSP Smart Enhancements */}
          <section className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            {onToggleLoudness && (
              <button
                type="button"
                onClick={onToggleLoudness}
                className={`rounded-xl border p-3.5 text-left transition ${
                  eqSettings.loudnessNormalize
                    ? 'border-[#06B6D4] bg-[#06B6D4]/15'
                    : 'border-[#1E293B] bg-[#111622]'
                }`}
              >
                <p className="text-xs font-semibold text-white">Loudness Leveler</p>
                <p className="mt-1 text-[11px] text-[#94A3B8]">
                  {eqSettings.loudnessNormalize ? 'Active · ReplayGain DSP' : 'Off · Dynamic peak range'}
                </p>
              </button>
            )}
            {onToggleVocalReducer && (
              <button
                type="button"
                onClick={onToggleVocalReducer}
                className={`rounded-xl border p-3.5 text-left transition ${
                  eqSettings.vocalReducer
                    ? 'border-[#EC4899] bg-[#EC4899]/15'
                    : 'border-[#1E293B] bg-[#111622]'
                }`}
              >
                <p className="text-xs font-semibold text-white">Karaoke Vocal Off</p>
                <p className="mt-1 text-[11px] text-[#94A3B8]">
                  {eqSettings.vocalReducer ? 'Center vocals attenuated' : 'Full stereo mix'}
                </p>
              </button>
            )}
            {onToggleSilenceSkip && (
              <button
                type="button"
                onClick={onToggleSilenceSkip}
                className={`rounded-xl border p-3.5 text-left transition ${
                  eqSettings.silenceSkip
                    ? 'border-[#F59E0B] bg-[#F59E0B]/15'
                    : 'border-[#1E293B] bg-[#111622]'
                }`}
              >
                <p className="text-xs font-semibold text-white">Silence Skipper</p>
                <p className="mt-1 text-[11px] text-[#94A3B8]">
                  {eqSettings.silenceSkip
                    ? silenceBoosting
                      ? 'Fast-forwarding dead air...'
                      : 'Active · Talk/Podcasts'
                    : 'Off · Normal timing'}
                </p>
              </button>
            )}
          </section>

          {/* Crossfade */}
          <section className="rounded-xl border border-[#1E293B] bg-[#111622] p-5">
            <div className="flex items-center justify-between gap-4">
              <div className="flex items-center gap-2.5">
                <Volume2 size={16} className="text-[#06B6D4]" />
                <div>
                  <h3 className="font-display text-sm font-semibold text-[#F1F5F9]">
                    Track Transition Crossfade
                  </h3>
                  <p className="text-xs text-[#94A3B8]">
                    Smooth fade-in ramp when skipping or advancing music queue
                  </p>
                </div>
              </div>
              <span className="font-mono-data text-sm font-bold text-[#06B6D4]">
                {eqSettings.crossfadeSec}s
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={8}
              step={1}
              value={eqSettings.crossfadeSec}
              onChange={(e) => onCrossfadeChange(Number(e.target.value))}
              className="mt-3 h-1.5 w-full cursor-pointer accent-[#06B6D4]"
            />
            <div className="mt-2.5 flex flex-wrap gap-1.5">
              {[0, 2, 4, 6, 8].map((sec) => (
                <button
                  key={sec}
                  type="button"
                  onClick={() => onCrossfadeChange(sec)}
                  className={`rounded-md border px-2 py-0.5 font-mono-data text-[11px] transition-colors ${
                    eqSettings.crossfadeSec === sec
                      ? 'border-[#06B6D4] bg-[#06B6D4]/20 text-[#22D3EE]'
                      : 'border-[#1E293B] bg-[#07090F] text-[#94A3B8] hover:text-white'
                  }`}
                >
                  {sec === 0 ? 'Off' : `${sec}s`}
                </button>
              ))}
            </div>
          </section>

          {/* Sleep Timer */}
          <section className="rounded-xl border border-[#1E293B] bg-[#111622] p-5 space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <Clock size={16} className="text-[#8B5CF6]" />
                <div>
                  <h3 className="font-display text-sm font-semibold text-[#F1F5F9]">
                    Sleep Timer
                  </h3>
                  <p className="text-xs text-[#94A3B8]">
                    Automatically pauses Music, Radio, or Audiobooks
                  </p>
                </div>
              </div>
              {sleepRemainingSec !== null ? (
                <span className="font-mono-data rounded-lg border border-[#8B5CF6]/40 bg-[#8B5CF6]/15 px-2.5 py-1 text-xs font-bold text-[#C4B5FD]">
                  {formatTimer(sleepRemainingSec)} left
                </span>
              ) : sleepEndOfTrack ? (
                <span className="font-mono-data rounded-lg border border-[#8B5CF6]/40 bg-[#8B5CF6]/15 px-2.5 py-1 text-xs font-bold text-[#C4B5FD]">
                  Ends after track
                </span>
              ) : null}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {[15, 30, 45, 60, 90].map((min) => (
                <button
                  key={min}
                  type="button"
                  onClick={() => onSetSleepMinutes(min)}
                  className="rounded-lg border border-[#1E293B] bg-[#07090F] px-3 py-1.5 font-mono-data text-xs text-[#F1F5F9] hover:border-[#8B5CF6] whitespace-nowrap shrink-0"
                >
                  {min}m
                </button>
              ))}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const mins = Math.max(1, Math.min(360, Math.round(Number(customSleepMin) || 0)));
                  if (mins > 0) onSetSleepMinutes(mins);
                }}
                className="inline-flex items-center gap-1"
              >
                <input
                  type="number"
                  min={1}
                  max={360}
                  value={customSleepMin}
                  onChange={(e) => setCustomSleepMin(e.target.value)}
                  aria-label="Custom sleep timer minutes"
                  className="h-8 w-14 rounded-lg border border-[#1E293B] bg-[#07090F] px-2 font-mono-data text-xs text-[#F1F5F9] focus:border-[#8B5CF6] focus:outline-none"
                />
                <button
                  type="submit"
                  className="h-8 rounded-lg border border-[#1E293B] bg-[#07090F] px-2.5 text-xs font-medium text-[#C4B5FD] hover:border-[#8B5CF6]"
                >
                  Set m
                </button>
              </form>
              <button
                type="button"
                onClick={onToggleSleepEndOfTrack}
                className={`rounded-lg border px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 ${
                  sleepEndOfTrack
                    ? 'border-[#8B5CF6] bg-[#8B5CF6]/20 text-white'
                    : 'border-[#1E293B] bg-[#07090F] text-[#CBD5E1] hover:border-[#8B5CF6]'
                }`}
              >
                End of Track
              </button>
              {(sleepRemainingSec !== null || sleepEndOfTrack) && (
                <button
                  type="button"
                  onClick={onCancelSleep}
                  className="rounded-lg border border-red-500/30 bg-red-950/30 px-3 py-1.5 text-xs text-red-200 hover:bg-red-950/50 whitespace-nowrap shrink-0"
                >
                  Cancel Timer
                </button>
              )}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
};
