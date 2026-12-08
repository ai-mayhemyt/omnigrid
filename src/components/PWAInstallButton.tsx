import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { Download, Share, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  compact?: boolean;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({ compact = false }) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={install}
        title="Install OmniGrid App"
        aria-label="Install OmniGrid App"
        className={`inline-flex h-9 items-center gap-1.5 rounded-full bg-[#2563EB] font-medium text-white shadow-sm transition-colors hover:bg-[#1D4ED8] whitespace-nowrap shrink-0 ${
          compact ? 'px-2.5 xl:px-3 text-xs' : 'px-4 py-2 text-xs'
        }`}
      >
        <Download size={14} />
        <span className={compact ? 'hidden xl:inline' : ''}>Install App</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          title="Install OmniGrid App"
          aria-label="Install OmniGrid App"
          className={`inline-flex h-9 items-center gap-1.5 rounded-full border border-[#1E293B] bg-[#111622] font-medium text-[#F1F5F9] transition-colors hover:border-[#2563EB] whitespace-nowrap shrink-0 ${
            compact ? 'px-2.5 xl:px-3 text-xs' : 'px-3.5 py-2 text-xs'
          }`}
        >
          <Smartphone size={14} className="text-[#38BDF8]" />
          <span className={compact ? 'hidden xl:inline' : ''}>Install App</span>
        </button>

        {showIOSGuide &&
          typeof document !== 'undefined' &&
          createPortal(
            <div
              className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
              role="dialog"
              aria-modal="true"
              aria-label="Install OmniGrid on iOS"
            >
              <div className="w-full max-w-sm rounded-2xl border border-[#1E293B] bg-[#0B0F18] p-6 shadow-2xl">
                <div className="flex items-center justify-between">
                  <h3 className="font-display text-base font-bold text-[#F1F5F9]">
                    Install OmniGrid App
                  </h3>
                  <button
                    type="button"
                    onClick={() => setShowIOSGuide(false)}
                    aria-label="Close Install Guide"
                    className="rounded-lg p-1 text-[#94A3B8] hover:text-white"
                  >
                    <X size={16} />
                  </button>
                </div>
                <div className="mt-3 space-y-2.5 text-sm text-[#CBD5E1]">
                  <p className="flex items-center gap-2">
                    <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#2563EB]/20 font-mono-data text-xs text-[#38BDF8]">
                      1
                    </span>
                    <span>
                      Tap the <Share size={13} className="mx-1 inline text-[#38BDF8]" />
                      <strong>Share</strong> button in Safari.
                    </span>
                  </p>
                  <p className="flex items-center gap-2">
                    <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#2563EB]/20 font-mono-data text-xs text-[#38BDF8]">
                      2
                    </span>
                    <span>
                      Scroll down and tap <strong>Add to Home Screen</strong>.
                    </span>
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  className="mt-5 w-full rounded-lg bg-[#2563EB] py-2.5 text-xs font-semibold text-white hover:bg-[#1D4ED8]"
                >
                  Got It
                </button>
              </div>
            </div>,
            document.body
          )}
      </>
    );
  }

  return null;
};
