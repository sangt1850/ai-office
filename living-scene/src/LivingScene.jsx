import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import { createLivingScene } from './scene-engine';

/** TypeScript 를 안 쓰는 프로젝트용. 사용법은 LivingScene.tsx 와 같음 */
export const LivingScene = forwardRef(function LivingScene(
  { theme, demo = false, time = 'auto', showSlots = false, onUpdate, className, style },
  ref,
) {
  const canvasRef = useRef(null);
  const sceneRef = useRef(null);
  const onUpdateRef = useRef(onUpdate);
  onUpdateRef.current = onUpdate;

  useEffect(() => {
    if (!canvasRef.current) return;
    const scene = createLivingScene(canvasRef.current, {
      theme, demo, time, slots: showSlots,
      onUpdate: (a) => onUpdateRef.current && onUpdateRef.current(a),
    });
    sceneRef.current = scene;
    return () => { scene.destroy(); sceneRef.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [theme]);

  useEffect(() => {
    if (sceneRef.current) sceneRef.current.set({ demo, time, slots: showSlots });
  }, [demo, time, showSlots]);

  useImperativeHandle(ref, () => ({
    postEvent: (e) => (sceneRef.current ? sceneRef.current.postEvent(e) : false),
    agents: () => (sceneRef.current ? sceneRef.current.agents() : []),
  }), []);

  return (
    <canvas ref={canvasRef} className={className}
      style={{ display: 'block', width: '100%', height: '100%', ...style }}
      role="img" aria-label="움직이는 배경화면" />
  );
});

export default LivingScene;
