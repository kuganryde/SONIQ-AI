// Frame-Accurate Timecode & Adobe After Effects Lite Motion / Transition Engine

export const snapToFrame = (sec, fps = 30) => {
  const safeFps = fps || 30;
  const frames = Math.round(Math.max(0, sec || 0) * safeFps);
  return frames / safeFps;
};

export const secondsToFrames = (sec, fps = 30) => Math.round(Math.max(0, sec || 0) * (fps || 30));

export const framesToSeconds = (frames, fps = 30) => Math.max(0, frames) / (fps || 30);

export const formatSMPTE = (sec, fps = 30) => {
  const safeFps = Math.round(fps || 30);
  const totalFrames = Math.max(0, Math.round((sec || 0) * safeFps));
  const ff = totalFrames % safeFps;
  const totalSec = Math.floor(totalFrames / safeFps);
  const ss = totalSec % 60;
  const mm = Math.floor(totalSec / 60) % 60;
  const hh = Math.floor(totalSec / 3600);
  const pad = (n) => String(n).padStart(2, '0');
  return hh > 0 ? `${pad(hh)}:${pad(mm)}:${pad(ss)}:${pad(ff)}` : `${pad(mm)}:${pad(ss)}:${pad(ff)}`;
};

// After Effects Lite Easing Curves
export const AE_EASINGS = {
  linear: (t) => t,
  easy_ease: (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
  ease_out_expo: (t) => (t === 1 ? 1 : 1 - Math.pow(2, -10 * t)),
  ease_in_expo: (t) => (t === 0 ? 0 : Math.pow(2, 10 * t - 10)),
  overshoot_back: (t) => {
    const c1 = 1.70158;
    const c3 = c1 + 1;
    return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
  },
};

export const AE_MOTION_PRESETS = [
  {
    id: 'none',
    name: 'Static (No Motion)',
    tag: 'Default',
    desc: 'Original framing without keyframe animation',
    keyframes: { scaleStart: 1.0, scaleEnd: 1.0, xStart: 0, xEnd: 0, yStart: 0, yEnd: 0, rotStart: 0, rotEnd: 0, easing: 'linear' },
  },
  {
    id: 'ken_burns_in',
    name: 'Ken Burns Push-In',
    tag: 'Cinema',
    desc: 'Smooth slow zoom-in (1.0x → 1.15x) with Easy Ease',
    keyframes: { scaleStart: 1.0, scaleEnd: 1.15, xStart: 0, xEnd: 0, yStart: 0, yEnd: -1.5, rotStart: 0, rotEnd: 0, easing: 'easy_ease' },
  },
  {
    id: 'ken_burns_out',
    name: 'Epic Pull-Back',
    tag: 'Cinema',
    desc: 'Dramatic wide reveal zoom-out (1.18x → 1.0x)',
    keyframes: { scaleStart: 1.18, scaleEnd: 1.0, xStart: 0, xEnd: 0, yStart: -1, yEnd: 0, rotStart: 0, rotEnd: 0, easing: 'easy_ease' },
  },
  {
    id: 'pan_left',
    name: 'Smooth Pan Left',
    tag: 'Camera',
    desc: 'Horizontal dolly pan right-to-left at 1.14x',
    keyframes: { scaleStart: 1.14, scaleEnd: 1.14, xStart: 5, xEnd: -5, yStart: 0, yEnd: 0, rotStart: 0, rotEnd: 0, easing: 'easy_ease' },
  },
  {
    id: 'pan_right',
    name: 'Smooth Pan Right',
    tag: 'Camera',
    desc: 'Horizontal dolly pan left-to-right at 1.14x',
    keyframes: { scaleStart: 1.14, scaleEnd: 1.14, xStart: -5, xEnd: 5, yStart: 0, yEnd: 0, rotStart: 0, rotEnd: 0, easing: 'easy_ease' },
  },
  {
    id: 'punch_zoom_in',
    name: 'AE Impact Zoom Punch',
    tag: 'AE Lite',
    desc: 'High-energy exponential punch-in on beat drop',
    keyframes: { scaleStart: 1.32, scaleEnd: 1.0, xStart: 0, xEnd: 0, yStart: 0, yEnd: 0, rotStart: -1.5, rotEnd: 0, easing: 'ease_out_expo' },
  },
  {
    id: 'handheld_shake',
    name: 'Handheld Camera Shake',
    tag: 'AE Lite',
    desc: 'Organic procedural handheld micro-shake & sway',
    procedural: 'shake',
    keyframes: { scaleStart: 1.08, scaleEnd: 1.08, xStart: 0, xEnd: 0, yStart: 0, yEnd: 0, rotStart: 0, rotEnd: 0, easing: 'linear' },
  },
  {
    id: 'tilt_3d_float',
    name: '3D Perspective Float',
    tag: 'AE Lite',
    desc: 'Subtle floating rotation & zoom drift',
    keyframes: { scaleStart: 1.06, scaleEnd: 1.12, xStart: -1.5, xEnd: 1.5, yStart: 1, yEnd: -1, rotStart: -1.8, rotEnd: 1.8, easing: 'easy_ease' },
  },
];

export const AE_TRANSITIONS = [
  { id: 'ae_whip_left', name: 'AE Whip Pan Left', icon: '💨', cat: 'AE Lite', desc: 'High-speed directional blur whip left' },
  { id: 'ae_whip_right', name: 'AE Whip Pan Right', icon: '⚡', cat: 'AE Lite', desc: 'High-speed directional blur whip right' },
  { id: 'ae_zoom_punch', name: 'AE Warp Zoom Punch', icon: '🌀', cat: 'AE Lite', desc: 'Exponential zoom warp with optical flash' },
  { id: 'ae_spin_blur', name: 'AE Smooth Spin Blur', icon: '🔄', cat: 'AE Lite', desc: 'Rotational whip spin with motion blur' },
  { id: 'ae_flash_glow', name: 'AE Exposure Flash', icon: '✨', cat: 'AE Lite', desc: 'Additive cinema white-out glow bloom' },
  { id: 'ae_glitch_rgb', name: 'AE RGB Glitch Cut', icon: '📺', cat: 'AE Lite', desc: 'Chromatic RGB split & digital jitter' },
  { id: 'ae_film_burn', name: 'AE Film Burn Leak', icon: '🔥', cat: 'AE Lite', desc: 'Warm 35mm analog light-leak burn' },
  { id: 'dissolve', name: 'Crossfade Dissolve', icon: '⧖', cat: 'Classic', desc: 'Smooth optical opacity blend' },
  { id: 'wipeleft', name: 'Wipe (Left)', icon: '◀', cat: 'Wipe', desc: 'Leftward curtain wipe' },
  { id: 'wiperight', name: 'Wipe (Right)', icon: '▶', cat: 'Wipe', desc: 'Rightward curtain wipe' },
  { id: 'slideleft', name: 'Push Slide (Left)', icon: '⇚', cat: 'Slide', desc: 'Dynamic camera push' },
  { id: 'circlecrop', name: 'Iris Circle Reveal', icon: '◉', cat: 'Iris', desc: 'Circular aperture reveal' },
  { id: 'radial', name: 'Clock Radial Wipe', icon: '◔', cat: 'Iris', desc: '360° angular sweep' },
  { id: 'zoomin', name: 'High-Speed Zoom', icon: '⊕', cat: 'Zoom', desc: 'Dynamic focal punch' },
  { id: 'hblur', name: 'Horizontal Whip Blur', icon: '≋', cat: 'Blur', desc: 'Fast motion blur pan' },
  { id: 'fadeblack', name: 'Dip to Black', icon: '▪', cat: 'Dip', desc: 'Fade through black' },
];

const lerp = (a, b, t) => a + (b - a) * t;

/**
 * Evaluates live frame-accurate CSS transform, opacity, filter, and light-leak/flash overlays
 * for the active video clip + incoming/outgoing AE-Lite transition at `currentTime`.
 */
export function evaluateClipMotionStyle(clip, currentTime, globalTransition = 'dissolve', transitionDuration = 0.6) {
  if (!clip) {
    return { transform: 'none', opacity: 1, extraFilter: '', flashOverlay: null };
  }

  const clipDur = Math.max(0.05, clip.duration || 4.0);
  const localT = Math.max(0, Math.min(clipDur, currentTime - (clip.start_time || 0)));
  const normT = Math.max(0, Math.min(1, localT / clipDur));

  // 1. Keyframe / Preset Motion
  const preset = AE_MOTION_PRESETS.find((p) => p.id === (clip.motion_preset || 'none')) || AE_MOTION_PRESETS[0];
  const kf = { ...preset.keyframes, ...(clip.keyframes || {}) };
  const easeFn = AE_EASINGS[kf.easing] || AE_EASINGS.easy_ease;
  const eT = easeFn(normT);

  let scale = lerp(kf.scaleStart ?? 1, kf.scaleEnd ?? 1, eT);
  let tx = lerp(kf.xStart ?? 0, kf.xEnd ?? 0, eT);
  let ty = lerp(kf.yStart ?? 0, kf.yEnd ?? 0, eT);
  let rot = lerp(kf.rotStart ?? 0, kf.rotEnd ?? 0, eT);
  let opacity = clip.opacity !== undefined ? clip.opacity : 1;
  let extraFilters = [];
  let flashOverlay = null;

  if (preset.procedural === 'shake') {
    tx += Math.sin(localT * 19.0) * 1.4 + Math.cos(localT * 11.3) * 0.8;
    ty += Math.cos(localT * 17.0) * 1.1 + Math.sin(localT * 9.7) * 0.6;
    rot += Math.sin(localT * 13.0) * 0.85;
  }

  // 2. Incoming Transition Window (first `transDur` seconds of clip)
  const transId = clip.transition_in || globalTransition || 'dissolve';
  const transDur = Math.min(transitionDuration || 0.6, clipDur * 0.45);
  if (transId && transId !== 'none' && localT < transDur && (clip.start_time || 0) > 0.01) {
    const p = Math.max(0, Math.min(1, localT / Math.max(0.05, transDur)));
    const ep = AE_EASINGS.ease_out_expo(p);
    const inv = 1 - ep;

    switch (transId) {
      case 'ae_whip_left':
      case 'slideleft':
      case 'wipeleft':
        tx += inv * 38;
        extraFilters.push(`blur(${(inv * 8).toFixed(1)}px)`);
        break;
      case 'ae_whip_right':
      case 'wiperight':
        tx -= inv * 38;
        extraFilters.push(`blur(${(inv * 8).toFixed(1)}px)`);
        break;
      case 'ae_zoom_punch':
      case 'zoomin':
        scale *= 1 + inv * 0.65;
        extraFilters.push(`blur(${(inv * 5).toFixed(1)}px) brightness(${(1 + inv * 0.45).toFixed(2)})`);
        break;
      case 'ae_spin_blur':
        rot += inv * -28;
        scale *= 1 + inv * 0.35;
        extraFilters.push(`blur(${(inv * 6).toFixed(1)}px)`);
        break;
      case 'ae_flash_glow':
        extraFilters.push(`brightness(${(1 + inv * 1.3).toFixed(2)})`);
        flashOverlay = `rgba(255, 255, 255, ${(inv * 0.72).toFixed(2)})`;
        break;
      case 'ae_glitch_rgb':
        tx += Math.sin(p * 60) * inv * 6;
        extraFilters.push(
          `contrast(${(1 + inv * 0.6).toFixed(2)}) saturate(${(1 + inv * 1.4).toFixed(2)}) hue-rotate(${Math.round(inv * 45)}deg)`
        );
        break;
      case 'ae_film_burn':
        extraFilters.push(`brightness(${(1 + inv * 0.6).toFixed(2)}) sepia(${(inv * 0.55).toFixed(2)})`);
        flashOverlay = `radial-gradient(circle at 30% 40%, rgba(255,140,20,${(inv * 0.75).toFixed(2)}), rgba(255,40,0,${(inv * 0.4).toFixed(2)}), transparent 75%)`;
        break;
      case 'hblur':
        extraFilters.push(`blur(${(inv * 10).toFixed(1)}px)`);
        break;
      case 'fadeblack':
        extraFilters.push(`brightness(${ep.toFixed(2)})`);
        break;
      case 'dissolve':
      default:
        opacity *= ep;
        break;
    }
  }

  return {
    transform: `translate3d(${tx.toFixed(2)}%, ${ty.toFixed(2)}%, 0) scale(${scale.toFixed(3)}) rotate(${rot.toFixed(2)}deg)`,
    opacity: Math.max(0, Math.min(1, opacity)),
    extraFilter: extraFilters.join(' '),
    flashOverlay,
  };
}
