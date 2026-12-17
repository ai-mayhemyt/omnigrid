import { useCallback, useEffect, useRef, useState } from 'react';
import { AudioEqPresetId, AudioEqSettings } from '../types/omnigrid';

export const EQ_FREQUENCIES = [32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
export const EQ_LABELS = ['32', '64', '125', '250', '500', '1k', '2k', '4k', '8k', '16k'];

export const EQ_PRESETS: Record<Exclude<AudioEqPresetId, 'custom'>, { label: string; gains: number[] }> = {
  flat: { label: 'Flat', gains: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  bass: { label: 'Bass Boost', gains: [7, 6, 4.5, 2, 0, 0, 0, 1, 2, 2] },
  vocal: { label: 'Vocal Clarity', gains: [-3, -2, -1, 1.5, 3.5, 4.5, 4, 2.5, 1, 0] },
  cinema: { label: 'Cinema', gains: [4.5, 3.5, 1.5, 0, -1, 1, 2.5, 3, 2, 1] },
  rock: { label: 'Rock', gains: [4.5, 3, 1.5, -1.5, -2, 0.5, 2.5, 4, 4.5, 4] },
  electronic: { label: 'Electronic', gains: [5.5, 4.5, 2, 0, -2, 1, 2.5, 3.5, 4.5, 5] },
};

const EQ_STORAGE_KEY = 'omnigrid_audio_eq_v1';

const DEFAULT_EQ: AudioEqSettings = {
  enabled: false,
  preset: 'flat',
  gains: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  crossfadeSec: 2,
  loudnessNormalize: false,
  vocalReducer: false,
  silenceSkip: false,
};

function canUseWebAudioForUrl(src?: string): boolean {
  if (!src) return false;
  if (src.startsWith('/') || src.startsWith('blob:') || src.startsWith('data:')) return true;
  try {
    const parsed = new URL(src, window.location.origin);
    return parsed.origin === window.location.origin;
  } catch {
    return false;
  }
}

export function useAudioEngineEq(
  audioRef: React.RefObject<HTMLAudioElement | null>,
  activeSrc: string | undefined,
  isPlaying: boolean,
  onSleepPause: () => void,
  activeDeckKey: 'A' | 'B' = 'A'
) {
  const [eqSettings, setEqSettings] = useState<AudioEqSettings>(() => {
    try {
      const raw = localStorage.getItem(EQ_STORAGE_KEY);
      if (!raw) return DEFAULT_EQ;
      const parsed = JSON.parse(raw) as Partial<AudioEqSettings>;
      return {
        enabled: Boolean(parsed.enabled),
        preset: parsed.preset || 'flat',
        gains:
          Array.isArray(parsed.gains) && parsed.gains.length === 10
            ? parsed.gains.map((g) => Math.max(-12, Math.min(12, Number(g) || 0)))
            : DEFAULT_EQ.gains,
        crossfadeSec:
          typeof parsed.crossfadeSec === 'number'
            ? Math.max(0, Math.min(8, parsed.crossfadeSec))
            : 2,
        loudnessNormalize: Boolean(parsed.loudnessNormalize),
        vocalReducer: Boolean(parsed.vocalReducer),
        silenceSkip: Boolean(parsed.silenceSkip),
      };
    } catch {
      return DEFAULT_EQ;
    }
  });

  // Sleep Timer state
  const [sleepEndAtMs, setSleepEndAtMs] = useState<number | null>(null);
  const [sleepRemainingSec, setSleepRemainingSec] = useState<number | null>(null);
  const [sleepEndOfTrack, setSleepEndOfTrack] = useState(false);
  const [silenceBoosting, setSilenceBoosting] = useState(false);

  const audioCtxRef = useRef<AudioContext | null>(null);
  const inputBusRef = useRef<GainNode | null>(null);
  const filterNodesRef = useRef<BiquadFilterNode[]>([]);
  const compressorNodeRef = useRef<DynamicsCompressorNode | null>(null);
  const vocalDryGainRef = useRef<GainNode | null>(null);
  const vocalCancelGainRef = useRef<GainNode | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const attachedElementsRef = useRef<WeakSet<HTMLAudioElement>>(new WeakSet());
  const fadeTimersRef = useRef<WeakMap<HTMLAudioElement, number>>(new WeakMap());

  useEffect(() => {
    try {
      localStorage.setItem(EQ_STORAGE_KEY, JSON.stringify(eqSettings));
    } catch {
      // Ignore storage quota errors
    }
  }, [eqSettings]);

  const dspActive = Boolean(
    eqSettings.enabled || eqSettings.loudnessNormalize || eqSettings.vocalReducer || eqSettings.silenceSkip
  );

  const shouldAttachAnalyser = Boolean(
    isPlaying &&
      canUseWebAudioForUrl(activeSrc) &&
      (dspActive || (activeSrc && (activeSrc.startsWith('/api/server/') || activeSrc.startsWith('blob:'))))
  );

  // Connect Web Audio graph (shared bus for Deck A & Deck B) -> 10-band EQ -> Compressor -> Mid-Side Karaoke -> Analyser
  useEffect(() => {
    const el = audioRef.current;
    if (!el) return;

    if (!dspActive) {
      filterNodesRef.current.forEach((f) => {
        f.gain.value = 0;
      });
      if (compressorNodeRef.current) {
        compressorNodeRef.current.ratio.value = 1;
        compressorNodeRef.current.threshold.value = 0;
      }
      if (vocalDryGainRef.current && vocalCancelGainRef.current) {
        vocalDryGainRef.current.gain.value = 1;
        vocalCancelGainRef.current.gain.value = 0;
      }
      if (!shouldAttachAnalyser) {
        return;
      }
    }

    if (!canUseWebAudioForUrl(activeSrc)) {
      return;
    }

    try {
      if (!audioCtxRef.current) {
        const Ctx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (!Ctx) return;
        audioCtxRef.current = new Ctx();
      }
      const ctx = audioCtxRef.current;
      if (ctx.state === 'suspended' && isPlaying) {
        ctx.resume().catch(() => {});
      }

      if (!inputBusRef.current) {
        const bus = ctx.createGain();
        const filters = EQ_FREQUENCIES.map((freq, idx) => {
          const filter = ctx.createBiquadFilter();
          filter.type =
            idx === 0 ? 'lowshelf' : idx === EQ_FREQUENCIES.length - 1 ? 'highshelf' : 'peaking';
          filter.frequency.value = freq;
          filter.Q.value = 1.4;
          filter.gain.value = eqSettings.enabled ? eqSettings.gains[idx] || 0 : 0;
          return filter;
        });

        let prev: AudioNode = bus;
        for (const f of filters) {
          prev.connect(f);
          prev = f;
        }

        const comp = ctx.createDynamicsCompressor();
        comp.threshold.value = eqSettings.loudnessNormalize ? -22 : 0;
        comp.knee.value = 24;
        comp.ratio.value = eqSettings.loudnessNormalize ? 6 : 1;
        comp.attack.value = 0.005;
        comp.release.value = 0.2;
        prev.connect(comp);

        const dryGain = ctx.createGain();
        dryGain.gain.value = eqSettings.vocalReducer ? 0 : 1;
        const cancelGain = ctx.createGain();
        cancelGain.gain.value = eqSettings.vocalReducer ? 1 : 0;

        const splitter = ctx.createChannelSplitter(2);
        const merger = ctx.createChannelMerger(2);
        const invR = ctx.createGain();
        invR.gain.value = -1;
        const invL = ctx.createGain();
        invL.gain.value = -1;

        comp.connect(dryGain);
        comp.connect(splitter);
        splitter.connect(merger, 0, 0);
        splitter.connect(invR, 1);
        invR.connect(merger, 0, 0);
        splitter.connect(merger, 1, 1);
        splitter.connect(invL, 0);
        invL.connect(merger, 0, 1);
        merger.connect(cancelGain);

        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        analyser.smoothingTimeConstant = 0.78;

        dryGain.connect(analyser);
        cancelGain.connect(analyser);
        analyser.connect(ctx.destination);

        inputBusRef.current = bus;
        filterNodesRef.current = filters;
        compressorNodeRef.current = comp;
        vocalDryGainRef.current = dryGain;
        vocalCancelGainRef.current = cancelGain;
        analyserRef.current = analyser;
      }

      if (!attachedElementsRef.current.has(el) && inputBusRef.current) {
        const source = ctx.createMediaElementSource(el);
        source.connect(inputBusRef.current);
        attachedElementsRef.current.add(el);
      }

      filterNodesRef.current.forEach((filter, idx) => {
        filter.gain.value = eqSettings.enabled ? eqSettings.gains[idx] || 0 : 0;
      });
      if (compressorNodeRef.current) {
        compressorNodeRef.current.ratio.value = eqSettings.loudnessNormalize ? 6 : 1;
        compressorNodeRef.current.threshold.value = eqSettings.loudnessNormalize ? -22 : 0;
      }
      if (vocalDryGainRef.current && vocalCancelGainRef.current) {
        vocalDryGainRef.current.gain.value = eqSettings.vocalReducer ? 0 : 1;
        vocalCancelGainRef.current.gain.value = eqSettings.vocalReducer ? 1 : 0;
      }
    } catch {
      // Graceful fallback
    }
  }, [
    audioRef,
    activeSrc,
    activeDeckKey,
    dspActive,
    shouldAttachAnalyser,
    eqSettings.enabled,
    eqSettings.gains,
    eqSettings.loudnessNormalize,
    eqSettings.vocalReducer,
    isPlaying,
  ]);

  // Podcast Silence Skipper monitor using AnalyserNode RMS amplitude
  useEffect(() => {
    const el = audioRef.current;
    if (!eqSettings.silenceSkip || !isPlaying || !el || !analyserRef.current) {
      if (el && el.playbackRate > 1.7 && silenceBoosting) {
        el.playbackRate = 1;
        setSilenceBoosting(false);
      }
      return;
    }

    const buf = new Uint8Array(analyserRef.current.fftSize);
    let silentTicks = 0;
    let isBoosting = false;
    const baseRate = el.playbackRate <= 1.7 ? el.playbackRate : 1;

    const timer = window.setInterval(() => {
      if (!analyserRef.current || !audioRef.current) return;
      analyserRef.current.getByteTimeDomainData(buf);
      let sum = 0;
      for (let i = 0; i < buf.length; i++) {
        const v = (buf[i] - 128) / 128;
        sum += v * v;
      }
      const rms = Math.sqrt(sum / buf.length);
      if (rms < 0.014) {
        silentTicks++;
        if (silentTicks >= 3 && !isBoosting) {
          audioRef.current.playbackRate = 1.85;
          isBoosting = true;
          setSilenceBoosting(true);
        }
      } else {
        silentTicks = 0;
        if (audioRef.current.playbackRate > 1.7 || isBoosting) {
          audioRef.current.playbackRate = baseRate;
          isBoosting = false;
          setSilenceBoosting(false);
        }
      }
    }, 220);

    return () => {
      window.clearInterval(timer);
      if (audioRef.current && audioRef.current.playbackRate > 1.7) {
        audioRef.current.playbackRate = baseRate;
      }
      setSilenceBoosting(false);
    };
  }, [audioRef, activeDeckKey, eqSettings.silenceSkip, isPlaying]);

  // Sleep timer tick
  useEffect(() => {
    if (!sleepEndAtMs) {
      setSleepRemainingSec(null);
      return;
    }
    const update = () => {
      const rem = Math.max(0, Math.ceil((sleepEndAtMs - Date.now()) / 1000));
      setSleepRemainingSec(rem);
      if (rem <= 0) {
        setSleepEndAtMs(null);
        setSleepRemainingSec(null);
        onSleepPause();
      }
    };
    update();
    const timer = window.setInterval(update, 1000);
    return () => window.clearInterval(timer);
  }, [sleepEndAtMs, onSleepPause]);

  const setSleepTimerMinutes = useCallback((minutes: number) => {
    setSleepEndOfTrack(false);
    setSleepEndAtMs(Date.now() + minutes * 60 * 1000);
  }, []);

  const cancelSleepTimer = useCallback(() => {
    setSleepEndAtMs(null);
    setSleepRemainingSec(null);
    setSleepEndOfTrack(false);
  }, []);

  const applyEqPreset = useCallback((preset: Exclude<AudioEqPresetId, 'custom'>) => {
    const def = EQ_PRESETS[preset];
    setEqSettings((prev) => ({
      ...prev,
      enabled: true,
      preset,
      gains: [...def.gains],
    }));
  }, []);

  const setBandGain = useCallback((bandIdx: number, gainDb: number) => {
    setEqSettings((prev) => {
      const nextGains = [...prev.gains];
      nextGains[bandIdx] = Math.max(-12, Math.min(12, gainDb));
      return {
        ...prev,
        enabled: true,
        preset: 'custom',
        gains: nextGains,
      };
    });
  }, []);

  const toggleEqEnabled = useCallback(() => {
    setEqSettings((prev) => ({ ...prev, enabled: !prev.enabled }));
  }, []);

  const toggleLoudnessNormalize = useCallback(() => {
    setEqSettings((prev) => ({ ...prev, loudnessNormalize: !prev.loudnessNormalize }));
  }, []);

  const toggleVocalReducer = useCallback(() => {
    setEqSettings((prev) => ({ ...prev, vocalReducer: !prev.vocalReducer }));
  }, []);

  const toggleSilenceSkip = useCallback(() => {
    setEqSettings((prev) => ({ ...prev, silenceSkip: !prev.silenceSkip }));
  }, []);

  const setCrossfadeSec = useCallback((sec: number) => {
    setEqSettings((prev) => ({
      ...prev,
      crossfadeSec: Math.max(0, Math.min(8, sec)),
    }));
  }, []);

  const hydrateEqSettings = useCallback((incoming?: Partial<AudioEqSettings> | null) => {
    if (!incoming || typeof incoming !== 'object') return;
    setEqSettings((prev) => ({
      ...prev,
      enabled: typeof incoming.enabled === 'boolean' ? incoming.enabled : prev.enabled,
      preset: incoming.preset || prev.preset,
      gains:
        Array.isArray(incoming.gains) && incoming.gains.length === 10
          ? incoming.gains.map((g) => Math.max(-12, Math.min(12, Number(g) || 0)))
          : prev.gains,
      crossfadeSec:
        typeof incoming.crossfadeSec === 'number'
          ? Math.max(0, Math.min(8, incoming.crossfadeSec))
          : prev.crossfadeSec,
      loudnessNormalize:
        typeof incoming.loudnessNormalize === 'boolean'
          ? incoming.loudnessNormalize
          : prev.loudnessNormalize,
      vocalReducer:
        typeof incoming.vocalReducer === 'boolean' ? incoming.vocalReducer : prev.vocalReducer,
      silenceSkip:
        typeof incoming.silenceSkip === 'boolean' ? incoming.silenceSkip : prev.silenceSkip,
    }));
  }, []);

  const clearDeckFade = useCallback((el: HTMLAudioElement | null) => {
    if (!el) return;
    const prevTimer = fadeTimersRef.current.get(el);
    if (prevTimer) {
      window.clearInterval(prevTimer);
      fadeTimersRef.current.delete(el);
    }
  }, []);

  // Gentle volume fade-in helper for single-element transitions
  const triggerVolumeFadeIn = useCallback(
    (targetVolume: number, muted: boolean, targetEl?: HTMLAudioElement | null) => {
      const el = targetEl ?? audioRef.current;
      if (!el || muted || eqSettings.crossfadeSec <= 0) return;
      clearDeckFade(el);
      const steps = Math.max(12, Math.round(eqSettings.crossfadeSec * 15));
      const stepMs = (eqSettings.crossfadeSec * 1000) / steps;
      let step = 0;
      el.volume = Math.min(targetVolume, 0.04);
      const timer = window.setInterval(() => {
        step++;
        const ratio = Math.min(1, step / steps);
        // Smooth equal-power fade-in curve
        const curved = Math.sin((ratio * Math.PI) / 2);
        el.volume = Math.max(0, Math.min(1, targetVolume * curved));
        if (step >= steps) {
          window.clearInterval(timer);
          fadeTimersRef.current.delete(el);
        }
      }, stepMs);
      fadeTimersRef.current.set(el, timer);
    },
    [audioRef, clearDeckFade, eqSettings.crossfadeSec]
  );

  // True overlapping Dual-Deck Crossfade: fades outgoingEl down to 0 and pauses while incomingEl fades in
  const triggerDeckFadeOut = useCallback(
    (outgoingEl: HTMLAudioElement | null, muted: boolean) => {
      if (!outgoingEl) return;
      clearDeckFade(outgoingEl);
      if (muted || eqSettings.crossfadeSec <= 0 || outgoingEl.paused) {
        outgoingEl.pause();
        outgoingEl.removeAttribute('src');
        outgoingEl.load();
        return;
      }
      const startVol = Math.max(0.05, outgoingEl.volume);
      const steps = Math.max(12, Math.round(eqSettings.crossfadeSec * 15));
      const stepMs = (eqSettings.crossfadeSec * 1000) / steps;
      let step = 0;
      const timer = window.setInterval(() => {
        step++;
        const ratio = Math.max(0, 1 - step / steps);
        // Smooth equal-power fade-out curve
        const curved = Math.cos(((1 - ratio) * Math.PI) / 2);
        outgoingEl.volume = Math.max(0, Math.min(1, startVol * curved));
        if (step >= steps) {
          window.clearInterval(timer);
          fadeTimersRef.current.delete(outgoingEl);
          outgoingEl.pause();
          outgoingEl.volume = startVol;
        }
      }, stepMs);
      fadeTimersRef.current.set(outgoingEl, timer);
    },
    [clearDeckFade, eqSettings.crossfadeSec]
  );

  return {
    eqSettings,
    setEqSettings,
    hydrateEqSettings,
    applyEqPreset,
    setBandGain,
    toggleEqEnabled,
    toggleLoudnessNormalize,
    toggleVocalReducer,
    toggleSilenceSkip,
    silenceBoosting,
    setCrossfadeSec,
    clearDeckFade,
    triggerVolumeFadeIn,
    triggerDeckFadeOut,
    analyserRef,
    sleepRemainingSec,
    sleepEndOfTrack,
    setSleepEndOfTrack,
    setSleepTimerMinutes,
    cancelSleepTimer,
  };
}
