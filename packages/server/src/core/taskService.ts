// Compatibility re-export — existing API files import from this path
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
