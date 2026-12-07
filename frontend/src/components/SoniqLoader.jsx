import React, { useEffect, useState } from 'react';

/**
 * Animated SONIQ / VYBE AI Logo Loading Screen & Smooth Transition Overlay.
 * Supports:
 *  - variant="splash": Fullscreen animated boot screen with smooth fade/scale exit
 *  - variant="inline": Compact centered animated loader for React.lazy tab transitions
 */
export default function SoniqLoader({
  variant = 'inline',
  label = 'Initializing SONIQ / VYBE Studio...',
  sublabel = '64-Bit DSP • Frame-Accurate Timeline • Google Drive Cloud',
  onFinish,
  minDurationMs = 950,
}) {
  const [exiting, setExiting] = useState(false);
  const [gone, setGone] = useState(false);

  useEffect(() => {
    if (variant !== 'splash') return;
    const t1 = setTimeout(() => setExiting(true), minDurationMs);
    const t2 = setTimeout(() => {
      setGone(true);
      if (onFinish) onFinish();
    }, minDurationMs + 420);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
    };
  }, [variant, minDurationMs, onFinish]);

  if (variant === 'splash' && gone) return null;

  const isSplash = variant === 'splash';

  return (
    <div
      className={
        isSplash
          ? `fixed inset-0 z-[100] flex flex-col items-center justify-center bg-[#05070d] transition-all duration-500 ease-out ${
              exiting ? 'opacity-0 scale-105 pointer-events-none' : 'opacity-100 scale-100'
            }`
          : 'flex-1 min-h-[360px] w-full flex flex-col items-center justify-center bg-[#07090e]/95 animate-fade-in py-16'
      }
    >
      {/* Ambient Radial Glow */}
      <div className="relative flex items-center justify-center">
        {/* Outer rotating conic orbital ring */}
        <div
          className="absolute w-32 h-32 rounded-full opacity-60 blur-[1px]"
          style={{
            background:
              'conic-gradient(from 0deg, transparent 0deg, #06b6d4 90deg, #8b5cf6 200deg, transparent 320deg)',
            animation: 'spin 2.2s linear infinite',
          }}
        />
        {/* Expanding sonar pulse rings */}
        <div
          className="absolute w-28 h-28 rounded-full border border-cyan-400/40"
          style={{ animation: 'ping 2.1s cubic-bezier(0, 0, 0.2, 1) infinite' }}
        />
        <div
          className="absolute w-24 h-24 rounded-full border border-violet-500/40"
          style={{ animation: 'ping 2.1s cubic-bezier(0, 0, 0.2, 1) 0.55s infinite' }}
        />

        {/* Core SONIQ Logo Medallion */}
        <div className="relative w-24 h-24 rounded-2xl bg-gradient-to-br from-[#0d1324] via-[#090d18] to-[#05070d] border border-cyan-500/50 shadow-2xl shadow-cyan-500/25 flex items-center justify-center overflow-hidden">
          <div className="absolute inset-0 bg-gradient-to-tr from-cyan-500/10 via-transparent to-violet-500/15" />
          <img
            src="/rydetech_logo.svg"
            alt="SONIQ AI"
            className="w-13 h-13 object-contain relative z-10 drop-shadow-[0_0_12px_rgba(34,211,238,0.65)] animate-pulse"
            style={{ width: '3.25rem', height: '3.25rem' }}
          />
        </div>
      </div>

      {/* Brand Wordmark */}
      <div className="mt-7 text-center space-y-1.5">
        <div className="flex items-center justify-center space-x-2">
          <span className="text-xs font-mono font-bold tracking-[0.35em] text-cyan-400/90 uppercase">
            RYDETECH
          </span>
          <span className="text-slate-600 font-mono">/</span>
          <span className="text-lg font-black font-mono tracking-[0.22em] text-transparent bg-clip-text bg-gradient-to-r from-cyan-300 via-white to-violet-400">
            SONIQ × VYBE AI
          </span>
        </div>
        <p className="text-xs font-mono text-slate-400 tracking-wide">{label}</p>
        {isSplash && (
          <p className="text-[10px] font-mono text-slate-500 tracking-wider uppercase">{sublabel}</p>
        )}
      </div>

      {/* Animated Harmonic Equalizer Bars */}
      <div className="mt-5 flex items-end space-x-1 h-6" aria-hidden="true">
        {[0.35, 0.75, 1.0, 0.6, 0.9, 0.45, 0.85, 0.55, 0.95, 0.4].map((h, i) => (
          <span
            key={i}
            className="w-1 rounded-full bg-gradient-to-t from-cyan-500 via-sky-400 to-violet-400"
            style={{
              height: `${Math.round(h * 22)}px`,
              animation: `soniqEqPulse 0.95s ease-in-out ${i * 0.08}s infinite alternate`,
            }}
          />
        ))}
      </div>

      {/* Shimmer Progress Bar */}
      <div className="mt-5 w-56 h-1 rounded-full bg-slate-800/90 overflow-hidden border border-slate-700/60">
        <div
          className="h-full w-1/2 rounded-full bg-gradient-to-r from-cyan-400 via-sky-300 to-violet-500"
          style={{ animation: 'soniqShimmer 1.15s ease-in-out infinite' }}
        />
      </div>
    </div>
  );
}
