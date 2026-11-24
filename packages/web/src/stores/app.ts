import { create } from 'zustand';

export type ProjectTab = 'chat' | 'todo' | 'office' | 'runs';

export interface OrchStep {
  tool: string;
  input: string;
  at: string;
}

interface AppState {
  currentProjectId: string | null;
  currentThreadId: string | null;
  activeTab: ProjectTab;
  sidebarCollapsed: boolean;
  focus: string; // 'all' or unit name
  selectedTaskId: string | null;
  // Orchestrator streaming state
  orchStreaming: boolean;
  orchStreamText: string;
  orchSteps: OrchStep[];
  setProject(id: string | null): void;
  setThread(id: string | null): void;
  setActiveTab(tab: ProjectTab): void;
  toggleSidebar(): void;
  setFocus(focus: string): void;
  setSelectedTask(id: string | null): void;
  appendOrchDelta(text: string): void;
  addOrchStep(step: OrchStep): void;
  resetOrchStream(): void;
}

export const useAppStore = create<AppState>((set) => ({
  currentProjectId: null,
  currentThreadId: null,
  activeTab: 'chat',
  sidebarCollapsed: false,
  focus: 'all',
  selectedTaskId: null,
  orchStreaming: false,
  orchStreamText: '',
  orchSteps: [],
  setProject: (id) => set({ currentProjectId: id, currentThreadId: null }),
  setThread: (id) => set({ currentThreadId: id }),
  setActiveTab: (tab) => set({ activeTab: tab }),
  toggleSidebar: () => set((s) => ({ sidebarCollapsed: !s.sidebarCollapsed })),
  setFocus: (focus) => set({ focus }),
  setSelectedTask: (id) => set({ selectedTaskId: id }),
  appendOrchDelta: (text) =>
    set((s) => ({ orchStreaming: true, orchStreamText: s.orchStreamText + text })),
  addOrchStep: (step) =>
    set((s) => ({ orchSteps: [...s.orchSteps, step] })),
  resetOrchStream: () =>
    set({ orchStreaming: false, orchStreamText: '', orchSteps: [] }),
}));
