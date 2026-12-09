export type Theme = 'office' | 'dog' | 'cat';
export type TimeMode = 'auto' | 'day' | 'night';
export type AgentStatus = 'queued' | 'running' | 'waiting_input' | 'success' | 'failed' | 'idle';

export interface AgentSummary {
  name: string;
  species: 'human' | 'dog' | 'cat';
  /** 'term-1' ~ 'term-10' */
  agentId: string;
  /** 지금 하는 행동 (예: '터그놀이', '→ 볼풀') */
  action: string;
  status: Exclude<AgentStatus, 'idle'> | null;
  statusLabel: string;
  color: string;
  task: string;
}

export interface SceneEvent {
  agentId: string;
  status: AgentStatus;
  title?: string;
  /** 0 ~ 1 */
  progress?: number;
}

export interface SceneOptions {
  theme?: Theme;
  demo?: boolean;
  time?: TimeMode;
  slots?: boolean;
  /** 'cover' (default) fills the canvas, 'contain' shows the whole picture, 'room' zooms to the room */
  fit?: 'cover' | 'contain' | 'room';
  onUpdate?: (agents: AgentSummary[]) => void;
}

export interface SceneApi {
  set(o: { demo?: boolean; time?: TimeMode; slots?: boolean; paused?: boolean }): void;
  /** 터미널 상태 전달. 호출하면 데모 모드는 자동으로 꺼짐 */
  postEvent(e: SceneEvent): boolean;
  agents(): AgentSummary[];
  /** Add a character for this id if none has it (clones a built-in look). */
  ensureAgent(agentId: string): boolean;
  /** Remove a character added by ensureAgent. Built-in characters stay. */
  removeAgent(agentId: string): boolean;
  /** agentId of the terminal character or name tag at a canvas-relative CSS point, or null */
  pick(x: number, y: number): string | null;
  destroy(): void;
}

export function createLivingScene(canvas: HTMLCanvasElement, opts?: SceneOptions): SceneApi;
export const LivingScene: { create: typeof createLivingScene };
export default LivingScene;
