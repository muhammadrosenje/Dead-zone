import React, { useRef, useState } from 'react';
import { Crosshair, RotateCw, ArrowUp, Zap } from 'lucide-react';

interface TouchControlsProps {
  visible: boolean;
  onMoveInput: (x: number, y: number, sprint: boolean, fire: boolean) => void;
  onLookDelta: (dx: number, dy: number) => void;
  onReload: () => void;
  onJump: () => void;
  onInteract: () => void;
  hasNearbyPickup: boolean;
}

export const TouchControls: React.FC<TouchControlsProps> = ({
  visible,
  onMoveInput,
  onLookDelta,
  onReload,
  onJump,
  onInteract,
  hasNearbyPickup,
}) => {
  const [knob, setKnob] = useState({ x: 0, y: 0 });
  const [sprint, setSprint] = useState(false);
  const [firing, setFiring] = useState(false);
  const moveRef = useRef({ x: 0, y: 0 });
  const sprintRef = useRef(false);
  const fireRef = useRef(false);
  const joyOrigin = useRef<{ x: number; y: number } | null>(null);
  const lookLast = useRef<{ x: number; y: number } | null>(null);

  if (!visible) return null;

  const pushState = () => {
    onMoveInput(moveRef.current.x, moveRef.current.y, sprintRef.current, fireRef.current);
  };

  return (
    <div className="fixed inset-0 z-20 pointer-events-none select-none touch-none">
      {/* Right Half Look Touch Surface */}
      <div
        className="fixed top-20 right-0 bottom-36 left-1/2 pointer-events-auto"
        onTouchStart={(e) => {
          const t = e.changedTouches[0];
          lookLast.current = { x: t.clientX, y: t.clientY };
        }}
        onTouchMove={(e) => {
          const t = e.changedTouches[0];
          if (lookLast.current) {
            onLookDelta((t.clientX - lookLast.current.x) * 1.4, (t.clientY - lookLast.current.y) * 1.4);
          }
          lookLast.current = { x: t.clientX, y: t.clientY };
        }}
        onTouchEnd={() => {
          lookLast.current = null;
        }}
      />

      {/* Left Virtual Movement Joystick */}
      <div
        className="fixed bottom-28 left-6 w-28 h-28 rounded-full bg-[#0b0d10]/70 border border-white/20 flex items-center justify-center pointer-events-auto"
        onTouchStart={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          joyOrigin.current = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
        }}
        onTouchMove={(e) => {
          const t = e.changedTouches[0];
          if (!joyOrigin.current) return;
          const maxR = 42;
          const dx = t.clientX - joyOrigin.current.x;
          const dy = t.clientY - joyOrigin.current.y;
          const dist = Math.hypot(dx, dy);
          const clamped = Math.min(maxR, dist);
          const angle = Math.atan2(dy, dx);
          const kx = Math.cos(angle) * clamped;
          const ky = Math.sin(angle) * clamped;
          setKnob({ x: kx, y: ky });
          moveRef.current = { x: kx / maxR, y: -ky / maxR };
          pushState();
        }}
        onTouchEnd={() => {
          joyOrigin.current = null;
          setKnob({ x: 0, y: 0 });
          moveRef.current = { x: 0, y: 0 };
          pushState();
        }}
      >
        <div
          className="w-11 h-11 rounded-full bg-amber-500/80 border border-amber-300"
          style={{ transform: `translate(${knob.x}px, ${knob.y}px)` }}
        />
      </div>

      {/* Right Action Buttons */}
      <div className="fixed bottom-28 right-5 flex flex-col items-end gap-3 pointer-events-auto">
        {hasNearbyPickup && (
          <button
            onTouchStart={(e) => {
              e.preventDefault();
              onInteract();
            }}
            onClick={onInteract}
            className="px-4 py-2.5 rounded-lg bg-emerald-600 text-white font-semibold text-xs shadow-lg"
          >
            Pick Up (E)
          </button>
        )}
        <div className="flex items-center gap-2.5">
          <button
            onClick={() => {
              const next = !sprintRef.current;
              sprintRef.current = next;
              setSprint(next);
              pushState();
            }}
            className={`w-12 h-12 rounded-full border flex items-center justify-center ${
              sprint ? 'bg-amber-500 text-zinc-950 border-amber-300' : 'bg-[#0b0d10]/80 text-zinc-200 border-white/20'
            }`}
            aria-label="Toggle Sprint"
          >
            <Zap className="w-5 h-5" />
          </button>
          <button
            onTouchStart={(e) => {
              e.preventDefault();
              onJump();
            }}
            onClick={onJump}
            className="w-12 h-12 rounded-full bg-[#0b0d10]/80 border border-white/20 text-zinc-200 flex items-center justify-center"
            aria-label="Jump"
          >
            <ArrowUp className="w-5 h-5" />
          </button>
          <button
            onTouchStart={(e) => {
              e.preventDefault();
              onReload();
            }}
            onClick={onReload}
            className="w-12 h-12 rounded-full bg-[#0b0d10]/80 border border-white/20 text-zinc-200 flex items-center justify-center"
            aria-label="Reload"
          >
            <RotateCw className="w-5 h-5" />
          </button>
        </div>
        <button
          onTouchStart={(e) => {
            e.preventDefault();
            fireRef.current = true;
            setFiring(true);
            pushState();
          }}
          onTouchEnd={() => {
            fireRef.current = false;
            setFiring(false);
            pushState();
          }}
          className={`w-18 h-18 rounded-full border-2 flex items-center justify-center ${
            firing ? 'bg-red-600 border-red-300' : 'bg-red-600/80 border-red-400/60'
          } text-white`}
          aria-label="Fire Weapon"
        >
          <Crosshair className="w-7 h-7" />
        </button>
      </div>
    </div>
  );
};
