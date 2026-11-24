export {
  createProject,
  getProject,
  listProjects,
  deleteProject,
  deleteUnit,
  scanUnits,
  confirmUnits,
  addGitExclude,
  getUnit,
  listUnits,
  createRoleAgent,
} from './project-service.js';

export {
  createThread,
  getThread,
  listThreads,
  updateThread,
  deleteThread,
  addMessage,
  getMessages,
} from './thread-service.js';

export { routeMessage } from './router.js';
export type { RouteResult } from './router.js';

export {
  createTask,
  getTask,
  listTasks,
  getTaskEvents,
  addTaskEvent,
  updateTaskStatus,
  prepareTask,
  startTask,
  processQueue,
  cancelTask,
  // New P3 exports
  extractSummaryAndNotes,
  collectChangedFile,
  commitTask,
  revertTask,
  followupTask,
  steerTask,
  getTaskDiff,
} from './task-service.js';

export { judge, saveRule } from './permission-service.js';

// Git service
export {
  recordBaseline,
  getDiff,
  commitFiles,
  revertFiles,
  generateCommitMessage,
} from './git-service.js';
export type { Baseline, FileDiff, RevertResult } from './git-service.js';

// Circuit breaker
export { circuitBreaker, CircuitBreaker } from './circuit-breaker.js';

// Recovery
export { recoverTasks } from './recovery.js';
export type { PermissionResult } from './permission-service.js';

export { scanUnitsFromDir } from './unit-scanner.js';
export type { UnitCandidate } from './unit-scanner.js';

export { generateMap } from './map-generator.js';

export {
  generateProfile,
  generateAndSaveProfile,
} from './profile-generator.js';
export type { GeneratedProfile, ProfileFrontmatter } from './profile-generator.js';

// P4: Shared knowledge base
export {
  getSharedPath,
  readShared,
  writeShared,
  listSharedHistory,
} from './shared-service.js';

// P4: Orchestrator session management
export {
  startOrchSession,
  injectCompletion,
} from './orchestrator-service.js';
