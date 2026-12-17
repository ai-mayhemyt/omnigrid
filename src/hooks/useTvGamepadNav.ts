import { useEffect } from 'react';

export function useTvGamepadNav(enabled: boolean) {
  useEffect(() => {
    if (!enabled) {
      document.documentElement.classList.remove('tv-mode');
      return;
    }
    document.documentElement.classList.add('tv-mode');

    const moveFocus = (dir: 'up' | 'down' | 'left' | 'right') => {
      const focusables = Array.from(
        document.querySelectorAll<HTMLElement>(
          'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'
        )
      ).filter((el) => {
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0;
      });
      if (focusables.length === 0) return;

      const active = document.activeElement as HTMLElement | null;
      if (!active || !focusables.includes(active)) {
        focusables[0].focus();
        return;
      }

      const cur = active.getBoundingClientRect();
      const cx = cur.left + cur.width / 2;
      const cy = cur.top + cur.height / 2;

      let best: HTMLElement | null = null;
      let bestScore = Infinity;

      for (const el of focusables) {
        if (el === active) continue;
        const r = el.getBoundingClientRect();
        const ex = r.left + r.width / 2;
        const ey = r.top + r.height / 2;
        const dx = ex - cx;
        const dy = ey - cy;

        if (dir === 'left' && dx >= -4) continue;
        if (dir === 'right' && dx <= 4) continue;
        if (dir === 'up' && dy >= -4) continue;
        if (dir === 'down' && dy <= 4) continue;

        const primary = dir === 'left' || dir === 'right' ? Math.abs(dx) : Math.abs(dy);
        const cross = dir === 'left' || dir === 'right' ? Math.abs(dy) : Math.abs(dx);
        const score = primary + cross * 2.2;
        if (score < bestScore) {
          bestScore = score;
          best = el;
        }
      }

      if (best) {
        best.focus();
        best.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' });
      }
    };

    // Poll standard Gamepad API only while a controller is connected
    let lastActionAt = 0;
    let rafTimer: number | null = null;

    const hasConnectedGamepad = () => {
      const pads = navigator.getGamepads?.() || [];
      return pads.some((p) => Boolean(p && p.connected));
    };

    const startPolling = () => {
      if (rafTimer !== null) return;
      rafTimer = window.setInterval(() => {
        const pads = navigator.getGamepads?.() || [];
        const pad = pads.find((p) => p && p.connected);
        if (!pad) {
          if (rafTimer !== null) {
            window.clearInterval(rafTimer);
            rafTimer = null;
          }
          return;
        }
        const now = Date.now();
        if (now - lastActionAt < 180) return;

        const axX = pad.axes[0] || 0;
        const axY = pad.axes[1] || 0;
        if (pad.buttons[12]?.pressed || axY < -0.65) {
          lastActionAt = now;
          moveFocus('up');
        } else if (pad.buttons[13]?.pressed || axY > 0.65) {
          lastActionAt = now;
          moveFocus('down');
        } else if (pad.buttons[14]?.pressed || axX < -0.65) {
          lastActionAt = now;
          moveFocus('left');
        } else if (pad.buttons[15]?.pressed || axX > 0.65) {
          lastActionAt = now;
          moveFocus('right');
        } else if (pad.buttons[0]?.pressed) {
          lastActionAt = now;
          const active = document.activeElement as HTMLElement | null;
          active?.click();
        }
      }, 90);
    };

    const onGamepadConnected = () => startPolling();
    const onGamepadDisconnected = () => {
      if (!hasConnectedGamepad() && rafTimer !== null) {
        window.clearInterval(rafTimer);
        rafTimer = null;
      }
    };

    window.addEventListener('gamepadconnected', onGamepadConnected);
    window.addEventListener('gamepaddisconnected', onGamepadDisconnected);
    if (hasConnectedGamepad()) {
      startPolling();
    }

    return () => {
      document.documentElement.classList.remove('tv-mode');
      window.removeEventListener('gamepadconnected', onGamepadConnected);
      window.removeEventListener('gamepaddisconnected', onGamepadDisconnected);
      if (rafTimer !== null) window.clearInterval(rafTimer);
    };
  }, [enabled]);
}
