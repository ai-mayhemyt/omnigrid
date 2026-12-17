import React, { useEffect, useRef } from 'react';

export type AudioVisualizerMode = 'bars' | 'wave' | 'radial';

interface AudioVisualizerCanvasProps {
  analyserRef?: React.RefObject<AnalyserNode | null>;
  isPlaying: boolean;
  mode?: AudioVisualizerMode;
  height?: number;
  accentColor?: string;
  secondaryColor?: string;
  className?: string;
}

export const AudioVisualizerCanvas: React.FC<AudioVisualizerCanvasProps> = ({
  analyserRef,
  isPlaying,
  mode = 'bars',
  height = 180,
  accentColor = '#06B6D4',
  secondaryColor = '#3B82F6',
  className = '',
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    let rafId = 0;
    let phase = 0;
    let freqData = new Uint8Array(64);
    let timeData = new Uint8Array(64);

    const resize = () => {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const rect = canvas.getBoundingClientRect();
      const targetW = Math.max(120, Math.round(rect.width * dpr));
      const targetH = Math.max(40, Math.round(rect.height * dpr));
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }
    };

    const drawFrame = () => {
      resize();
      const w = canvas.width;
      const h = canvas.height;
      ctx.clearRect(0, 0, w, h);

      const analyser = analyserRef?.current || null;
      if (analyser) {
        if (freqData.length !== analyser.frequencyBinCount) {
          freqData = new Uint8Array(analyser.frequencyBinCount);
          timeData = new Uint8Array(analyser.fftSize);
        }
        analyser.getByteFrequencyData(freqData);
        analyser.getByteTimeDomainData(timeData);
      }

      // Check if analyser has real signal; otherwise render smooth ambient playback motion while playing
      let energy = 0;
      if (analyser && isPlaying) {
        for (let i = 0; i < Math.min(24, freqData.length); i++) {
          energy += freqData[i];
        }
      }
      const hasLiveAnalyser = Boolean(analyser && energy > 8);
      if (isPlaying && !prefersReducedMotion) {
        phase += 0.055;
      }

      const grad = ctx.createLinearGradient(0, h, w, 0);
      grad.addColorStop(0, accentColor);
      grad.addColorStop(1, secondaryColor);

      if (mode === 'wave') {
        ctx.lineWidth = Math.max(2, w / 260);
        ctx.strokeStyle = grad;
        ctx.beginPath();
        const points = hasLiveAnalyser ? timeData.length : 64;
        for (let i = 0; i < points; i++) {
          const x = (i / Math.max(1, points - 1)) * w;
          let norm = 0;
          if (hasLiveAnalyser) {
            norm = (timeData[i] - 128) / 128;
          } else if (isPlaying) {
            norm =
              (Math.sin(phase * 1.4 + i * 0.25) * 0.45 +
                Math.sin(phase * 2.1 + i * 0.52) * 0.25) *
              0.55;
          }
          const y = h / 2 + norm * (h * 0.36);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
      } else if (mode === 'radial') {
        const cx = w / 2;
        const cy = h / 2;
        const baseR = Math.min(w, h) * 0.24;
        const maxBar = Math.min(w, h) * 0.22;
        const count = 48;
        ctx.strokeStyle = grad;
        ctx.lineCap = 'round';
        ctx.lineWidth = Math.max(2, Math.min(5, w / 120));
        for (let i = 0; i < count; i++) {
          const angle = (i / count) * Math.PI * 2 - Math.PI / 2;
          let mag = 0.08;
          if (hasLiveAnalyser) {
            mag = (freqData[i % freqData.length] || 0) / 255;
          } else if (isPlaying) {
            mag =
              0.22 +
              0.26 * Math.abs(Math.sin(phase * 1.5 + i * 0.42)) +
              0.14 * Math.abs(Math.cos(phase * 2.2 - i * 0.28));
          }
          const r1 = baseR;
          const r2 = baseR + Math.max(4, mag * maxBar);
          ctx.beginPath();
          ctx.moveTo(cx + Math.cos(angle) * r1, cy + Math.sin(angle) * r1);
          ctx.lineTo(cx + Math.cos(angle) * r2, cy + Math.sin(angle) * r2);
          ctx.stroke();
        }
      } else {
        // Spectrum Bars
        const barCount = Math.min(48, Math.max(20, Math.floor(w / 14)));
        const gap = Math.max(2, Math.floor(w / (barCount * 4)));
        const barW = Math.max(2, (w - gap * (barCount - 1)) / barCount);
        ctx.fillStyle = grad;
        for (let i = 0; i < barCount; i++) {
          let mag = 0.08;
          if (hasLiveAnalyser) {
            const idx = Math.floor((i / barCount) * Math.min(freqData.length, 48));
            mag = (freqData[idx] || 0) / 255;
          } else if (isPlaying) {
            mag =
              0.18 +
              0.38 * Math.abs(Math.sin(phase * 1.3 + i * 0.36)) +
              0.24 * Math.abs(Math.cos(phase * 2.0 - i * 0.21));
          }
          const barH = Math.max(4, mag * (h * 0.88));
          const x = i * (barW + gap);
          const y = h - barH;
          const radius = Math.min(barW / 2, 4);
          ctx.beginPath();
          ctx.roundRect(x, y, barW, barH, [radius, radius, 0, 0]);
          ctx.fill();
        }
      }

      if (isPlaying && !prefersReducedMotion && !document.hidden) {
        rafId = window.requestAnimationFrame(drawFrame);
      }
    };

    const onVisibilityChange = () => {
      if (!document.hidden && isPlaying && !prefersReducedMotion) {
        if (rafId) window.cancelAnimationFrame(rafId);
        rafId = window.requestAnimationFrame(drawFrame);
      } else if (document.hidden && rafId) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    drawFrame();

    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [analyserRef, isPlaying, mode, accentColor, secondaryColor]);

  return (
    <canvas
      ref={canvasRef}
      style={{ height: `${height}px` }}
      className={`block w-full ${className}`}
      aria-label="Live audio visualizer"
    />
  );
};
