import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { createLivingScene } from './living-scene/scene-engine';
import type { AgentSummary, SceneApi, Theme, TimeMode } from './living-scene/scene-engine';
import type { OfficeMotion } from '../../stores/settings';

export type OfficeSceneHandle = Pick<SceneApi, 'postEvent' | 'agents' | 'ensureAgent' | 'removeAgent'>;

interface Props {
  theme: Theme;
  time: TimeMode;
  /** on: always animate, system: hold still under prefers-reduced-motion, off: hold still */
  motion?: OfficeMotion;
  /** Let the engine cycle statuses by itself (settings preview) */
  demo?: boolean;
  fit?: 'cover' | 'contain' | 'room';
  onUpdate?: (agents: AgentSummary[]) => void;
  /** Called after the scene is (re)built, so the caller can post current statuses */
  onReady?: () => void;
  /** Click on a terminal character or its name tag */
  onPick?: (agentId: string) => void;
  /** Click on the scene that hit no terminal character */
  onMiss?: () => void;
  label?: string;
  className?: string;
}

function prefersReducedMotion(): boolean {
  try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; }
}

/** Canvas filling its parent. Changing the theme rebuilds the room. */
export const OfficeScene = forwardRef<OfficeSceneHandle, Props>(function OfficeScene(
  { theme, time, motion = 'on', demo = false, fit = 'room', onUpdate, onReady, onPick, onMiss, label = '오피스', className },
  ref,
) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const sceneRef = useRef<SceneApi | null>(null);
  const onUpdateRef = useRef(onUpdate);
  onUpdateRef.current = onUpdate;
  const onReadyRef = useRef(onReady);
  onReadyRef.current = onReady;

  useEffect(() => {
    if (!canvasRef.current) return;
    const scene = createLivingScene(canvasRef.current, {
      theme, time, demo, fit,
      onUpdate: (a) => onUpdateRef.current?.(a),
    });
    sceneRef.current = scene;
    onReadyRef.current?.();
    return () => {
      scene.destroy();
      sceneRef.current = null;
    };
    // time/demo are applied below without rebuilding the room
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [theme, fit]);

  useEffect(() => { sceneRef.current?.set({ time, demo }); }, [time, demo]);

  // Hold still when asked: draw a few frames first so the room is visible
  const [reduced, setReduced] = useState(prefersReducedMotion);
  useEffect(() => {
    if (motion !== 'system') return;
    try {
      const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
      const on = () => setReduced(mq.matches);
      mq.addEventListener('change', on);
      return () => mq.removeEventListener('change', on);
    } catch { return; }
  }, [motion]);
  const still = motion === 'off' || (motion === 'system' && reduced);
  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;
    if (!still) { scene.set({ paused: false }); return; }
    const t = window.setTimeout(() => scene.set({ paused: true }), 1500);
    return () => window.clearTimeout(t);
  }, [still, theme, fit]);

  useImperativeHandle(ref, () => ({
    postEvent: (e) => sceneRef.current?.postEvent(e) ?? false,
    agents: () => sceneRef.current?.agents() ?? [],
    ensureAgent: (id) => sceneRef.current?.ensureAgent(id) ?? false,
    removeAgent: (id) => sceneRef.current?.removeAgent(id) ?? false,
  }), []);

  const pickAt = (e: React.MouseEvent<HTMLCanvasElement>): string | null => {
    const r = e.currentTarget.getBoundingClientRect();
    return sceneRef.current?.pick(e.clientX - r.left, e.clientY - r.top) ?? null;
  };

  return (
    <canvas
      ref={canvasRef}
      className={className}
      style={{ display: 'block', width: '100%', height: '100%' }}
      role="img"
      aria-label={label}
      onClick={onPick || onMiss ? (e) => { const id = pickAt(e); if (id) onPick?.(id); else onMiss?.(); } : undefined}
      onMouseMove={onPick ? (e) => { e.currentTarget.style.cursor = pickAt(e) ? 'pointer' : 'default'; } : undefined}
    />
  );
});
