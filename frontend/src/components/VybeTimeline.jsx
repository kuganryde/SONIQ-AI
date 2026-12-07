import React, { useRef, useState, useEffect, useCallback } from 'react';
import {
  Scissors,
  Trash2,
  Copy,
  Undo2,
  Redo2,
  Volume2,
  Eye,
  ZoomIn,
  ZoomOut,
  Magnet,
  Music,
  ExternalLink,
  ChevronLeft,
  ChevronRight,
  Layers,
  Sparkles,
  PlusSquare
} from 'lucide-react';
import { formatSMPTE, snapToFrame, AE_TRANSITIONS } from '../utils/aeMotionEngine';

export default function VybeTimeline({
  duration = 30.0,
  currentTime = 0.0,
  fps = 30,
  onChangeFps,
  isPlaying = false,
  onTogglePlay,
  onSeek,
  videoClips = [],
  audioClips = [],
  overlayClips = [],
  assets = [],
  selectedClipId = null,
  onSelectClip,
  selectedTransition = 'dissolve',
  transitionDuration = 0.6,
  onSelectTransition,
  onSplitClip,
  onDeleteClip,
  onDuplicateClip,
  onUpdateClip,
  onPatchAssetAtPlayhead,
  canUndo = false,
  canRedo = false,
  onUndo,
  onRedo,
  onSendToSoniq
}) {
  const [zoom, setZoom] = useState(55); // Pixels per second (15 - 240)
  const [snapping, setSnapping] = useState(true);
  const [rippleMode, setRippleMode] = useState(true);
  const [patchMenuOpen, setPatchMenuOpen] = useState(false);
  const [transitionPopoverIdx, setTransitionPopoverIdx] = useState(null);
  const [dragState, setDragState] = useState(null);
  const timelineRef = useRef(null);

  const frameDur = 1 / (fps || 30);
  const timelineWidth = Math.max(900, duration * zoom + 160);

  // Collect magnetic snap points (playhead + all clip start/end edges)
  const getSnapPoints = useCallback(
    (excludeClipId = null) => {
      const pts = [0, snapToFrame(currentTime, fps)];
      [...videoClips, ...audioClips, ...overlayClips].forEach((c) => {
        if (c.id === excludeClipId) return;
        pts.push(c.start_time, c.start_time + c.duration);
      });
      return pts;
    },
    [currentTime, fps, videoClips, audioClips, overlayClips]
  );

  const applySnap = useCallback(
    (rawTime, excludeClipId = null) => {
      let t = Math.max(0, rawTime);
      if (snapping) {
        const snapThresholdSec = 10 / zoom; // 10px magnetic snap radius
        const pts = getSnapPoints(excludeClipId);
        let best = null;
        let bestDist = snapThresholdSec;
        for (const p of pts) {
          const d = Math.abs(t - p);
          if (d < bestDist) {
            bestDist = d;
            best = p;
          }
        }
        if (best !== null) {
          t = best;
        }
      }
      return snapToFrame(t, fps);
    },
    [snapping, zoom, getSnapPoints, fps]
  );

  // Keyboard shortcuts (CapCut / Premiere / AE style)
  useEffect(() => {
    const onKeyDown = (e) => {
      const tag = (e.target?.tagName || '').toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || e.target?.isContentEditable) return;

      if (e.code === 'Space') {
        e.preventDefault();
        onTogglePlay && onTogglePlay();
      } else if (e.key === ',' || e.key === 'ArrowLeft') {
        e.preventDefault();
        const step = e.shiftKey ? 10 : 1;
        onSeek && onSeek(Math.max(0, snapToFrame(currentTime - step * frameDur, fps)));
      } else if (e.key === '.' || e.key === 'ArrowRight') {
        e.preventDefault();
        const step = e.shiftKey ? 10 : 1;
        onSeek && onSeek(Math.min(duration, snapToFrame(currentTime + step * frameDur, fps)));
      } else if ((e.key === 's' || e.key === 'S' || e.key === 'c' || e.key === 'C') && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        onSplitClip && onSplitClip(snapToFrame(currentTime, fps));
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && selectedClipId) {
        e.preventDefault();
        onDeleteClip && onDeleteClip(selectedClipId, rippleMode);
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) {
          onRedo && onRedo();
        } else {
          onUndo && onUndo();
        }
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd' && selectedClipId) {
        e.preventDefault();
        onDuplicateClip && onDuplicateClip(selectedClipId);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [currentTime, duration, fps, frameDur, selectedClipId, rippleMode, onTogglePlay, onSeek, onSplitClip, onDeleteClip, onDuplicateClip, onUndo, onRedo]);

  // Pointer drag for move, left-trim, right-trim, and playhead scrub
  useEffect(() => {
    if (!dragState) return;

    const handleMove = (e) => {
      if (!timelineRef.current) return;
      const dx = e.clientX - dragState.startX;
      const deltaSec = dx / zoom;

      if (dragState.mode === 'scrub') {
        const rect = timelineRef.current.getBoundingClientRect();
        const x = e.clientX - rect.left + timelineRef.current.scrollLeft;
        const nextT = Math.max(0, Math.min(duration, applySnap(x / zoom)));
        onSeek && onSeek(nextT);
        return;
      }

      if (!onUpdateClip) return;
      const minDur = Math.max(frameDur * 3, 0.1);

      if (dragState.mode === 'move') {
        const nextStart = applySnap(dragState.origStart + deltaSec, dragState.clipId);
        onUpdateClip(dragState.trackType, dragState.clipId, { start_time: Math.max(0, nextStart) }, false);
      } else if (dragState.mode === 'trim-left') {
        const maxShift = dragState.origDur - minDur;
        const rawStart = Math.max(0, Math.min(dragState.origStart + maxShift, dragState.origStart + deltaSec));
        const snappedStart = applySnap(rawStart, dragState.clipId);
        const shift = snappedStart - dragState.origStart;
        const nextDur = Math.max(minDur, snapToFrame(dragState.origDur - shift, fps));
        const nextIn = Math.max(0, snapToFrame((dragState.origIn || 0) + shift, fps));
        onUpdateClip(dragState.trackType, dragState.clipId, { start_time: snappedStart, duration: nextDur, in_point: nextIn }, false);
      } else if (dragState.mode === 'trim-right') {
        const rawEnd = dragState.origStart + Math.max(minDur, dragState.origDur + deltaSec);
        const snappedEnd = applySnap(rawEnd, dragState.clipId);
        const nextDur = Math.max(minDur, snapToFrame(snappedEnd - dragState.origStart, fps));
        onUpdateClip(dragState.trackType, dragState.clipId, { duration: nextDur }, false);
      }
    };

    const handleUp = () => {
      setDragState(null);
    };

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    return () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
    };
  }, [dragState, zoom, duration, fps, frameDur, applySnap, onSeek, onUpdateClip]);

  const startScrub = (e) => {
    if (!timelineRef.current) return;
    const rect = timelineRef.current.getBoundingClientRect();
    const clickX = e.clientX - rect.left + timelineRef.current.scrollLeft;
    const newTime = Math.max(0, Math.min(duration, applySnap(clickX / zoom)));
    onSeek && onSeek(newTime);
    setDragState({ mode: 'scrub', startX: e.clientX });
  };

  const startClipDrag = (e, trackType, clip, mode) => {
    e.stopPropagation();
    onSelectClip && onSelectClip(clip.id);
    // Commit undo snapshot before drag mutates clip
    onUpdateClip && onUpdateClip(trackType, clip.id, {}, true);
    setDragState({
      mode,
      trackType,
      clipId: clip.id,
      startX: e.clientX,
      origStart: clip.start_time,
      origDur: clip.duration,
      origIn: clip.in_point || 0,
    });
  };

  const rulerStepSec = zoom >= 120 ? 0.5 : zoom >= 60 ? 1 : 2;
  const tickCount = Math.ceil(duration / rulerStepSec) + 2;

  return (
    <div className="bg-[#0b0e17] border border-slate-800 rounded-xl p-3 flex flex-col shadow-2xl overflow-hidden select-none">
      {/* Frame-Accurate CapCut-Style Control Toolbar */}
      <div className="flex flex-wrap items-center justify-between pb-2 mb-2 border-b border-slate-800/80 gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {/* Edit Actions */}
          <div className="flex items-center space-x-1 bg-slate-900 border border-slate-800 rounded-lg p-1">
            <button
              onClick={() => onSplitClip && onSplitClip(snapToFrame(currentTime, fps))}
              title="Split Clip at Playhead (S or C)"
              className="px-2.5 py-1 rounded bg-slate-800 hover:bg-cyan-500 hover:text-black text-slate-200 font-mono text-[11px] font-bold flex items-center space-x-1 transition"
            >
              <Scissors className="w-3.5 h-3.5" />
              <span>SPLIT (S)</span>
            </button>
            <button
              onClick={() => selectedClipId && onDuplicateClip && onDuplicateClip(selectedClipId)}
              disabled={!selectedClipId}
              title="Duplicate Selected Clip (Ctrl+D)"
              className="px-2 py-1 rounded hover:bg-slate-800 text-slate-300 disabled:opacity-30 font-mono text-[11px] flex items-center space-x-1 transition"
            >
              <Copy className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={() => selectedClipId && onDeleteClip && onDeleteClip(selectedClipId, rippleMode)}
              disabled={!selectedClipId}
              title={rippleMode ? 'Ripple Delete Selected Clip (Del)' : 'Delete Selected Clip (Del)'}
              className="px-2 py-1 rounded hover:bg-red-900/60 text-slate-300 hover:text-red-300 disabled:opacity-30 font-mono text-[11px] transition"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Undo / Redo */}
          <div className="flex items-center space-x-0.5 bg-slate-900 border border-slate-800 rounded-lg p-1">
            <button
              onClick={onUndo}
              disabled={!canUndo}
              title="Undo (Ctrl+Z)"
              className="p-1 rounded hover:bg-slate-800 text-slate-300 disabled:opacity-30 transition"
            >
              <Undo2 className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={onRedo}
              disabled={!canRedo}
              title="Redo (Ctrl+Shift+Z)"
              className="p-1 rounded hover:bg-slate-800 text-slate-300 disabled:opacity-30 transition"
            >
              <Redo2 className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Patch Clip at Playhead */}
          <div className="relative">
            <button
              onClick={() => setPatchMenuOpen(!patchMenuOpen)}
              title="Insert or Overwrite-Patch a media clip at exact playhead frame"
              className="px-2.5 py-1.5 rounded-lg bg-fuchsia-950/70 hover:bg-fuchsia-900/80 border border-fuchsia-600/60 text-fuchsia-200 font-mono text-[11px] font-bold flex items-center space-x-1 transition"
            >
              <PlusSquare className="w-3.5 h-3.5 text-fuchsia-400" />
              <span>PATCH AT PLAYHEAD</span>
            </button>
            {patchMenuOpen && (
              <div className="absolute left-0 top-9 z-50 w-64 bg-[#0d111d] border border-slate-700 rounded-xl shadow-2xl p-2 space-y-1.5">
                <div className="text-[10px] font-mono text-slate-400 px-1 uppercase flex items-center justify-between">
                  <span>Patch @ {formatSMPTE(currentTime, fps)}</span>
                  <button onClick={() => setPatchMenuOpen(false)} className="text-slate-500 hover:text-white">✕</button>
                </div>
                {assets.length === 0 ? (
                  <div className="text-[11px] text-slate-500 p-2 font-mono">Upload a clip in Media Bin first.</div>
                ) : (
                  <div className="max-h-44 overflow-y-auto space-y-1">
                    {assets.map((a) => (
                      <div key={a.id} className="p-1.5 rounded-lg bg-slate-900/90 border border-slate-800 flex items-center justify-between gap-1">
                        <span className="text-[10px] font-mono text-slate-200 truncate">{a.file_name}</span>
                        <div className="flex items-center space-x-1 flex-shrink-0">
                          <button
                            onClick={() => {
                              onPatchAssetAtPlayhead && onPatchAssetAtPlayhead(a, 'ripple');
                              setPatchMenuOpen(false);
                            }}
                            className="px-1.5 py-0.5 rounded bg-cyan-600 hover:bg-cyan-500 text-black font-mono text-[9px] font-bold"
                            title="Insert at playhead and shift downstream clips"
                          >
                            INSERT
                          </button>
                          <button
                            onClick={() => {
                              onPatchAssetAtPlayhead && onPatchAssetAtPlayhead(a, 'overwrite');
                              setPatchMenuOpen(false);
                            }}
                            className="px-1.5 py-0.5 rounded bg-amber-500 hover:bg-amber-400 text-black font-mono text-[9px] font-bold"
                            title="Overwrite / patch directly over playhead"
                          >
                            PATCH
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Snap & Ripple Toggles */}
          <button
            onClick={() => setSnapping(!snapping)}
            title="Magnetic Snapping to Frames, Playhead & Clip Edges"
            className={`px-2 py-1.5 rounded-lg border text-[11px] font-mono flex items-center space-x-1 transition ${
              snapping
                ? 'bg-cyan-950/60 border-cyan-500/60 text-cyan-300'
                : 'bg-slate-900 border-slate-800 text-slate-400'
            }`}
          >
            <Magnet className="w-3.5 h-3.5" />
            <span>SNAP</span>
          </button>

          <button
            onClick={() => setRippleMode(!rippleMode)}
            title="Auto-close gaps when deleting clips (CapCut Ripple Mode)"
            className={`px-2 py-1.5 rounded-lg border text-[11px] font-mono transition ${
              rippleMode
                ? 'bg-emerald-950/60 border-emerald-500/60 text-emerald-300'
                : 'bg-slate-900 border-slate-800 text-slate-400'
            }`}
          >
            RIPPLE
          </button>
        </div>

        {/* Frame Stepper, SMPTE Timecode, FPS, Zoom & SONIQ Bridge */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center space-x-1 bg-slate-950 border border-slate-800 px-2 py-1 rounded-lg font-mono text-[11px]">
            <button
              onClick={() => onSeek && onSeek(Math.max(0, snapToFrame(currentTime - frameDur, fps)))}
              title="-1 Frame (,)"
              className="text-slate-400 hover:text-cyan-400"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
            <span className="text-cyan-400 font-bold tracking-wider px-1">
              {formatSMPTE(currentTime, fps)}
            </span>
            <button
              onClick={() => onSeek && onSeek(Math.min(duration, snapToFrame(currentTime + frameDur, fps)))}
              title="+1 Frame (.)"
              className="text-slate-400 hover:text-cyan-400"
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
            <select
              value={fps}
              onChange={(e) => onChangeFps && onChangeFps(Number(e.target.value))}
              className="bg-slate-900 text-[10px] text-slate-300 border border-slate-700 rounded px-1 py-0.5 ml-1"
              title="Timeline Frame Rate"
            >
              <option value={24}>24fps</option>
              <option value={30}>30fps</option>
              <option value={60}>60fps</option>
            </select>
          </div>

          <div className="flex items-center space-x-1.5 bg-slate-900 px-2 py-1 rounded-lg border border-slate-800">
            <ZoomOut className="w-3 h-3 text-slate-400" />
            <input
              type="range"
              min="15"
              max="240"
              value={zoom}
              onChange={(e) => setZoom(Number(e.target.value))}
              className="w-20 h-1 bg-slate-700 rounded-lg appearance-none cursor-pointer accent-cyan-400"
            />
            <ZoomIn className="w-3 h-3 text-slate-400" />
          </div>

          <button
            onClick={onSendToSoniq}
            title="Transfer multitrack timeline audio to SONIQ DAW for studio mastering & 3D cinema processing"
            className="px-3 py-1 rounded-lg bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 text-white font-mono text-[11px] font-bold flex items-center space-x-1.5 shadow-md shadow-violet-600/20 transition"
          >
            <Music className="w-3.5 h-3.5" />
            <span>SONIQ DAW</span>
            <ExternalLink className="w-3 h-3 opacity-75" />
          </button>
        </div>
      </div>

      {/* Main Multitrack Canvas Layout */}
      <div className="flex w-full overflow-hidden border border-slate-800/80 rounded-lg bg-[#07090e]">
        {/* Track Headers (Left sidebar) */}
        <div className="w-40 flex-shrink-0 border-r border-slate-800 bg-[#090c14] z-10 flex flex-col select-none">
          <div className="h-7 border-b border-slate-800 flex items-center justify-between px-2 text-[10px] font-mono text-slate-500 uppercase tracking-wider font-bold">
            <span>TRACKS</span>
            <span className="text-cyan-400">{fps}fps</span>
          </div>

          <div className="h-14 border-b border-slate-800/80 px-2 flex items-center justify-between text-xs">
            <div className="flex items-center space-x-1.5">
              <span className="w-1.5 h-6 rounded-full bg-violet-400" />
              <div>
                <div className="font-mono font-bold text-slate-200 text-[11px]">V2: OVERLAYS</div>
                <div className="text-[9px] text-slate-500">Titles & Stings</div>
              </div>
            </div>
            <Eye className="w-3.5 h-3.5 text-slate-500" />
          </div>

          <div className="h-20 border-b border-slate-800/80 px-2 flex items-center justify-between text-xs">
            <div className="flex items-center space-x-1.5">
              <span className="w-1.5 h-10 rounded-full bg-cyan-400" />
              <div>
                <div className="font-mono font-bold text-slate-200 text-[11px]">V1: VIDEO MAIN</div>
                <div className="text-[9px] text-cyan-400/80">Drag Trim • Move</div>
              </div>
            </div>
            <Eye className="w-3.5 h-3.5 text-cyan-400" />
          </div>

          <div className="h-14 border-b border-slate-800/80 px-2 flex items-center justify-between text-xs">
            <div className="flex items-center space-x-1.5">
              <span className="w-1.5 h-6 rounded-full bg-emerald-400" />
              <div>
                <div className="font-mono font-bold text-slate-200 text-[11px]">A1: DIALOGUE</div>
                <div className="text-[9px] text-emerald-400/80">Source Audio</div>
              </div>
            </div>
            <Volume2 className="w-3.5 h-3.5 text-emerald-400" />
          </div>

          <div className="h-12 px-2 flex items-center justify-between text-xs">
            <div className="flex items-center space-x-1.5">
              <span className="w-1.5 h-5 rounded-full bg-amber-400" />
              <div>
                <div className="font-mono font-bold text-slate-200 text-[11px]">A2: MUSIC & FX</div>
                <div className="text-[9px] text-amber-400/80">BGM / Brand</div>
              </div>
            </div>
            <Volume2 className="w-3.5 h-3.5 text-amber-400" />
          </div>
        </div>

        {/* Timeline Tracks Lane & Scrub Area */}
        <div
          ref={timelineRef}
          onPointerDown={startScrub}
          className="flex-1 overflow-x-auto relative cursor-crosshair min-h-[270px] bg-[#07090e]"
        >
          <div style={{ width: `${timelineWidth}px` }} className="relative h-full flex flex-col">
            {/* 1. Frame-Accurate SMPTE Ruler */}
            <div className="h-7 border-b border-slate-800 bg-[#0c101a] relative flex items-center">
              {Array.from({ length: tickCount }).map((_, i) => {
                const tSec = i * rulerStepSec;
                return (
                  <div
                    key={i}
                    style={{ left: `${tSec * zoom}px` }}
                    className="absolute top-0 bottom-0 border-l border-slate-800/70 pl-1 text-[9px] font-mono text-slate-500 pointer-events-none"
                  >
                    {formatSMPTE(tSec, fps)}
                  </div>
                );
              })}
            </div>

            {/* 2. Red Playhead Indicator */}
            <div
              style={{ left: `${currentTime * zoom}px` }}
              className="absolute top-0 bottom-0 z-30 pointer-events-none flex flex-col items-center"
            >
              <div className="w-3 h-3 bg-red-500 rotate-45 -mt-1 shadow-md shadow-red-500/60" />
              <div className="w-0.5 flex-1 bg-red-500 shadow-sm shadow-red-500" />
            </div>

            {/* Track 1: V2 Overlays (Draggable & Trimmable) */}
            <div className="h-14 border-b border-slate-800/60 relative bg-slate-950/40">
              {overlayClips.map((c) => {
                const isSel = selectedClipId === c.id;
                return (
                  <div
                    key={c.id}
                    onPointerDown={(e) => startClipDrag(e, 'overlay', c, 'move')}
                    style={{
                      left: `${c.start_time * zoom}px`,
                      width: `${Math.max(36, c.duration * zoom)}px`
                    }}
                    className={`group absolute top-1.5 bottom-1.5 rounded-md px-2.5 flex items-center justify-between border cursor-grab active:cursor-grabbing ${
                      isSel
                        ? 'bg-violet-900/90 border-violet-300 ring-1 ring-violet-400'
                        : 'bg-violet-950/60 border-violet-700/60 hover:border-violet-400'
                    }`}
                  >
                    <div
                      onPointerDown={(e) => startClipDrag(e, 'overlay', c, 'trim-left')}
                      className="absolute left-0 top-0 bottom-0 w-2 cursor-ew-resize hover:bg-violet-400/70 rounded-l"
                      title="Drag to trim start"
                    />
                    <span className="font-mono text-[10px] text-violet-100 truncate font-bold">
                      {c.title || 'Title Overlay'}
                    </span>
                    <div
                      onPointerDown={(e) => startClipDrag(e, 'overlay', c, 'trim-right')}
                      className="absolute right-0 top-0 bottom-0 w-2 cursor-ew-resize hover:bg-violet-400/70 rounded-r"
                      title="Drag to trim end"
                    />
                  </div>
                );
              })}
            </div>

            {/* Track 2: V1 Video Clips (Frame-Accurate Trim, Move, AE Motion Badge & Inline Transitions) */}
            <div className="h-20 border-b border-slate-800/60 relative bg-slate-950/50">
              {videoClips.map((c) => {
                const isSel = selectedClipId === c.id;
                return (
                  <div
                    key={c.id}
                    onPointerDown={(e) => startClipDrag(e, 'video', c, 'move')}
                    style={{
                      left: `${c.start_time * zoom}px`,
                      width: `${Math.max(44, c.duration * zoom)}px`
                    }}
                    className={`group absolute top-1.5 bottom-1.5 rounded-md overflow-hidden border cursor-grab active:cursor-grabbing flex flex-col justify-between px-2.5 py-1 ${
                      isSel
                        ? 'bg-cyan-950/90 border-cyan-300 ring-2 ring-cyan-400/60 shadow-lg shadow-cyan-500/20 z-20'
                        : 'bg-slate-900/90 border-cyan-700/60 hover:border-cyan-400 z-10'
                    }`}
                  >
                    {/* Left Trim Handle */}
                    <div
                      onPointerDown={(e) => startClipDrag(e, 'video', c, 'trim-left')}
                      className="absolute left-0 top-0 bottom-0 w-2.5 bg-cyan-400/20 group-hover:bg-cyan-400/70 cursor-ew-resize transition z-20 flex items-center justify-center"
                      title="Trim In-Point (Frame Accurate)"
                    >
                      <span className="w-0.5 h-5 bg-white/70 rounded-full" />
                    </div>

                    <div className="flex items-center justify-between text-[10px] font-mono font-bold text-cyan-100 pl-1 pr-1">
                      <span className="truncate">{c.name || 'Video Clip'}</span>
                      <span className="text-[9px] text-cyan-300/90 ml-1 flex-shrink-0">
                        {formatSMPTE(c.duration, fps)}
                      </span>
                    </div>

                    <div className="flex items-center justify-between text-[9px] font-mono pl-1 pr-1">
                      <span className="text-slate-400 truncate">
                        IN {formatSMPTE(c.in_point || 0, fps)}
                      </span>
                      {c.motion_preset && c.motion_preset !== 'none' && (
                        <span className="px-1 py-0.2 rounded bg-fuchsia-950/90 border border-fuchsia-500/60 text-fuchsia-300 flex items-center space-x-0.5">
                          <Sparkles className="w-2.5 h-2.5" />
                          <span>{c.motion_preset.replace(/_/g, ' ')}</span>
                        </span>
                      )}
                    </div>

                    {/* Right Trim Handle */}
                    <div
                      onPointerDown={(e) => startClipDrag(e, 'video', c, 'trim-right')}
                      className="absolute right-0 top-0 bottom-0 w-2.5 bg-cyan-400/20 group-hover:bg-cyan-400/70 cursor-ew-resize transition z-20 flex items-center justify-center"
                      title="Trim Out-Point (Frame Accurate)"
                    >
                      <span className="w-0.5 h-5 bg-white/70 rounded-full" />
                    </div>
                  </div>
                );
              })}

              {/* Interactive Inter-Clip AE-Lite Transition Badges */}
              {videoClips.slice(0, -1).map((c, idx) => (
                <div
                  key={`trans_${c.id}_${idx}`}
                  style={{ left: `${(c.start_time + c.duration) * zoom - 12}px`, zIndex: 28 }}
                  className="absolute top-6"
                  onPointerDown={(e) => e.stopPropagation()}
                >
                  <button
                    onClick={() => setTransitionPopoverIdx(transitionPopoverIdx === idx ? null : idx)}
                    title={`Click to change AE-Lite Transition: ${selectedTransition} (${transitionDuration}s)`}
                    className="w-6 h-6 rounded-full bg-gradient-to-r from-amber-500 to-fuchsia-500 hover:scale-110 border border-amber-200 text-black flex items-center justify-center font-mono text-[10px] font-extrabold shadow-md shadow-amber-500/40 cursor-pointer transition"
                  >
                    ⧖
                  </button>
                  {transitionPopoverIdx === idx && (
                    <div className="absolute left-0 top-7 w-52 bg-[#0d111d] border border-amber-500/60 rounded-xl shadow-2xl p-2 z-50 max-h-56 overflow-y-auto space-y-1">
                      <div className="text-[9px] font-mono text-amber-300 uppercase font-bold flex items-center justify-between pb-1 border-b border-slate-800">
                        <span>AE-Lite Transition</span>
                        <button onClick={() => setTransitionPopoverIdx(null)} className="text-slate-400 hover:text-white">✕</button>
                      </div>
                      {AE_TRANSITIONS.map((t) => (
                        <button
                          key={t.id}
                          onClick={() => {
                            onSelectTransition && onSelectTransition(t.id);
                            setTransitionPopoverIdx(null);
                          }}
                          className={`w-full text-left px-2 py-1 rounded text-[10px] font-mono flex items-center justify-between ${
                            selectedTransition === t.id
                              ? 'bg-amber-500/20 text-amber-300 font-bold'
                              : 'text-slate-300 hover:bg-slate-800'
                          }`}
                        >
                          <span>{t.icon} {t.name}</span>
                          <span className="text-[8px] text-slate-500">{t.cat}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>

            {/* Track 3: A1 Dialogue */}
            <div className="h-14 border-b border-slate-800/60 relative bg-slate-950/40">
              {audioClips.map((c) => {
                const isSel = selectedClipId === c.id;
                return (
                  <div
                    key={c.id}
                    onPointerDown={(e) => startClipDrag(e, 'audio', c, 'move')}
                    style={{
                      left: `${c.start_time * zoom}px`,
                      width: `${Math.max(40, c.duration * zoom)}px`
                    }}
                    className={`group absolute top-1.5 bottom-1.5 rounded-md px-2.5 flex items-center justify-between border cursor-grab active:cursor-grabbing ${
                      isSel
                        ? 'bg-emerald-950/90 border-emerald-300 ring-1 ring-emerald-400'
                        : 'bg-emerald-950/50 border-emerald-700/60 hover:border-emerald-400'
                    }`}
                  >
                    <div
                      onPointerDown={(e) => startClipDrag(e, 'audio', c, 'trim-left')}
                      className="absolute left-0 top-0 bottom-0 w-2 cursor-ew-resize hover:bg-emerald-400/70 rounded-l"
                    />
                    <span className="font-mono text-[10px] text-emerald-200 truncate font-bold">
                      {c.name || 'Dialogue Stem'}
                    </span>
                    <span className="text-[9px] font-mono text-emerald-400">{formatSMPTE(c.duration, fps)}</span>
                    <div
                      onPointerDown={(e) => startClipDrag(e, 'audio', c, 'trim-right')}
                      className="absolute right-0 top-0 bottom-0 w-2 cursor-ew-resize hover:bg-emerald-400/70 rounded-r"
                    />
                  </div>
                );
              })}
            </div>

            {/* Track 4: A2 Music & FX */}
            <div className="h-12 relative bg-slate-950/40">
              <div
                style={{ left: '0px', width: `${Math.min(timelineWidth, 18 * zoom)}px` }}
                className="absolute top-1.5 bottom-1.5 rounded-md px-2 flex items-center justify-between border bg-amber-950/40 border-amber-700/50"
              >
                <span className="font-mono text-[10px] text-amber-200 truncate font-bold">
                  BGM: RYDETECH Sonic Ident & Bass Bed
                </span>
                <span className="text-[9px] font-mono text-amber-400">124 BPM</span>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Shortcut Hint Footer */}
      <div className="mt-1.5 flex flex-wrap items-center justify-between text-[10px] font-mono text-slate-500">
        <span>Shortcuts: Space (Play/Pause) • , / . (±1f) • Shift+←/→ (±10f) • S (Split) • Del (Ripple Delete) • Ctrl+Z/Y (Undo/Redo) • Ctrl+D (Duplicate)</span>
        <span className="text-cyan-400/80">Drag clip edges to trim • Drag body to move • Click ⧖ for AE-Lite Transitions</span>
      </div>
    </div>
  );
}
