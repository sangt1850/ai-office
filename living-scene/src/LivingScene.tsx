import { forwardRef, useEffect, useImperativeHandle, useRef, type CSSProperties } from 'react';
import { createLivingScene } from './scene-engine';
import type { AgentSummary, SceneApi, SceneEvent, Theme, TimeMode } from './scene-engine';

export interface LivingSceneProps {
  theme: Theme;
  /** 상태를 자동으로 돌려보는 데모 모드 */
  demo?: boolean;
  time?: TimeMode;
  /** 디버그: 상호작용 자리 표시 */
  showSlots?: boolean;
  /** 0.5초마다 캐릭터 목록/상태 전달 */
  onUpdate?: (agents: AgentSummary[]) => void;
  className?: string;
  style?: CSSProperties;
}

export interface LivingSceneHandle {
  postEvent: (e: SceneEvent) => boolean;
  agents: () => AgentSummary[];
}

/** 부모 요소 크기를 꽉 채워서 그림. 부모에 width/height 를 지정하세요. */
export const LivingScene = forwardRef<LivingSceneHandle, LivingSceneProps>(function LivingScene(
  { theme, demo = false, time = 'auto', showSlots = false, onUpdate, className, style },
  ref,
) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const sceneRef = useRef<SceneApi | null>(null);
  const onUpdateRef = useRef(onUpdate);
  onUpdateRef.current = onUpdate;

  // 테마가 바뀌면 씬을 새로 만듦
  useEffect(() => {
    if (!canvasRef.current) return;
    const scene = createLivingScene(canvasRef.current, {
      theme,
      demo,
      time,
      slots: showSlots,
      onUpdate: (a) => onUpdateRef.current?.(a),
    });
    sceneRef.current = scene;
    return () => {
      scene.destroy();
      sceneRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [theme]);

  useEffect(() => {
    sceneRef.current?.set({ demo, time, slots: showSlots });
  }, [demo, time, showSlots]);

  useImperativeHandle(ref, () => ({
    postEvent: (e) => sceneRef.current?.postEvent(e) ?? false,
    agents: () => sceneRef.current?.agents() ?? [],
  }), []);

  return (
    <canvas
      ref={canvasRef}
      className={className}
      style={{ display: 'block', width: '100%', height: '100%', ...style }}
      role="img"
      aria-label="움직이는 배경화면"
    />
  );
});

export default LivingScene;
