import { useEffect, useRef, useState } from 'react';
import { LivingScene, type LivingSceneHandle, type AgentSummary, type Theme } from '../src';

export default function App() {
  const scene = useRef<LivingSceneHandle>(null);
  const [theme, setTheme] = useState<Theme>('dog');
  const [agents, setAgents] = useState<AgentSummary[]>([]);

  // 예시: 터미널 상태를 받아서 전달 (WebSocket/SSE 등으로 대체)
  useEffect(() => {
    const t = setTimeout(() => {
      scene.current?.postEvent({ agentId: 'term-1', status: 'running', title: 'npm run build', progress: 0.3 });
      scene.current?.postEvent({ agentId: 'term-2', status: 'failed', title: 'test 실패' });
      scene.current?.postEvent({ agentId: 'term-3', status: 'waiting_input', title: '배포할까요?' });
    }, 1000);
    return () => clearTimeout(t);
  }, [theme]);

  return (
    <div style={{ width: '100vw', height: '100vh', position: 'relative' }}>
      <LivingScene ref={scene} theme={theme} time="auto" onUpdate={setAgents} />
      <div style={{ position: 'absolute', top: 16, left: 16, display: 'flex', gap: 8 }}>
        {(['office', 'dog', 'cat'] as Theme[]).map((t) => (
          <button key={t} onClick={() => setTheme(t)} disabled={t === theme}>{t}</button>
        ))}
      </div>
      <ul style={{ position: 'absolute', right: 16, top: 16, background: '#fff', padding: 12, borderRadius: 8, fontSize: 12 }}>
        {agents.map((a) => (
          <li key={a.agentId} style={{ color: a.color }}>{a.name} · {a.statusLabel || '-'} · {a.action}</li>
        ))}
      </ul>
    </div>
  );
}
