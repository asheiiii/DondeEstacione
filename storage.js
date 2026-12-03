'use strict';

/**
 * Capa de almacenamiento local y caché offline.
 *
 * Persiste la sesión anónima y guarda un caché local de burbujas, miembros y
 * vehículos para que la última ubicación siga visible en cocheras subterráneas
 * o zonas sin señal.
 */
window.AppStorage = (() => {
  const SESSION_KEY = 'donde_estacione_session';
  const STORE_KEY = 'donde_estacione_store';
  const INVITE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

  function generateId() {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
      const r = (Math.random() * 16) | 0;
      const v = c === 'x' ? r : (r & 0x3) | 0x8;
      return v.toString(16);
    });
  }

  function generateInviteCode(existingCodes = []) {
    const used = new Set(existingCodes.map((c) => String(c).toUpperCase()));
    for (let attempt = 0; attempt < 40; attempt += 1) {
      let code = '';
      for (let i = 0; i < 6; i += 1) {
        code += INVITE_ALPHABET[Math.floor(Math.random() * INVITE_ALPHABET.length)];
      }
      if (!used.has(code)) return code;
    }
    return String(Date.now()).slice(-6);
  }

  function normalizeInviteCode(raw) {
    return String(raw || '')
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '')
      .slice(0, 6);
  }

  function getDefaultSession() {
    return {
      userId: generateId(),
      alias: '',
      activeBubbleId: null,
      activeVehicleByBubble: {},
    };
  }

  function loadSession() {
    try {
      const raw = localStorage.getItem(SESSION_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          return {
            userId: typeof parsed.userId === 'string' && parsed.userId ? parsed.userId : generateId(),
            alias: typeof parsed.alias === 'string' ? parsed.alias.trim() : '',
            activeBubbleId: typeof parsed.activeBubbleId === 'string' ? parsed.activeBubbleId : null,
            activeVehicleByBubble:
              parsed.activeVehicleByBubble && typeof parsed.activeVehicleByBubble === 'object'
                ? parsed.activeVehicleByBubble
                : {},
          };
        }
      }
    } catch (err) {
      console.warn('No se pudo leer la sesión local:', err);
    }
    const fresh = getDefaultSession();
    saveSession(fresh);
    return fresh;
  }

  function saveSession(session) {
    try {
      localStorage.setItem(SESSION_KEY, JSON.stringify(session));
    } catch (err) {
      console.warn('No se pudo guardar la sesión local:', err);
    }
    return session;
  }

  function getDefaultStore() {
    return {
      bubbles: [],
      bubble_members: [],
      vehicles: [],
    };
  }

  function loadStore() {
    try {
      const raw = localStorage.getItem(STORE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          return {
            bubbles: Array.isArray(parsed.bubbles) ? parsed.bubbles : [],
            bubble_members: Array.isArray(parsed.bubble_members) ? parsed.bubble_members : [],
            vehicles: Array.isArray(parsed.vehicles) ? parsed.vehicles : [],
          };
        }
      }
    } catch (err) {
      console.warn('No se pudo leer el caché local:', err);
    }
    return getDefaultStore();
  }

  function saveStore(store) {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(store));
    } catch (err) {
      console.warn('No se pudo guardar el caché local:', err);
    }
    return store;
  }

  return {
    SESSION_KEY,
    STORE_KEY,
    generateId,
    generateInviteCode,
    normalizeInviteCode,
    loadSession,
    saveSession,
    loadStore,
    saveStore,
  };
})();
