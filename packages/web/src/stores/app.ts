import { create } from 'zustand';
import { groupOf, type NavGroup } from '../lib/nav';

export type ProjectTab = 'terminal' | 'harness' | 'runs' | 'servers' | 'git' | 'docs';
export type AppView = 'project' | 'settings' | 'office' | 'global' | 'proposals' | 'health' | 'skillshare'
  | 'dashboard' | 'system' | 'devservers' | 'probes' | 'git' | 'issues';
export type SettingsTab = 'run' | 'appearance' | 'terminal' | 'office' | 'account' | 'security' | 'doctor';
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
  /** Settings tab to show when the settings screen opens */
  settingsTab: SettingsTab;
  openSettings(tab: SettingsTab): void;
  /** Last tab opened in each sidebar menu, so reopening a menu returns to it */
  groupView: Record<NavGroup, AppView>;
  openGroup(group: NavGroup): void;
  setActiveTab(tab: ProjectTab): void;
  toggleSidebar(): void;
  /** Phone layout: the sidebar drawer is open (UI state only). */
  drawerOpen: boolean;
  setDrawerOpen(open: boolean): void;
  setActiveTerminal(projectId: string, ptyId: string | null): void;
  /** Jump to a project terminal (used by notifications). */
  openTerminal(projectId: string, ptyId: string): void;
  /** Issue to select / project to filter when opening the error issues screen */
  issuesFocus: { issueId?: number; projectId?: string } | null;
  openIssues(focus?: { issueId?: number; projectId?: string } | null): void;
  /** Repository shown in each project's Git tab (absolute path; UI state only). */
  gitRepo: Record<string, string>;
  setGitRepo(projectId: string, repoPath: string): void;
  /** Open a project's Git tab on one repository. */
  openGit(projectId: string, repoPath?: string): void;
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
  setCurrentView: (view) => set((s) => {
    const g = groupOf(view);
    return g ? { currentView: view, groupView: { ...s.groupView, [g]: view } } : { currentView: view };
  }),
  settingsTab: 'run',
  openSettings: (tab) => set({ currentView: 'settings', settingsTab: tab }),
  groupView: { ops: 'dashboard', harness: 'global' },
  openGroup: (group) => set((s) => ({ currentView: s.groupView[group] })),
  setActiveTab: (tab) => set({ activeTab: tab }),
  toggleSidebar: () => set((s) => ({ sidebarCollapsed: !s.sidebarCollapsed })),
  drawerOpen: false,
  setDrawerOpen: (open) => set({ drawerOpen: open }),
  setActiveTerminal: (projectId, ptyId) =>
    set((s) => {
      const next = { ...s.activeTerminal };
      if (ptyId) next[projectId] = ptyId;
      else delete next[projectId];
      return { activeTerminal: next };
    }),
  issuesFocus: null,
  openIssues: (focus = null) => set((s) => ({ currentView: 'issues', issuesFocus: focus, groupView: { ...s.groupView, ops: 'issues' } })),
  gitRepo: {},
  setGitRepo: (projectId, repoPath) => set((s) => ({ gitRepo: { ...s.gitRepo, [projectId]: repoPath } })),
  openGit: (projectId, repoPath) => set((s) => ({
    currentProjectId: projectId,
    currentView: 'project',
    activeTab: 'git',
    gitRepo: repoPath ? { ...s.gitRepo, [projectId]: repoPath } : s.gitRepo,
  })),
  openTerminal: (projectId, ptyId) =>
    set((s) => ({
      currentProjectId: projectId,
      currentView: 'project',
      activeTab: 'terminal',
      activeTerminal: { ...s.activeTerminal, [projectId]: ptyId },
    })),
}));
