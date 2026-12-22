export type SessionRole = 'host' | 'player';

/** Holds this device's credentials, one per role. */
export interface SessionStore {
  read(role: SessionRole): string | null;
  write(role: SessionRole, credential: string): void;
  clear(role: SessionRole): void;
}

export function createMemorySessionStore(): SessionStore {
  const credentials = new Map<SessionRole, string>();
  return {
    read: (role) => credentials.get(role) ?? null,
    write: (role, credential) => void credentials.set(role, credential),
    clear: (role) => void credentials.delete(role),
  };
}

/**
 * Survives a refresh. A browser may refuse storage, even when it is only looked
 * up, in which case the session simply lasts as long as the page.
 */
export function createBrowserSessionStore(
  getStorage: () => Storage,
): SessionStore {
  const fallback = createMemorySessionStore();
  const keyFor = (role: SessionRole) => `werewolf-manager.${role}-credential`;

  return {
    read(role) {
      try {
        return getStorage().getItem(keyFor(role)) ?? fallback.read(role);
      } catch {
        return fallback.read(role);
      }
    },
    write(role, credential) {
      fallback.write(role, credential);
      try {
        getStorage().setItem(keyFor(role), credential);
      } catch {
        // The in-memory copy above still works for this page.
      }
    },
    clear(role) {
      fallback.clear(role);
      try {
        getStorage().removeItem(keyFor(role));
      } catch {
        // Nothing was stored.
      }
    },
  };
}
