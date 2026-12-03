'use strict';

/**
 * Capa de acceso a datos (API) — Supabase + Caché Offline.
 *
 * - Autenticación anónima sin datos personales vía `supabase.auth.signInAnonymously()`.
 * - Sincronización en tiempo real vía Supabase Realtime (`postgres_changes`).
 * - Caché offline automática en `AppStorage` (`localStorage`) para que la última
 *   ubicación guardada siga visible en cocheras subterráneas sin señal.
 *
 * Configuración: definir `window.APP_CONFIG` en `config.js` (ver `config.example.js`).
 */
window.AppAPI = (() => {
  const config = window.APP_CONFIG || {};
  const SUPABASE_URL = typeof config.SUPABASE_URL === 'string' ? config.SUPABASE_URL.trim() : '';
  const SUPABASE_ANON_KEY =
    typeof config.SUPABASE_ANON_KEY === 'string' ? config.SUPABASE_ANON_KEY.trim() : '';

  const configured =
    Boolean(SUPABASE_URL && SUPABASE_ANON_KEY) &&
    !SUPABASE_URL.includes('TU-PROYECTO') &&
    !SUPABASE_ANON_KEY.includes('TU-SUPABASE');

  const Storage = window.AppStorage;

  const client =
    configured && window.supabase && typeof window.supabase.createClient === 'function'
      ? window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
          auth: {
            persistSession: true,
            autoRefreshToken: true,
            detectSessionInUrl: false,
          },
        })
      : null;

  let connectionStatus = client ? 'online' : 'offline';

  function isConfigured() {
    return configured;
  }

  function clone(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  function toEpochMs(value) {
    if (typeof value === 'number') return value;
    if (typeof value === 'string' && value) {
      const parsed = Date.parse(value);
      return Number.isNaN(parsed) ? null : parsed;
    }
    return null;
  }

  function normalizeBubble(row) {
    return {
      id: row.id,
      name: row.name,
      invite_code: row.invite_code,
      max_members:
        typeof row.max_members === 'number' && row.max_members >= 1
          ? row.max_members
          : 10,
      created_by: row.created_by,
      created_at: toEpochMs(row.created_at) || Date.now(),
    };
  }

  function normalizeMember(row) {
    return {
      id: row.id,
      bubble_id: row.bubble_id,
      user_id: row.user_id,
      alias: row.alias,
      joined_at: toEpochMs(row.joined_at) || Date.now(),
    };
  }

  function normalizeVehicle(row) {
    return {
      id: row.id,
      bubble_id: row.bubble_id,
      name: row.name,
      lat: typeof row.lat === 'number' ? row.lat : null,
      lng: typeof row.lng === 'number' ? row.lng : null,
      note: typeof row.note === 'string' ? row.note : '',
      parked_at: toEpochMs(row.parked_at),
      parked_by_id: row.parked_by_id || null,
      parked_by_alias: row.parked_by_alias || null,
      created_at: toEpochMs(row.created_at) || Date.now(),
      updated_at: toEpochMs(row.updated_at) || Date.now(),
    };
  }

  function isNetworkError(err) {
    if (!err) return false;
    const msg = String(err.message || err).toLowerCase();
    return (
      !navigator.onLine ||
      msg.includes('failed to fetch') ||
      msg.includes('networkerror') ||
      msg.includes('load failed') ||
      msg.includes('network request failed')
    );
  }

  function isJwtError(err) {
    if (!err) return false;
    const code = String(err.code || '').toUpperCase();
    const status = Number(err.status || err.statusCode || 0);
    const msg = String(err.message || err).toLowerCase();
    return (
      status === 401 ||
      code === 'PGRST301' ||
      code === 'PGRST302' ||
      code === 'PGRST303' ||
      msg.includes('jwt') ||
      msg.includes('token is expired') ||
      msg.includes('invalid claim') ||
      msg.includes('session_not_found')
    );
  }

  function getConnectionStatus() {
    return connectionStatus;
  }

  // =========================================================================
  // SESIÓN ANÓNIMA (con renovación automática y recuperación ante JWT vencido)
  // =========================================================================

  let sessionRecoveryPromise = null;

  async function recoverSupabaseSession(localSession) {
    if (sessionRecoveryPromise) return sessionRecoveryPromise;

    sessionRecoveryPromise = (async () => {
      // 1) Intentar renovar con refresh_token existente
      try {
        const { data: refreshed, error: refreshErr } = await client.auth.refreshSession();
        if (!refreshErr && refreshed && refreshed.session && refreshed.session.user) {
          return refreshed.session.user;
        }
      } catch (_) {
        // Continuar al fallback de nueva sesión anónima
      }

      // 2) Limpiar sesión local corrupta/vencida y crear una nueva sesión anónima
      try {
        await client.auth.signOut({ scope: 'local' });
      } catch (_) {
        // Ignorar errores de limpieza local
      }

      const { data: anonData, error: anonErr } = await client.auth.signInAnonymously();
      if (anonErr) throw anonErr;

      const user = anonData && anonData.user ? anonData.user : null;
      if (user && localSession && localSession.alias) {
        try {
          await client.auth.updateUser({ data: { alias: localSession.alias } });
        } catch (_) {
          // No bloquear si falla la actualización de metadata
        }
      }
      return user;
    })();

    try {
      return await sessionRecoveryPromise;
    } finally {
      sessionRecoveryPromise = null;
    }
  }

  async function ensureSession({ forceRefresh = false } = {}) {
    const localSession = Storage.loadSession();

    if (!client) {
      connectionStatus = 'offline';
      return clone(localSession);
    }

    try {
      let authUser = null;

      if (forceRefresh) {
        authUser = await recoverSupabaseSession(localSession);
      } else {
        const { data: sessionData, error: sessionErr } = await client.auth.getSession();
        if (sessionErr) throw sessionErr;

        const supaSession = sessionData ? sessionData.session : null;
        const expiresAtMs =
          supaSession && typeof supaSession.expires_at === 'number'
            ? supaSession.expires_at * 1000
            : 0;
        const isExpiringSoon = !supaSession || !expiresAtMs || expiresAtMs <= Date.now() + 60000;

        if (!supaSession || !supaSession.user || isExpiringSoon) {
          authUser = await recoverSupabaseSession(localSession);
        } else {
          authUser = supaSession.user;
        }
      }

      if (authUser && authUser.id) {
        localSession.userId = authUser.id;
        if (!localSession.alias && authUser.user_metadata && authUser.user_metadata.alias) {
          localSession.alias = String(authUser.user_metadata.alias).trim().slice(0, 20);
        }
        Storage.saveSession(localSession);
      }

      connectionStatus = 'online';
      return clone(localSession);
    } catch (err) {
      if (isNetworkError(err)) {
        connectionStatus = 'offline';
        return clone(localSession);
      }
      console.warn('Error iniciando sesión anónima en Supabase:', err);
      connectionStatus = 'offline';
      return clone(localSession);
    }
  }

  async function withJwtRetry(operation) {
    let session = await ensureSession();
    try {
      return await operation(session);
    } catch (err) {
      if (client && navigator.onLine && isJwtError(err)) {
        session = await ensureSession({ forceRefresh: true });
        return await operation(session);
      }
      throw err;
    }
  }

  async function setAlias(rawAlias) {
    const alias = String(rawAlias || '').trim().slice(0, 20);
    if (!alias) {
      throw new Error('Ingresá un alias válido.');
    }

    const session = await ensureSession();
    session.alias = alias;
    Storage.saveSession(session);

    // Actualizar caché local
    const store = Storage.loadStore();
    store.bubble_members.forEach((m) => {
      if (m.user_id === session.userId) m.alias = alias;
    });
    Storage.saveStore(store);

    if (client && connectionStatus === 'online') {
      try {
        await client.auth.updateUser({ data: { alias } });
        await client
          .from('bubble_members')
          .update({ alias })
          .eq('user_id', session.userId);
      } catch (err) {
        if (isNetworkError(err)) {
          connectionStatus = 'offline';
        } else {
          console.warn('No se pudo sincronizar el alias en Supabase:', err);
        }
      }
    }

    return clone(session);
  }

  // =========================================================================
  // SINCRONIZACIÓN DE DATOS + CACHÉ OFFLINE
  // =========================================================================

  async function syncFromSupabase() {
    if (!client) {
      connectionStatus = 'offline';
      return Storage.loadStore();
    }

    try {
      return await withJwtRetry(async (session) => {
        if (connectionStatus === 'offline') {
          return Storage.loadStore();
        }

        const { data: myMemberships, error: memErr } = await client
          .from('bubble_members')
          .select('bubble_id')
          .eq('user_id', session.userId);

        if (memErr) throw memErr;

        const bubbleIds = (myMemberships || []).map((m) => m.bubble_id);
        if (bubbleIds.length === 0) {
          const emptyStore = { bubbles: [], bubble_members: [], vehicles: [] };
          Storage.saveStore(emptyStore);
          connectionStatus = 'online';
          return emptyStore;
        }

        const [bubblesRes, membersRes, vehiclesRes] = await Promise.all([
          client.from('bubbles').select('*').in('id', bubbleIds).order('created_at', { ascending: true }),
          client.from('bubble_members').select('*').in('bubble_id', bubbleIds).order('joined_at', { ascending: true }),
          client.from('vehicles').select('*').in('bubble_id', bubbleIds).order('created_at', { ascending: true }),
        ]);

        if (bubblesRes.error) throw bubblesRes.error;
        if (membersRes.error) throw membersRes.error;
        if (vehiclesRes.error) throw vehiclesRes.error;

        const freshStore = {
          bubbles: (bubblesRes.data || []).map(normalizeBubble),
          bubble_members: (membersRes.data || []).map(normalizeMember),
          vehicles: (vehiclesRes.data || []).map(normalizeVehicle),
        };

        Storage.saveStore(freshStore);
        connectionStatus = 'online';
        return freshStore;
      });
    } catch (err) {
      if (isNetworkError(err)) {
        connectionStatus = 'offline';
        return Storage.loadStore();
      }
      console.warn('Error sincronizando con Supabase (usando caché offline):', err);
      connectionStatus = 'offline';
      return Storage.loadStore();
    }
  }

  function buildBubbleListFromStore(session, store) {
    const memberBubbleIds = new Set(
      store.bubble_members
        .filter((m) => m.user_id === session.userId)
        .map((m) => m.bubble_id)
    );

    return store.bubbles
      .filter((b) => memberBubbleIds.has(b.id))
      .map((b) => {
        const vehicles = store.vehicles
          .filter((v) => v.bubble_id === b.id)
          .sort((a, bItem) => (a.created_at || 0) - (bItem.created_at || 0));
        const members = store.bubble_members
          .filter((m) => m.bubble_id === b.id)
          .sort((a, bItem) => (a.joined_at || 0) - (bItem.joined_at || 0));
        const parkedCount = vehicles.filter(
          (v) => typeof v.lat === 'number' && typeof v.lng === 'number'
        ).length;
        return {
          ...b,
          isCreator: b.created_by === session.userId,
          members,
          vehicles,
          vehicleCount: vehicles.length,
          memberCount: members.length,
          parkedCount,
        };
      });
  }

  function buildBubbleContextFromStore(session, store, bubbleId) {
    const myBubbleIds = new Set(
      store.bubble_members
        .filter((m) => m.user_id === session.userId)
        .map((m) => m.bubble_id)
    );

    const myBubbles = store.bubbles.filter((b) => myBubbleIds.has(b.id));
    if (myBubbles.length === 0) {
      session.activeBubbleId = null;
      Storage.saveSession(session);
      return null;
    }

    const targetId = bubbleId || session.activeBubbleId;
    const bubble = myBubbles.find((b) => b.id === targetId) || myBubbles[0];

    if (session.activeBubbleId !== bubble.id) {
      session.activeBubbleId = bubble.id;
      Storage.saveSession(session);
    }

    const members = store.bubble_members.filter((m) => m.bubble_id === bubble.id);
    const vehicles = store.vehicles
      .filter((v) => v.bubble_id === bubble.id)
      .sort((a, b) => (a.created_at || 0) - (b.created_at || 0));

    let activeVehicleId = session.activeVehicleByBubble[bubble.id];
    if (!vehicles.some((v) => v.id === activeVehicleId)) {
      activeVehicleId = vehicles[0] ? vehicles[0].id : null;
      if (activeVehicleId) {
        session.activeVehicleByBubble[bubble.id] = activeVehicleId;
        Storage.saveSession(session);
      }
    }

    const activeVehicle = vehicles.find((v) => v.id === activeVehicleId) || null;

    return clone({
      session,
      bubble,
      members,
      vehicles,
      activeVehicle,
    });
  }

  async function listMyBubbles() {
    const session = await ensureSession();
    const store = await syncFromSupabase();
    return clone(buildBubbleListFromStore(session, store));
  }

  async function getBubbleContext(bubbleId) {
    const session = await ensureSession();
    const store = await syncFromSupabase();
    return buildBubbleContextFromStore(session, store, bubbleId);
  }

  async function setActiveBubble(bubbleId) {
    const session = Storage.loadSession();
    session.activeBubbleId = bubbleId;
    Storage.saveSession(session);
    return getBubbleContext(bubbleId);
  }

  async function setActiveVehicle(bubbleId, vehicleId) {
    const session = Storage.loadSession();
    session.activeVehicleByBubble[bubbleId] = vehicleId;
    Storage.saveSession(session);
    const store = Storage.loadStore();
    return buildBubbleContextFromStore(session, store, bubbleId);
  }

  // =========================================================================
  // MUTACIONES EN SUPABASE
  // =========================================================================

  function requireOnline() {
    if (!configured) {
      connectionStatus = 'offline';
      throw new Error(
        'Falta configurar Supabase en config.js. Revisá el README para completar la configuración.'
      );
    }
    if (!client || !navigator.onLine) {
      connectionStatus = 'offline';
      throw new Error('Sin conexión a internet. Reconectate para guardar cambios en la nube.');
    }
  }

  async function createBubble({ name, initialVehicleName = 'Auto Principal' }) {
    const trimmedName = String(name || '').trim().slice(0, 26);
    if (!trimmedName) {
      throw new Error('Ingresá un nombre para la burbuja.');
    }

    requireOnline();
    const vehicleName = String(initialVehicleName || '').trim().slice(0, 24) || 'Auto Principal';

    return withJwtRetry(async (session) => {
      if (!session.alias) {
        throw new Error('Primero definí tu alias.');
      }

      // Reintentar código corto en caso improbable de colisión de unicidad
      let bubbleRow = null;
      for (let attempt = 0; attempt < 5; attempt += 1) {
        const inviteCode = Storage.generateInviteCode();
        const { data, error } = await client
          .from('bubbles')
          .insert({
            name: trimmedName,
            invite_code: inviteCode,
            created_by: session.userId,
          })
          .select('*')
          .single();

        if (!error) {
          bubbleRow = data;
          break;
        }
        if (error.code !== '23505') {
          throw error;
        }
      }

      if (!bubbleRow) {
        throw new Error('No se pudo generar un código único para la burbuja. Probá de nuevo.');
      }

      const { error: memberErr } = await client.from('bubble_members').insert({
        bubble_id: bubbleRow.id,
        user_id: session.userId,
        alias: session.alias,
      });
      if (memberErr) {
        throw memberErr;
      }

      const { data: vehicleRow, error: vehicleErr } = await client
        .from('vehicles')
        .insert({
          bubble_id: bubbleRow.id,
          name: vehicleName,
        })
        .select('*')
        .single();
      if (vehicleErr) {
        throw vehicleErr;
      }

      session.activeBubbleId = bubbleRow.id;
      session.activeVehicleByBubble[bubbleRow.id] = vehicleRow.id;
      Storage.saveSession(session);

      return getBubbleContext(bubbleRow.id);
    });
  }

  async function joinBubbleByCode(rawCode) {
    const code = Storage.normalizeInviteCode(rawCode);
    if (code.length !== 6) {
      throw new Error('El código de invitación debe tener 6 caracteres.');
    }

    requireOnline();

    return withJwtRetry(async (session) => {
      if (!session.alias) {
        throw new Error('Primero definí tu alias.');
      }

      const store = await syncFromSupabase();
      const myBubbleIds = new Set(
        store.bubble_members
          .filter((m) => m.user_id === session.userId)
          .map((m) => m.bubble_id)
      );
      const existingBubble = store.bubbles.find(
        (b) => myBubbleIds.has(b.id) && Storage.normalizeInviteCode(b.invite_code) === code
      );
      if (existingBubble) {
        throw new Error(`Ya pertenecés a la burbuja "${existingBubble.name}".`);
      }

      const { data: bubbleId, error } = await client.rpc('join_bubble_by_code', {
        p_code: code,
        p_alias: session.alias,
      });

      if (error) {
        throw error;
      }

      session.activeBubbleId = bubbleId;
      Storage.saveSession(session);

      return getBubbleContext(bubbleId);
    });
  }

  async function assertBubbleCreator(bubbleId, session) {
    const store = Storage.loadStore();
    let bubble = store.bubbles.find((b) => b.id === bubbleId);
    if (!bubble) {
      const freshStore = await syncFromSupabase();
      bubble = freshStore.bubbles.find((b) => b.id === bubbleId);
    }
    if (!bubble) {
      throw new Error('No se encontró la burbuja.');
    }
    if (bubble.created_by !== session.userId) {
      throw new Error('Solo el creador de la burbuja puede realizar esta acción.');
    }
    return bubble;
  }

  async function addVehicle(bubbleId, rawName) {
    const name = String(rawName || '').trim().slice(0, 24);
    if (!name) {
      throw new Error('Ingresá un nombre para el vehículo.');
    }

    requireOnline();
    const session = await ensureSession();
    await assertBubbleCreator(bubbleId, session);

    const { data: vehicleRow, error } = await client
      .from('vehicles')
      .insert({
        bubble_id: bubbleId,
        name,
      })
      .select('*')
      .single();

    if (error) {
      throw new Error(error.message || 'No se pudo agregar el vehículo.');
    }

    session.activeVehicleByBubble[bubbleId] = vehicleRow.id;
    Storage.saveSession(session);

    return getBubbleContext(bubbleId);
  }

  async function removeVehicle(bubbleId, vehicleId) {
    requireOnline();
    const session = await ensureSession();
    await assertBubbleCreator(bubbleId, session);

    const store = await syncFromSupabase();
    const bubbleVehicles = store.vehicles.filter((v) => v.bubble_id === bubbleId);
    if (bubbleVehicles.length <= 1) {
      throw new Error('La burbuja debe tener al menos un vehículo.');
    }

    const { data: deletedRows, error } = await client
      .from('vehicles')
      .delete()
      .eq('id', vehicleId)
      .eq('bubble_id', bubbleId)
      .select('id');

    if (error) {
      throw new Error(error.message || 'No se pudo eliminar el vehículo.');
    }

    if (!deletedRows || deletedRows.length === 0) {
      throw new Error('Supabase bloqueó la eliminación del vehículo. Ejecutá supabase_schema.sql en Supabase.');
    }

    if (session.activeVehicleByBubble[bubbleId] === vehicleId) {
      delete session.activeVehicleByBubble[bubbleId];
      Storage.saveSession(session);
    }

    return getBubbleContext(bubbleId);
  }

  async function updateBubble(bubbleId, { name, max_members }) {
    requireOnline();
    const session = await ensureSession();
    await assertBubbleCreator(bubbleId, session);

    const updates = {};
    if (typeof name === 'string') {
      const trimmed = name.trim().slice(0, 26);
      if (!trimmed) {
        throw new Error('Ingresá un nombre válido para la burbuja.');
      }
      updates.name = trimmed;
    }

    if (max_members !== undefined && max_members !== null && max_members !== '') {
      const parsedMax = Number.parseInt(max_members, 10);
      if (!Number.isFinite(parsedMax) || parsedMax < 1 || parsedMax > 50) {
        throw new Error('La cantidad máxima de miembros debe estar entre 1 y 50.');
      }
      const store = Storage.loadStore();
      const currentMembers = store.bubble_members.filter((m) => m.bubble_id === bubbleId).length;
      if (parsedMax < currentMembers) {
        throw new Error(`Ya hay ${currentMembers} miembros en la burbuja. El máximo no puede ser menor.`);
      }
      updates.max_members = parsedMax;
    }

    if (Object.keys(updates).length === 0) {
      return getBubbleContext(bubbleId);
    }

    let { error } = await client
      .from('bubbles')
      .update(updates)
      .eq('id', bubbleId)
      .eq('created_by', session.userId);

    // Compatibilidad si la columna max_members aún no fue agregada en Supabase
    if (error && updates.max_members !== undefined && String(error.message || '').toLowerCase().includes('max_members')) {
      if (updates.name) {
        const retry = await client
          .from('bubbles')
          .update({ name: updates.name })
          .eq('id', bubbleId)
          .eq('created_by', session.userId);
        if (retry.error) {
          throw new Error(retry.error.message || 'No se pudo actualizar la burbuja.');
        }
      }
      throw new Error('Falta actualizar el esquema SQL en Supabase para guardar "max_members" (ejecutá supabase_schema.sql).');
    }

    if (error) {
      throw new Error(error.message || 'No se pudo actualizar la burbuja.');
    }

    return getBubbleContext(bubbleId);
  }

  async function leaveBubble(bubbleId) {
    requireOnline();
    const session = await ensureSession();
    let bubbleDeleted = false;

    // Intentar primero vía RPC segura (elimina la burbuja automáticamente si queda sin miembros)
    const { data: rpcData, error: rpcError } = await client.rpc('leave_bubble', {
      p_bubble_id: bubbleId,
    });

    if (!rpcError) {
      bubbleDeleted = Boolean(rpcData && rpcData.bubble_deleted);
    } else {
      const rpcMissing =
        rpcError.code === 'PGRST202' ||
        rpcError.code === '42883' ||
        String(rpcError.message || '').toLowerCase().includes('leave_bubble');

      if (!rpcMissing) {
        throw new Error(rpcError.message || 'No se pudo salir de la burbuja.');
      }

      // Fallback directo si aún no se creó la RPC, verificando que RLS permita borrar
      const store = await syncFromSupabase();
      const membersBefore = store.bubble_members.filter((m) => m.bubble_id === bubbleId);
      const isSoleMember =
        membersBefore.length === 1 && membersBefore[0].user_id === session.userId;

      const { data: deletedMember, error: delMemberErr } = await client
        .from('bubble_members')
        .delete()
        .eq('bubble_id', bubbleId)
        .eq('user_id', session.userId)
        .select('id');

      if (delMemberErr) {
        throw new Error(delMemberErr.message || 'No se pudo salir de la burbuja.');
      }

      if (!deletedMember || deletedMember.length === 0) {
        throw new Error(
          'Falta actualizar las políticas en Supabase para salir o eliminar burbujas (ejecutá supabase_schema.sql en el SQL Editor).'
        );
      }

      if (isSoleMember) {
        const { data: deletedBubble } = await client
          .from('bubbles')
          .delete()
          .eq('id', bubbleId)
          .select('id');
        bubbleDeleted = Boolean(deletedBubble && deletedBubble.length > 0);
      }
    }

    if (session.activeBubbleId === bubbleId) {
      session.activeBubbleId = null;
    }
    delete session.activeVehicleByBubble[bubbleId];
    Storage.saveSession(session);

    const context = await getBubbleContext();
    return { context, bubbleDeleted };
  }

  async function removeMember(bubbleId, targetUserId) {
    requireOnline();
    const session = await ensureSession();
    await assertBubbleCreator(bubbleId, session);

    if (targetUserId === session.userId) {
      throw new Error('Para salir vos mismo, usá la opción "Salir de la burbuja".');
    }

    const { data: deletedRows, error } = await client
      .from('bubble_members')
      .delete()
      .eq('bubble_id', bubbleId)
      .eq('user_id', targetUserId)
      .select('id');

    if (error) {
      throw new Error(error.message || 'No se pudo quitar al miembro.');
    }

    if (!deletedRows || deletedRows.length === 0) {
      throw new Error(
        'Falta actualizar las políticas en Supabase para quitar miembros (ejecutá supabase_schema.sql en el SQL Editor).'
      );
    }

    return getBubbleContext(bubbleId);
  }

  async function deleteBubble(bubbleId) {
    requireOnline();
    const session = await ensureSession();
    await assertBubbleCreator(bubbleId, session);

    const { data: deletedRows, error } = await client
      .from('bubbles')
      .delete()
      .eq('id', bubbleId)
      .eq('created_by', session.userId)
      .select('id');

    if (error) {
      throw new Error(error.message || 'No se pudo eliminar la burbuja.');
    }

    if (!deletedRows || deletedRows.length === 0) {
      throw new Error(
        'Falta actualizar las políticas en Supabase para eliminar burbujas (ejecutá supabase_schema.sql en el SQL Editor).'
      );
    }

    if (session.activeBubbleId === bubbleId) {
      session.activeBubbleId = null;
    }
    delete session.activeVehicleByBubble[bubbleId];
    Storage.saveSession(session);

    return getBubbleContext();
  }

  async function parkVehicle(vehicleId, { lat, lng, note = '' }) {
    requireOnline();
    const cleanNote = String(note || '').trim().slice(0, 140);

    return withJwtRetry(async (session) => {
      const nowIso = new Date().toISOString();
      const { data, error } = await client
        .from('vehicles')
        .update({
          lat,
          lng,
          note: cleanNote,
          parked_at: nowIso,
          parked_by_id: session.userId,
          parked_by_alias: session.alias || 'Un miembro',
          updated_at: nowIso,
        })
        .eq('id', vehicleId)
        .select('*')
        .single();

      if (error) {
        throw error;
      }

      const normalized = normalizeVehicle(data);
      updateVehicleInCache(normalized);
      return clone(normalized);
    });
  }

  async function updateVehicleNote(vehicleId, note) {
    if (!client || !navigator.onLine) {
      connectionStatus = 'offline';
      return null;
    }

    const cleanNote = String(note || '').trim().slice(0, 140);
    try {
      return await withJwtRetry(async () => {
        const { data, error } = await client
          .from('vehicles')
          .update({
            note: cleanNote,
            updated_at: new Date().toISOString(),
          })
          .eq('id', vehicleId)
          .select('*')
          .single();

        if (error) throw error;

        const normalized = normalizeVehicle(data);
        updateVehicleInCache(normalized);
        return clone(normalized);
      });
    } catch (error) {
      console.warn('No se pudo actualizar la nota:', error);
      return null;
    }
  }

  async function clearVehicleParking(vehicleId) {
    requireOnline();
    return withJwtRetry(async () => {
      const { data, error } = await client
        .from('vehicles')
        .update({
          lat: null,
          lng: null,
          note: '',
          parked_at: null,
          parked_by_id: null,
          parked_by_alias: null,
          updated_at: new Date().toISOString(),
        })
        .eq('id', vehicleId)
        .select('*')
        .single();

      if (error) {
        throw error;
      }

      const normalized = normalizeVehicle(data);
      updateVehicleInCache(normalized);
      return clone(normalized);
    });
  }

  function updateVehicleInCache(vehicle) {
    const store = Storage.loadStore();
    const idx = store.vehicles.findIndex((v) => v.id === vehicle.id);
    if (idx >= 0) {
      store.vehicles[idx] = vehicle;
    } else {
      store.vehicles.push(vehicle);
    }
    Storage.saveStore(store);
  }

  // =========================================================================
  // SUPABASE REALTIME + RECONEXIÓN
  // =========================================================================

  function subscribeToBubble(bubbleId, onUpdate) {
    if (!client || !bubbleId) return () => {};

    const channel = client
      .channel(`bubble-${bubbleId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'bubbles',
          filter: `id=eq.${bubbleId}`,
        },
        () => {
          onUpdate(bubbleId);
        }
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'vehicles',
          filter: `bubble_id=eq.${bubbleId}`,
        },
        () => {
          onUpdate(bubbleId);
        }
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'bubble_members',
          filter: `bubble_id=eq.${bubbleId}`,
        },
        () => {
          onUpdate(bubbleId);
        }
      )
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          connectionStatus = 'online';
        }
      });

    function handleOnline() {
      connectionStatus = 'online';
      onUpdate(bubbleId);
    }

    function handleOffline() {
      connectionStatus = 'offline';
      onUpdate(bubbleId);
    }

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      client.removeChannel(channel);
    };
  }

  return {
    isConfigured,
    getConnectionStatus,
    ensureSession,
    setAlias,
    listMyBubbles,
    getBubbleContext,
    setActiveBubble,
    setActiveVehicle,
    createBubble,
    joinBubbleByCode,
    updateBubble,
    leaveBubble,
    removeMember,
    deleteBubble,
    addVehicle,
    removeVehicle,
    parkVehicle,
    updateVehicleNote,
    clearVehicleParking,
    subscribeToBubble,
  };
})();
