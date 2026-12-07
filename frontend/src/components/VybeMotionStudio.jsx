import React, { useState } from 'react';
import { 
  Sparkles, 
  Palette, 
  Type, 
  Layers, 
  Plus, 
  Sliders, 
  Check, 
  Film,
  Zap,
  Cpu,
  Eye,
  Move
} from 'lucide-react';
import { AE_MOTION_PRESETS, AE_TRANSITIONS } from '../utils/aeMotionEngine';

export default function VybeMotionStudio({
  activeColorGrade = 'kodak_2383',
  onSelectColorGrade,
  activeFrei0rEffects = [],
  onToggleFrei0rEffect,
  selectedTransition = 'dissolve',
  onSelectTransition,
  transitionDuration = 0.75,
  onChangeTransitionDuration,
  pipMode = 'single',
  onSelectPipMode,
  onAddTitleOverlay,
  selectedClip = null,
  onUpdateClipMotion
}) {
  const [customTitle, setCustomTitle] = useState('RYDETECH VYBE AI');
  const [activeTab, setActiveTab] = useState('ae_motion'); // 'ae_motion', 'transitions', 'luts', 'vfx', 'titles'

  const luts = [
    { id: 'kodak_2383', name: 'Kodak 2383 Film Print', desc: 'Hollywood standard print stock emulation with deep teal shadows & amber highlight roll-off.', tag: 'Hollywood 3D LUT' },
    { id: 'fuji_3513', name: 'Fuji 3513 Cinema Stock', desc: 'Cool emerald greens, soft highlights, and gentle skin tone contrast.', tag: '35mm Film' },
    { id: 'teal_orange', name: 'Blockbuster Teal & Orange', desc: 'Hollywood action blockbuster contrast with cyan shadows and saturated skin.', tag: 'Blockbuster' },
    { id: 'cyberpunk_neon', name: 'Cyberpunk Neon Matrix', desc: 'High saturation electric blues, magentas, and crushed deep blacks.', tag: 'Sci-Fi' },
    { id: 'noir_silver', name: 'Noir Silver Halide B&W', desc: 'High-contrast monochrome film grain response curve.', tag: 'Monochrome' },
    { id: 'vintage_warm', name: 'Vintage Warm 35mm', desc: 'Warm nostalgic sepia highlights and analog emulsion toe compression.', tag: 'Vintage' },
    { id: 'clean', name: 'Clean Rec.709 Natural', desc: 'Accurate studio broadcast color without artistic tint.', tag: 'Natural' }
  ];

  const frei0rPlugins = [
    { id: 'glow:0.4', name: 'Diffusion Bloom (Glow)', desc: 'Cinematic optical bloom diffusion around bright specular highlights.', icon: '✨' },
    { id: 'rgbsplit0r:0.04', name: 'RGB Chromatic Aberration', desc: 'High-impact color fringing lens split for action & beat transitions.', icon: '⚡' },
    { id: 'glitch0r', name: 'Digital Glitch & Noise', desc: 'Cyberpunk signal corruption and digital scanline artifacts.', icon: '👾' },
    { id: 'sobel', name: 'Cyberpunk Neon Edge Tracer', desc: 'Mathematical contour detection transforming footage into glowing wireframe edges.', icon: '🔮' },
    { id: 'pixeliz0r:0.02', name: 'Retro 8-Bit Pixelation', desc: 'Retro gaming resolution mosaic reduction.', icon: '🕹️' },
    { id: 'vignette', name: 'Anamorphic Vignette Falloff', desc: 'Gentle optical edge darkening focusing viewer attention on the subject.', icon: '🎬' }
  ];

  const transitions = AE_TRANSITIONS;

  const compositingModes = [
    { id: 'single', name: 'Single Master', desc: 'Sequential timeline without PIP' },
    { id: 'pip_top_right', name: 'PIP Top-Right', desc: 'Corner Picture-in-Picture' },
    { id: 'pip_bottom_right', name: 'PIP Bottom-Right', desc: 'Lower corner Picture-in-Picture' },
    { id: 'split_horizontal', name: '50/50 Dual Split', desc: 'Side-by-side split screen' }
  ];

  const titlePresets = [
    { title: 'RYDETECH GLOBAL ENTERPRISE', subtitle: 'Sovereign AI & Automation Architecture' },
    { title: 'VYBE AI SHOWCASE', subtitle: 'Autonomous Media Studio v1.0' },
    { title: 'BREAKING ANNOUNCEMENT', subtitle: 'Autonomous Media Generation' },
    { title: 'SONIQ AUDIO MASTERED', subtitle: '64-bit IEEE 754 Double Precision' }
  ];

  return (
    <div className="flex flex-col h-full space-y-3">
      {/* Sub-navigation */}
      <div className="flex items-center space-x-1 bg-slate-900 p-1 rounded-xl border border-slate-800 text-[11px] font-mono">
        <button
          onClick={() => setActiveTab('ae_motion')}
          className={`flex-1 py-1.5 rounded-lg flex items-center justify-center space-x-1 transition ${
            activeTab === 'ae_motion' ? 'bg-gradient-to-r from-fuchsia-500 to-violet-600 text-white font-bold shadow' : 'text-slate-400 hover:text-white'
          }`}
        >
          <Move className="w-3.5 h-3.5" />
          <span>AE Motion</span>
        </button>
        <button
          onClick={() => setActiveTab('transitions')}
          className={`flex-1 py-1.5 rounded-lg flex items-center justify-center space-x-1 transition ${
            activeTab === 'transitions' ? 'bg-amber-500 text-black font-bold shadow' : 'text-slate-400 hover:text-white'
          }`}
        >
          <Layers className="w-3.5 h-3.5" />
          <span>AE Transitions</span>
        </button>
        <button
          onClick={() => setActiveTab('luts')}
          className={`flex-1 py-1.5 rounded-lg flex items-center justify-center space-x-1 transition ${
            activeTab === 'luts' ? 'bg-cyan-500 text-black font-bold shadow' : 'text-slate-400 hover:text-white'
          }`}
        >
          <Palette className="w-3.5 h-3.5" />
          <span>3D LUTs</span>
        </button>
        <button
          onClick={() => setActiveTab('vfx')}
          className={`flex-1 py-1.5 rounded-lg flex items-center justify-center space-x-1 transition ${
            activeTab === 'vfx' ? 'bg-violet-600 text-white font-bold shadow' : 'text-slate-400 hover:text-white'
          }`}
        >
          <Zap className="w-3.5 h-3.5" />
          <span>VFX</span>
          {activeFrei0rEffects.length > 0 && (
            <span className="ml-0.5 px-1 rounded-full bg-cyan-400 text-black text-[9px]">
              {activeFrei0rEffects.length}
            </span>
          )}
        </button>
        <button
          onClick={() => setActiveTab('titles')}
          className={`flex-1 py-1.5 rounded-lg flex items-center justify-center space-x-1 transition ${
            activeTab === 'titles' ? 'bg-indigo-600 text-white font-bold shadow' : 'text-slate-400 hover:text-white'
          }`}
        >
          <Type className="w-3.5 h-3.5" />
          <span>Titles</span>
        </button>
      </div>

      {/* Tab 0: Adobe After Effects Lite Motion & Keyframe Curves */}
      {activeTab === 'ae_motion' && (
        <div className="bg-slate-900/90 border border-slate-800 rounded-xl p-3 space-y-2.5 overflow-y-auto max-h-[360px]">
          <div className="flex items-center justify-between pb-1 border-b border-slate-800">
            <div>
              <span className="text-xs font-mono font-bold text-fuchsia-300 uppercase">
                After Effects Lite — Motion & Keyframes
              </span>
              <div className="text-[10px] font-mono text-slate-400">
                Target: {selectedClip ? selectedClip.name : 'Select a clip on timeline (or applies to active clip)'}
              </div>
            </div>
            <span className="px-2 py-0.5 rounded bg-fuchsia-950 border border-fuchsia-700/70 text-[9px] font-mono text-fuchsia-300 font-bold">
              LIVE GPU PREVIEW
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {AE_MOTION_PRESETS.map((preset) => {
              const isSelected = (selectedClip?.motion_preset || 'none') === preset.id;
              return (
                <button
                  key={preset.id}
                  onClick={() =>
                    onUpdateClipMotion &&
                    onUpdateClipMotion({
                      motion_preset: preset.id,
                      keyframes: { ...preset.keyframes },
                    })
                  }
                  className={`p-2.5 rounded-xl border text-left transition flex flex-col justify-between ${
                    isSelected
                      ? 'bg-fuchsia-950/70 border-fuchsia-400 ring-1 ring-fuchsia-400/70 shadow-md shadow-fuchsia-500/20'
                      : 'bg-slate-950/60 border-slate-800 hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-xs font-bold text-slate-100">{preset.name}</span>
                    <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-slate-800 text-fuchsia-300">
                      {preset.tag}
                    </span>
                  </div>
                  <p className="text-[10px] text-slate-400 mt-1">{preset.desc}</p>
                </button>
              );
            })}
          </div>

          {/* Easing Curve & Scale Keyframe Fine-Tuning */}
          <div className="p-2.5 rounded-lg bg-black/40 border border-slate-800 space-y-2 text-[11px] font-mono">
            <div className="flex items-center justify-between">
              <span className="text-slate-400">Easing Curve:</span>
              <select
                value={selectedClip?.keyframes?.easing || 'easy_ease'}
                onChange={(e) =>
                  onUpdateClipMotion &&
                  onUpdateClipMotion({
                    keyframes: { ...(selectedClip?.keyframes || {}), easing: e.target.value },
                  })
                }
                className="bg-slate-900 border border-slate-700 rounded px-2 py-0.5 text-cyan-300 text-[11px]"
              >
                <option value="easy_ease">Easy Ease (Cubic)</option>
                <option value="ease_out_expo">AE Ease Out Expo (Snap)</option>
                <option value="ease_in_expo">AE Ease In Expo</option>
                <option value="overshoot_back">Elastic Overshoot</option>
                <option value="linear">Linear</option>
              </select>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <label className="flex flex-col space-y-1 text-slate-400">
                <span>Start Scale: {(selectedClip?.keyframes?.scaleStart ?? 1).toFixed(2)}x</span>
                <input
                  type="range"
                  min="0.7"
                  max="1.6"
                  step="0.02"
                  value={selectedClip?.keyframes?.scaleStart ?? 1}
                  onChange={(e) =>
                    onUpdateClipMotion &&
                    onUpdateClipMotion({
                      keyframes: { ...(selectedClip?.keyframes || {}), scaleStart: parseFloat(e.target.value) },
                    })
                  }
                  className="accent-fuchsia-400"
                />
              </label>
              <label className="flex flex-col space-y-1 text-slate-400">
                <span>End Scale: {(selectedClip?.keyframes?.scaleEnd ?? 1).toFixed(2)}x</span>
                <input
                  type="range"
                  min="0.7"
                  max="1.6"
                  step="0.02"
                  value={selectedClip?.keyframes?.scaleEnd ?? 1}
                  onChange={(e) =>
                    onUpdateClipMotion &&
                    onUpdateClipMotion({
                      keyframes: { ...(selectedClip?.keyframes || {}), scaleEnd: parseFloat(e.target.value) },
                    })
                  }
                  className="accent-fuchsia-400"
                />
              </label>
            </div>
          </div>
        </div>
      )}

      {/* Tab 1: 3D LUT Hollywood Cinema Stocks */}
      {activeTab === 'luts' && (
        <div className="bg-slate-900/90 border border-slate-800 rounded-xl p-3 space-y-2.5 overflow-y-auto max-h-[360px]">
          <div className="flex items-center justify-between pb-1 border-b border-slate-800">
            <span className="text-xs font-mono font-bold text-slate-200 uppercase">
              Hollywood Film Stocks & 3D .CUBE LUTs
            </span>
            <span className="px-2 py-0.5 rounded bg-cyan-950 border border-cyan-800 text-[10px] font-mono text-cyan-300">
              FFmpeg lut3d
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {luts.map((lut) => (
              <button
                key={lut.id}
                onClick={() => onSelectColorGrade && onSelectColorGrade(lut.id)}
                className={`p-2.5 rounded-xl border text-left transition flex flex-col justify-between ${
                  activeColorGrade === lut.id
                    ? 'bg-cyan-950/80 border-cyan-400 ring-2 ring-cyan-400/50 shadow-lg shadow-cyan-500/20'
                    : 'bg-slate-950/60 border-slate-800 hover:border-slate-700'
                }`}
              >
                <div>
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-xs font-bold text-slate-200">{lut.name}</span>
                    {activeColorGrade === lut.id ? (
                      <Check className="w-4 h-4 text-cyan-400" />
                    ) : (
                      <span className="text-[9px] font-mono px-1 py-0.2 rounded bg-slate-800 text-slate-400">
                        {lut.tag}
                      </span>
                    )}
                  </div>
                  <p className="text-[10px] text-slate-400 mt-1 leading-relaxed">{lut.desc}</p>
                </div>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Tab 2: Frei0r Open-Source VFX Suite */}
      {activeTab === 'vfx' && (
        <div className="bg-slate-900/90 border border-slate-800 rounded-xl p-3 space-y-2.5 overflow-y-auto max-h-[360px]">
          <div className="flex items-center justify-between pb-1 border-b border-slate-800">
            <div className="flex items-center space-x-2">
              <span className="text-xs font-mono font-bold text-slate-200 uppercase">
                Frei0r Open-Source VFX Plugins
              </span>
              <span className="px-1.5 py-0.2 rounded bg-violet-950 border border-violet-700 text-[9px] font-mono text-violet-300 font-bold">
                136 Installed
              </span>
            </div>
            <span className="text-[10px] font-mono text-slate-400">Multi-FX Stackable</span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {frei0rPlugins.map((fx) => {
              const isActive = activeFrei0rEffects.includes(fx.id);
              return (
                <button
                  key={fx.id}
                  onClick={() => onToggleFrei0rEffect && onToggleFrei0rEffect(fx.id)}
                  className={`p-2.5 rounded-xl border text-left transition flex flex-col justify-between ${
                    isActive
                      ? 'bg-violet-950/90 border-violet-400 ring-2 ring-violet-500/50 shadow-lg shadow-violet-500/20'
                      : 'bg-slate-950/60 border-slate-800 hover:border-slate-700'
                  }`}
                >
                  <div>
                    <div className="flex items-center justify-between">
                      <div className="flex items-center space-x-1.5">
                        <span className="text-sm">{fx.icon}</span>
                        <span className="font-mono text-xs font-bold text-slate-200">{fx.name}</span>
                      </div>
                      <span className={`px-1.5 py-0.2 rounded text-[9px] font-mono font-bold ${
                        isActive ? 'bg-violet-500 text-white' : 'bg-slate-800 text-slate-500'
                      }`}>
                        {isActive ? 'ACTIVE' : 'OFF'}
                      </span>
                    </div>
                    <p className="text-[10px] text-slate-400 mt-1 leading-relaxed">{fx.desc}</p>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Tab 3: Transitions & MLT Multi-Track Compositor */}
      {activeTab === 'transitions' && (
        <div className="bg-slate-900/90 border border-slate-800 rounded-xl p-3 space-y-3 overflow-y-auto max-h-[360px]">
          <div className="flex items-center justify-between pb-1 border-b border-slate-800">
            <div className="flex items-center space-x-1.5">
              <Layers className="w-4 h-4 text-amber-400" />
              <span className="text-xs font-bold text-slate-200 uppercase font-mono">
                MLT Transition Engine (14+ Styles)
              </span>
            </div>
            <span className="text-[10px] font-mono text-amber-400 bg-amber-950/80 px-2 py-0.5 rounded border border-amber-800/80 font-bold">
              melt 7.22.0
            </span>
          </div>

          {/* Transition Duration Slider */}
          <div className="bg-black/40 border border-slate-800 p-2 rounded-lg flex items-center justify-between text-xs font-mono">
            <span className="text-slate-400">Duration:</span>
            <div className="flex items-center space-x-2">
              <input
                type="range"
                min="0.2"
                max="2.0"
                step="0.1"
                value={transitionDuration}
                onChange={(e) => onChangeTransitionDuration && onChangeTransitionDuration(parseFloat(e.target.value))}
                className="w-24 accent-amber-500 cursor-pointer"
              />
              <span className="text-amber-400 font-bold w-10 text-right">{transitionDuration.toFixed(2)}s</span>
            </div>
          </div>

          {/* Transitions Grid */}
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
            {transitions.map((t) => {
              const isSelected = selectedTransition === t.id;
              return (
                <button
                  key={t.id}
                  onClick={() => onSelectTransition && onSelectTransition(t.id)}
                  className={`p-2 rounded-lg border text-left text-xs transition flex flex-col justify-between ${
                    isSelected
                      ? 'bg-amber-950/60 border-amber-500 shadow-md shadow-amber-500/10'
                      : 'bg-slate-950/60 border-slate-800/80 hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-center justify-between mb-1">
                    <span className="text-sm">{t.icon}</span>
                    <span className="px-1 py-0.2 rounded bg-slate-800 text-[8px] font-mono text-slate-400 uppercase">
                      {t.cat}
                    </span>
                  </div>
                  <div className={`font-mono text-[11px] font-bold ${isSelected ? 'text-amber-300' : 'text-slate-300'}`}>
                    {t.name}
                  </div>
                  <div className="text-[9px] text-slate-500 truncate mt-0.5">{t.desc}</div>
                </button>
              );
            })}
          </div>

          {/* Multi-Track Compositing / PIP Mode */}
          <div className="pt-2 border-t border-slate-800 space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-mono text-slate-400 font-bold uppercase">
                Multi-Layer Alpha Compositor (PIP):
              </span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-1">
              {compositingModes.map((cm) => {
                const isMode = pipMode === cm.id;
                return (
                  <button
                    key={cm.id}
                    onClick={() => onSelectPipMode && onSelectPipMode(cm.id)}
                    className={`p-1.5 rounded-lg border text-center font-mono text-[10px] transition ${
                      isMode
                        ? 'bg-cyan-950/80 border-cyan-500 text-cyan-300 font-bold'
                        : 'bg-slate-950/60 border-slate-800 text-slate-400 hover:text-white'
                    }`}
                  >
                    <div>{cm.name}</div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Tab 4: Kinetic Titles & Overlays */}
      {activeTab === 'titles' && (
        <div className="bg-slate-900/90 border border-slate-800 rounded-xl p-3 space-y-2.5 overflow-y-auto max-h-[360px]">
          <div className="flex items-center space-x-2 pb-1 border-b border-slate-800">
            <Type className="w-4 h-4 text-violet-400" />
            <span className="text-xs font-bold text-slate-200 uppercase font-mono">
              Kinetic Typography & Lower Thirds
            </span>
          </div>

          <div className="flex items-center space-x-2">
            <input
              type="text"
              value={customTitle}
              onChange={(e) => setCustomTitle(e.target.value)}
              placeholder="Enter overlay title..."
              className="flex-1 bg-[#080b11] border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-slate-200 font-mono focus:outline-none focus:border-violet-500"
            />
            <button
              onClick={() => onAddTitleOverlay && onAddTitleOverlay(customTitle)}
              className="px-3 py-1.5 rounded-lg bg-violet-600 hover:bg-violet-500 text-white font-mono text-xs font-bold flex items-center space-x-1 shadow transition"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>ADD TO V2</span>
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 pt-1">
            {titlePresets.map((tp, idx) => (
              <button
                key={idx}
                onClick={() => onAddTitleOverlay && onAddTitleOverlay(tp.title)}
                className="p-2 rounded-xl bg-slate-950/60 border border-slate-800/80 hover:border-violet-500/60 text-left text-xs transition group"
              >
                <div className="font-mono text-[11px] font-bold text-slate-300 group-hover:text-violet-300 truncate">
                  {tp.title}
                </div>
                <div className="text-[9px] text-slate-500 truncate">{tp.subtitle}</div>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
