import { randomUUID } from 'node:crypto';
import { generateUniqueSessionToken } from './session-token.js';

// A style session keeps the visitor's photo and measured profile in memory so "show me another"
// does not need a new capture. Sessions expire `ttlMs` after their last use.
export function createSessionStore({ ttlMs }) {
  const sessions = new Map();
  // Uniqueness index: sessionToken -> sessionId
  const sessionTokens = new Map();

  return {
    create(fields) {
      const now = Date.now();
      const sessionToken = generateUniqueSessionToken((token) => sessionTokens.has(token));
      const session = { ...fields, sessionId: randomUUID(), sessionToken, createdAt: now, lastUsedAt: now, outfits: [], jobIds: [], files: [] };
      sessions.set(session.sessionId, session);
      sessionTokens.set(sessionToken, session.sessionId);
      return session;
    },

    get(sessionId) {
      const session = sessions.get(sessionId);
      if (!session) {
        return null;
      }
      session.lastUsedAt = Date.now();
      return session;
    },

    getByToken(sessionToken) {
      const sessionId = sessionTokens.get(sessionToken);
      return sessionId ? this.get(sessionId) : null;
    },

    delete(sessionId) {
      const session = sessions.get(sessionId);
      sessions.delete(sessionId);
      if (session?.sessionToken) {
        sessionTokens.delete(session.sessionToken);
      }
      return session || null;
    },

    sweep(now = Date.now()) {
      const expired = [];
      for (const [sessionId, session] of sessions) {
        if (now - session.lastUsedAt > ttlMs) {
          sessions.delete(sessionId);
          if (session.sessionToken) {
            sessionTokens.delete(session.sessionToken);
          }
          expired.push(session);
        }
      }
      return expired;
    },

    size() {
      return sessions.size;
    }
  };
}
