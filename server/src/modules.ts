/**
 * Loads the generated server-module registry and validates that modules
 * conform to the core contract before they are trusted with traffic.
 */
import type { ServerGameModule } from '@pocket-games/protocol';
import { serverModules } from './generated/modules.js';

const TRUST_MODELS = new Set(['relay', 'referee', 'authoritative']);

function validateModule(mod: ServerGameModule): void {
  const label = mod?.gameId ?? '(unknown)';
  if (typeof mod.gameId !== 'string' || mod.gameId.length === 0) {
    throw new Error(`Server module ${label}: missing gameId`);
  }
  if (!Number.isInteger(mod.moduleVersion) || mod.moduleVersion < 1) {
    throw new Error(`Server module ${label}: moduleVersion must be a positive integer`);
  }
  if (!TRUST_MODELS.has(mod.trustModel)) {
    throw new Error(`Server module ${label}: invalid trust model`);
  }
  if (
    !Number.isInteger(mod.minPlayers) ||
    !Number.isInteger(mod.maxPlayers) ||
    mod.minPlayers < 1 ||
    mod.maxPlayers < mod.minPlayers
  ) {
    throw new Error(`Server module ${label}: invalid player range`);
  }
  if (!Number.isFinite(mod.reconnectGraceMs) || mod.reconnectGraceMs <= 0) {
    throw new Error(`Server module ${label}: reconnectGraceMs must be positive`);
  }
}

export function loadModules(): Map<string, ServerGameModule> {
  const modules = new Map<string, ServerGameModule>();
  for (const mod of serverModules) {
    validateModule(mod);
    if (modules.has(mod.gameId)) {
      throw new Error(`Duplicate server module for game: ${mod.gameId}`);
    }
    modules.set(mod.gameId, mod);
  }
  return modules;
}
