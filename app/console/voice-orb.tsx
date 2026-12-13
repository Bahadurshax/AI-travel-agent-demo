'use client';

import { useEffect, useRef } from 'react';
import { cn } from '@/lib/utils';

/** What the orb shows: who is talking, or what the call is doing. */
export type OrbState = 'idle' | 'connecting' | 'juno' | 'customer' | 'thinking' | 'tool' | 'ended';

// One colour per state, as [r, g, b]. Juno is the brand orange, the customer green, tools indigo.
const COLORS: Record<OrbState, [number, number, number]> = {
  idle: [120, 120, 125],
  connecting: [120, 120, 125],
  juno: [234, 108, 40],
  customer: [16, 185, 129],
  thinking: [148, 148, 160],
  tool: [99, 102, 241],
  ended: [140, 140, 140],
};

// How lively the surface is in each state when nobody's audio drives it.
const BASE_ENERGY: Record<OrbState, number> = {
  idle: 0.06,
  connecting: 0.12,
  juno: 0.1,
  customer: 0.1,
  thinking: 0.08,
  tool: 0.16,
  ended: 0.03,
};

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

// Points spread evenly over a unit sphere (a Fibonacci lattice).
const SPHERE: [number, number, number][] = Array.from({ length: 220 }, (_, i) => {
  const y = 1 - (2 * (i + 0.5)) / 220;
  const r = Math.sqrt(1 - y * y);
  const a = i * 2.399963;
  return [Math.cos(a) * r, y, Math.sin(a) * r];
});

/**
 * An audio-reactive sphere of dots, drawn on a canvas. It swells with the loudness of whoever is
 * talking (read through `level` every frame, so React never re-renders for audio), it leans
 * toward the pointer, and it is the call's start and end button.
 */
export function VoiceOrb({
  state,
  level,
  label,
  onPress,
  disabled,
  className,
}: {
  state: OrbState;
  /** Current loudness, 0 to about 0.3, read every animation frame. */
  level: () => number;
  label: string;
  onPress: () => void;
  disabled?: boolean;
  className?: string;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const stateRef = useRef(state);
  const levelRef = useRef(level);
  const pointer = useRef({ x: 0, y: 0, inside: false, pressed: false });

  useEffect(() => {
    stateRef.current = state;
    levelRef.current = level;
  }, [state, level]);

  useEffect(() => {
    const el = canvas.current;
    const ctx = el?.getContext('2d');
    if (!el || !ctx) return;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
    let raf = 0;
    let t = 0;
    let last = performance.now();
    // Smoothed values, so changes glide instead of jump.
    let energy = 0.06;
    let color = [...COLORS[stateRef.current]];
    let lean = { x: 0, y: 0 };
    let hover = 0;

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const { width, height } = el.getBoundingClientRect();
      el.width = Math.round(width * dpr);
      el.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(el);

    const draw = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const still = reduce.matches;
      const s = stateRef.current;
      const { width: w, height: h } = el.getBoundingClientRect();
      const cx0 = w / 2;
      const cy0 = h / 2;
      const R = Math.min(w, h) * 0.3;

      // Audio drives the surface only for the speaker the state names.
      const audio = s === 'juno' || s === 'customer' ? Math.min(1, levelRef.current() * 6) : 0;
      const target = BASE_ENERGY[s] + audio * 0.55 + hover * 0.05;
      energy = lerp(energy, target, still ? 1 : 1 - Math.exp(-dt * 10));
      const c = COLORS[s];
      color = color.map((v, i) => lerp(v, c[i], still ? 1 : 1 - Math.exp(-dt * 6)));
      const p = pointer.current;
      hover = lerp(hover, p.inside ? 1 : 0, 1 - Math.exp(-dt * 8));
      const tx = p.inside ? Math.max(-1, Math.min(1, (p.x - cx0) / R)) * R * 0.08 : 0;
      const ty = p.inside ? Math.max(-1, Math.min(1, (p.y - cy0) / R)) * R * 0.08 : 0;
      lean = { x: lerp(lean.x, tx, 1 - Math.exp(-dt * 6)), y: lerp(lean.y, ty, 1 - Math.exp(-dt * 6)) };
      const speed = s === 'thinking' ? 0.6 : s === 'tool' ? 2.2 : 1 + audio * 2;
      if (!still) t += dt * speed;

      // Reduced motion: the shape stays put; only its colour follows the state.
      if (still) lean = { x: 0, y: 0 };
      const cx = cx0 + lean.x;
      const cy = cy0 + lean.y;
      const scale = still ? 1 : (p.pressed ? 0.96 : 1) * (1 + energy * 0.25);
      const [r, g, b] = color.map(Math.round);

      ctx.clearRect(0, 0, w, h);

      // Soft glow behind the sphere.
      const glow = ctx.createRadialGradient(cx, cy, R * 0.3, cx, cy, R * 1.8);
      glow.addColorStop(0, `rgba(${r},${g},${b},${0.12 + energy * 0.4})`);
      glow.addColorStop(1, `rgba(${r},${g},${b},0)`);
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, w, h);

      // A sphere of dots: it turns slowly, tilts toward the pointer, and its dots push outward
      // with the voice. Back dots are small and faint, front dots large and solid, for depth.
      const ry = t * 0.5;
      const rx = 0.4 + lean.y / R;
      const ryLean = ry + lean.x / R;
      const radius = R * scale * 1.15;
      const jitter = still ? 0 : energy * 0.3;
      const cosY = Math.cos(ryLean), sinY = Math.sin(ryLean), cosX = Math.cos(rx), sinX = Math.sin(rx);
      for (const [px, py, pz] of SPHERE) {
        const x1 = px * cosY + pz * sinY;
        const z1 = -px * sinY + pz * cosY;
        const y2 = py * cosX - z1 * sinX;
        const z2 = py * sinX + z1 * cosX;
        const push = 1 + jitter * Math.sin(px * 9 + t * 6 + py * 7);
        const depth = (z2 + 1) / 2;
        ctx.beginPath();
        ctx.arc(cx + x1 * radius * push, cy + y2 * radius * push, 0.8 + depth * 1.9, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(${r},${g},${b},${0.2 + depth * 0.8})`;
        ctx.fill();
      }

      // A tool call shows as a dot orbiting the sphere.
      if (s === 'tool') {
        const a = t * 2.4;
        ctx.beginPath();
        ctx.arc(cx + Math.cos(a) * R * 1.45, cy + Math.sin(a) * R * 1.45, 3.5, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(${r},${g},${b},0.95)`;
        ctx.fill();
      }

      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, []);

  const move = (e: React.PointerEvent) => {
    const r = canvas.current?.getBoundingClientRect();
    if (!r) return;
    pointer.current.x = e.clientX - r.left;
    pointer.current.y = e.clientY - r.top;
    pointer.current.inside = true;
  };

  return (
    <button
      type="button"
      onClick={onPress}
      disabled={disabled}
      aria-label={label}
      onPointerMove={move}
      onPointerLeave={() => {
        pointer.current.inside = false;
        pointer.current.pressed = false;
      }}
      onPointerDown={() => (pointer.current.pressed = true)}
      onPointerUp={() => (pointer.current.pressed = false)}
      className={cn(
        'relative grid place-items-center rounded-full outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-wait',
        className,
      )}
    >
      <canvas ref={canvas} aria-hidden className="size-full" />
    </button>
  );
}
