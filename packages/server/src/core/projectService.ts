// Compatibility re-export — existing API files import from this path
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
} from './project-service.js';
