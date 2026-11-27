import { create } from 'zustand';

export type ProjectTab = 'terminal' | 'harness' | 'runs';
export type AppView = 'project' | 'settings' | 'global' | 'proposals' | 'health'
  | 'dashboard' | 'system' | 'devservers' | 'probes' | 'git' | 'issues';
export type HarnessSection = 'overview' | 'memory' | 'skills' | 'settings' | 'hooks' | 'history' | 'bootstrap';

interface AppState {
  currentProjectId: string | null;
  currentView: AppView;
  activeTab: ProjectTab;
  sidebarCollapsed: boolean;
  /** Last focused terminal per project (UI state only). */
  activeTerminal: Record<string, string>;
  harnessSection: HarnessSection;
  /** Session to select when opening the runs tab */
  runsFocus: string | null;
  openRuns(projectId: string, sessionId: string | null): void;
  /** File key to open in the harness section (e.g. from a warning link) */
  harnessFocus: string | null;
  openHarness(section: HarnessSection, focus?: string | null): void;
  setProject(id: string | null): void;
  setCurrentView(view: AppView): void;
  setActiveTab(tab: ProjectTab): void;
  toggleSidebar(): void;
  setActiveTerminal(projectId: string, ptyId: string | null): void;
  /** Jump to a project terminal (used by notifications). */
  openTerminal(projectId: string, ptyId: string): void;
  /** Issue to select / project to filter when opening the error issues screen */
  issuesFocus: { issueId?: number; projectId?: string } | null;
  openIssues(focus?: { issueId?: number; projectId?: string } | null): void;
}

export const useAppStore = create<AppState>((set) => ({
  currentProjectId: null,
  currentView: 'project',
  activeTab: 'terminal',
  sidebarCollapsed: false,
  activeTerminal: {},
  harnessSection: 'overview',
  runsFocus: null,
  openRuns: (projectId, sessionId) => set({ currentProjectId: projectId, currentView: 'project', activeTab: 'runs', runsFocus: sessionId }),
  harnessFocus: null,
  openHarness: (section, focus = null) => set({ currentView: 'project', activeTab: 'harness', harnessSection: section, harnessFocus: focus }),
  setProject: (id) => set({ currentProjectId: id, currentView: 'project' }),
  setCurrentView: (view) => set({ currentView: view }),
  setActiveTab: (tab) => set({ activeTab: tab }),
  toggleSidebar: () => set((s) => ({ sidebarCollapsed: !s.sidebarCollapsed })),
  setActiveTerminal: (projectId, ptyId) =>
    set((s) => {
      const next = { ...s.activeTerminal };
      if (ptyId) next[projectId] = ptyId;
      else delete next[projectId];
      return { activeTerminal: next };
    }),
  issuesFocus: null,
  openIssues: (focus = null) => set({ currentView: 'issues', issuesFocus: focus }),
  openTerminal: (projectId, ptyId) =>
    set((s) => ({
      currentProjectId: projectId,
      currentView: 'project',
      activeTab: 'terminal',
      activeTerminal: { ...s.activeTerminal, [projectId]: ptyId },
    })),
}));
