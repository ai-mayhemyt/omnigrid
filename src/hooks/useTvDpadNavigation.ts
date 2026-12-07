import { useEffect } from 'react';

function isTextInputElement(el: Element | null): boolean {
  if (!el) return false;
  const tag = el.tagName.toLowerCase();
  if (tag === 'input') {
    const type = (el as HTMLInputElement).type;
    return !['button', 'submit', 'checkbox', 'radio', 'range'].includes(type);
  }
  return tag === 'textarea' || tag === 'select' || (el as HTMLElement).isContentEditable;
}

export function useTvDpadNavigation(enabled: boolean, onBack?: () => void) {
  useEffect(() => {
    const root = document.documentElement;
    if (enabled) {
      root.classList.add('tv-mode');
    } else {
      root.classList.remove('tv-mode');
    }
    return () => {
      root.classList.remove('tv-mode');
    };
  }, [enabled]);

  useEffect(() => {
    if (!enabled) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      const active = document.activeElement;
      if (isTextInputElement(active)) {
        if (e.key === 'Escape') {
          (active as HTMLElement).blur();
        }
        return;
      }

      if (e.key === 'Escape' || e.key === 'Backspace') {
        if (onBack) {
          e.preventDefault();
          onBack();
        }
        return;
      }

      if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) {
        return;
      }

      const candidates = Array.from(
        document.querySelectorAll<HTMLElement>(
          'button:not([disabled]), a[href], [tabindex]:not([tabindex="-1"]), input[type="range"], select'
        )
      ).filter((el) => {
        const rect = el.getBoundingClientRect();
        const style = window.getComputedStyle(el);
        return (
          rect.width > 0 &&
          rect.height > 0 &&
          style.visibility !== 'hidden' &&
          style.display !== 'none'
        );
      });

      if (candidates.length === 0) return;

      const current =
        active && candidates.includes(active as HTMLElement)
          ? (active as HTMLElement)
          : candidates[0];

      if (!active || !candidates.includes(active as HTMLElement)) {
        e.preventDefault();
        current.focus();
        current.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        return;
      }

      const cRect = current.getBoundingClientRect();
      const cx = cRect.left + cRect.width / 2;
      const cy = cRect.top + cRect.height / 2;

      let bestEl: HTMLElement | null = null;
      let bestScore = Infinity;

      for (const el of candidates) {
        if (el === current) continue;
        const r = el.getBoundingClientRect();
        const tx = r.left + r.width / 2;
        const ty = r.top + r.height / 2;
        const dx = tx - cx;
        const dy = ty - cy;

        if (e.key === 'ArrowRight' && dx <= 8) continue;
        if (e.key === 'ArrowLeft' && dx >= -8) continue;
        if (e.key === 'ArrowDown' && dy <= 8) continue;
        if (e.key === 'ArrowUp' && dy >= -8) continue;

        const primary =
          e.key === 'ArrowRight' || e.key === 'ArrowLeft' ? Math.abs(dx) : Math.abs(dy);
        const secondary =
          e.key === 'ArrowRight' || e.key === 'ArrowLeft' ? Math.abs(dy) : Math.abs(dx);

        const score = primary + secondary * 2.4;
        if (score < bestScore) {
          bestScore = score;
          bestEl = el;
        }
      }

      if (bestEl) {
        e.preventDefault();
        bestEl.focus();
        bestEl.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' });
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [enabled, onBack]);
}
