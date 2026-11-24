// Compatibility shim for existing API — wraps profile-generator
import { generateAndSaveProfile } from './profile-generator.js';
import type { Unit } from '@ai-office/shared';

/** Generate and save profile.md for a unit, return the markdown content. */
export async function generateProfile(unit: Unit): Promise<string> {
  const profilePath = await generateAndSaveProfile(unit.path, unit.name);
  // profilePath is the path where it was saved; return it for confirmation
  return profilePath;
}
