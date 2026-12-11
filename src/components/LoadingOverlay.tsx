import React, { useEffect, useState } from 'react';
import { ShieldAlert } from 'lucide-react';
import { AssetLoadProgress, getAssetProgress, subscribeAssetProgress } from '../game/assets';

export const LoadingOverlay: React.FC = () => {
  const [progress, setProgress] = useState<AssetLoadProgress>(() => getAssetProgress());
  const [dismissed, setDismissed] = useState(false);
  const [fading, setFading] = useState(false);
  const [allowSkip, setAllowSkip] = useState(false);

  useEffect(() => {
    const unsub = subscribeAssetProgress((next) => {
      setProgress(next);
    });
    const skipTimer = window.setTimeout(() => setAllowSkip(true), 2500);
    const safetyTimer = window.setTimeout(() => {
      setFading(true);
      window.setTimeout(() => setDismissed(true), 320);
    }, 5200);

    return () => {
      unsub();
      window.clearTimeout(skipTimer);
      window.clearTimeout(safetyTimer);
    };
  }, []);

  useEffect(() => {
    if (progress.done && !fading && !dismissed) {
      const fadeTimer = window.setTimeout(() => setFading(true), 220);
      const hideTimer = window.setTimeout(() => setDismissed(true), 560);
      return () => {
        window.clearTimeout(fadeTimer);
        window.clearTimeout(hideTimer);
      };
    }
  }, [progress.done, fading, dismissed]);

  if (dismissed) return null;

  const pct = Math.max(4, Math.min(100, progress.percent));

  return (
    <div
      className={`fixed inset-0 z-50 flex flex-col items-center justify-center bg-[#090b0f]/95 backdrop-blur-md transition-opacity duration-300 px-6 ${
        fading ? 'opacity-0 pointer-events-none' : 'opacity-100'
      }`}
    >
      <div className="w-full max-w-md border border-zinc-800/90 bg-zinc-950/90 rounded-xl p-6 shadow-2xl">
        <div className="flex items-center gap-3 mb-4">
          <div className="w-10 h-10 rounded-lg bg-amber-500/15 border border-amber-500/35 flex items-center justify-center text-amber-400">
            <ShieldAlert className="w-5 h-5" />
          </div>
          <div>
            <p className="text-[11px] uppercase tracking-[0.22em] text-amber-400/90 font-semibold">
              Sector 07 Deployment
            </p>
            <h2 className="text-xl font-bold tracking-tight text-zinc-100">
              DEAD ZONE: SURVIVAL
            </h2>
          </div>
        </div>

        <div className="mb-2 flex items-center justify-between text-xs text-zinc-400">
          <span className="truncate pr-3">{progress.label}</span>
          <span className="font-mono font-semibold text-amber-400">{pct}%</span>
        </div>

        <div className="w-full h-2.5 bg-zinc-900 border border-zinc-800 rounded-full overflow-hidden">
          <div
            className="h-full bg-gradient-to-r from-amber-600 via-amber-400 to-orange-300 transition-[width] duration-200 ease-out"
            style={{ width: `${pct}%` }}
          />
        </div>

        <div className="mt-4 flex items-center justify-between text-[11px] text-zinc-500">
          <span>
            {progress.total > 1
              ? `Assets ${Math.min(progress.loaded, progress.total)} / ${progress.total}`
              : 'Preparing renderer...'}
          </span>
          {(allowSkip || progress.percent >= 35) && !progress.done && (
            <button
              type="button"
              onClick={() => {
                setFading(true);
                window.setTimeout(() => setDismissed(true), 250);
              }}
              className="px-2.5 py-1 rounded border border-zinc-700 bg-zinc-900 hover:bg-zinc-800 text-zinc-200 font-medium cursor-pointer transition-colors"
            >
              Enter Now
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
