'use strict';

(() => {
  const CONFIG = window.APP_CONFIG || {};
  const DEFAULT_MAP_COORDS =
    Array.isArray(CONFIG.DEFAULT_MAP_COORDS) && CONFIG.DEFAULT_MAP_COORDS.length === 2
      ? CONFIG.DEFAULT_MAP_COORDS
      : [-34.6037, -58.3816];
  const DEFAULT_ZOOM = 14;
  const PARKED_ZOOM = 17;

  const API = window.AppAPI;
  const Storage = window.AppStorage;

  const PREFS_KEY = 'donde_estacione_prefs';

  function loadPrefs() {
    try {
      const raw = localStorage.getItem(PREFS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          return {
            autoCenterOnVehicleSwitch: parsed.autoCenterOnVehicleSwitch !== false,
          };
        }
      }
    } catch (_) {
      // ignore
    }
    return { autoCenterOnVehicleSwitch: true };
  }

  function savePrefs(prefs) {
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
    } catch (_) {
      // ignore
    }
  }

  const state = {
    session: null,
    bubbles: [],
    context: null, // { session, bubble, members, vehicles, activeVehicle }
    pendingInviteCode: '',
    unsubscribeBubble: null,
    prefs: loadPrefs(),
    ui: {
      isPickingOnMap: false,
      carMenuOpen: false,
      confirmClearOpen: false,
      confirmActionOpen: false,
      confirmActionCallback: null,
      bubbleMenuOpen: false,
      membersMenuOpen: false,
      profileModalOpen: false,
      expandedManagedBubbleId: null,
      addVehicleModalOpen: false,
      bubbleActionModalMode: null, // 'create' | 'join' | null
    },
  };

  let map = null;
  const vehicleMarkers = new Map(); // vehicleId -> L.Marker
  let userMarker = null;
  let toastTimeout = null;
  const pendingSubmits = new Set();

  async function withSubmitLock(lockKey, formEl, loadingText, action) {
    if (pendingSubmits.has(lockKey)) return;
    pendingSubmits.add(lockKey);
    const submitBtn = formEl ? formEl.querySelector('button[type="submit"]') : null;
    const originalText = submitBtn ? submitBtn.textContent : '';
    if (submitBtn) {
      submitBtn.disabled = true;
      if (loadingText) submitBtn.textContent = loadingText;
    }
    try {
      await action();
    } finally {
      pendingSubmits.delete(lockKey);
      if (submitBtn) {
        submitBtn.disabled = false;
        if (loadingText) submitBtn.textContent = originalText;
      }
    }
  }

  const els = {
    mapContainer: document.getElementById('map'),
    topBar: document.getElementById('top-bar'),
    vehicleBar: document.getElementById('vehicle-bar'),
    vehicleChips: document.getElementById('vehicle-chips'),
    btnQuickAddVehicle: document.getElementById('btn-quick-add-vehicle'),
    mapControls: document.getElementById('map-controls'),
    bottomSheet: document.getElementById('bottom-sheet'),

    // Top bar: Bubble modal (3 dots)
    btnBubbleMenu: document.getElementById('btn-bubble-menu'),
    bubbleMenuBackdrop: document.getElementById('bubble-menu-backdrop'),
    btnCloseBubbleMenu: document.getElementById('btn-close-bubble-menu'),
    activeInviteCode: document.getElementById('active-invite-code'),
    btnCopyInvite: document.getElementById('btn-copy-invite'),
    btnShareInvite: document.getElementById('btn-share-invite'),
    bubbleList: document.getElementById('bubble-list'),
    btnOpenAddVehicle: document.getElementById('btn-open-add-vehicle'),
    btnOpenNewBubble: document.getElementById('btn-open-new-bubble'),
    btnOpenJoinBubble: document.getElementById('btn-open-join-bubble'),

    // Top bar: Center bubble name & members dropdown
    btnMembersMenu: document.getElementById('btn-members-menu'),
    activeBubbleName: document.getElementById('active-bubble-name'),
    membersDropdown: document.getElementById('members-dropdown'),
    bubbleMembersList: document.getElementById('bubble-members-list'),

    // Top bar: Profile icon & Management modal
    btnProfileMenu: document.getElementById('btn-profile-menu'),
    profileAvatar: document.getElementById('profile-avatar'),
    profileModalBackdrop: document.getElementById('profile-modal-backdrop'),
    btnCloseProfileModal: document.getElementById('btn-close-profile-modal'),
    profileModalAvatar: document.getElementById('profile-modal-avatar'),
    profileModalTitle: document.getElementById('profile-modal-title'),
    profileModalSubtitle: document.getElementById('profile-modal-subtitle'),
    formEditAlias: document.getElementById('form-edit-alias'),
    inputEditAlias: document.getElementById('input-edit-alias'),
    manageActiveBubbleName: document.getElementById('manage-active-bubble-name'),
    manageActiveBubbleMeta: document.getElementById('manage-active-bubble-meta'),
    btnLeaveActiveBubble: document.getElementById('btn-leave-active-bubble'),
    managedBubblesList: document.getElementById('managed-bubbles-list'),
    toggleAutoCenter: document.getElementById('toggle-auto-center'),
    syncStatusDot: document.getElementById('sync-status-dot'),
    syncStatusText: document.getElementById('sync-status-text'),
    btnManualSync: document.getElementById('btn-manual-sync'),

    // Generic confirm modal
    confirmActionBackdrop: document.getElementById('confirm-action-backdrop'),
    confirmActionTitle: document.getElementById('confirm-action-title'),
    confirmActionDesc: document.getElementById('confirm-action-desc'),
    btnCancelAction: document.getElementById('btn-cancel-action'),
    btnConfirmAction: document.getElementById('btn-confirm-action'),

    // Picking & map controls
    pickBanner: document.getElementById('pick-banner'),
    pickBannerLabel: document.getElementById('pick-banner-label'),
    btnCancelPick: document.getElementById('btn-cancel-pick'),
    btnCenterCar: document.getElementById('btn-center-car'),
    btnLocate: document.getElementById('btn-locate'),

    // Bottom sheet
    viewEmpty: document.getElementById('view-empty'),
    viewParked: document.getElementById('view-parked'),
    emptyContextText: document.getElementById('empty-context-text'),
    inputNoteInitial: document.getElementById('input-note-initial'),
    btnParkHere: document.getElementById('btn-park-here'),
    btnParkLabel: document.getElementById('btn-park-label'),
    btnPickMap: document.getElementById('btn-pick-map'),
    parkedVehicleBadge: document.getElementById('parked-vehicle-badge'),
    parkedByText: document.getElementById('parked-by-text'),
    parkedDatetime: document.getElementById('parked-datetime'),
    parkedRelative: document.getElementById('parked-relative'),
    btnToggleCarMenu: document.getElementById('btn-toggle-car-menu'),
    parkedNotePreview: document.getElementById('parked-note-preview'),
    parkedNotePreviewText: document.getElementById('parked-note-preview-text'),
    parkedActionsDrawer: document.getElementById('parked-actions-drawer'),
    formNoteSaved: document.getElementById('form-note-saved'),
    inputNoteSaved: document.getElementById('input-note-saved'),
    btnSaveNote: document.getElementById('btn-save-note'),
    btnGoogleMaps: document.getElementById('btn-google-maps'),
    btnWalkLabel: document.getElementById('btn-walk-label'),
    btnRelocate: document.getElementById('btn-relocate'),
    btnClear: document.getElementById('btn-clear'),

    // Onboarding
    onboardingOverlay: document.getElementById('onboarding-overlay'),
    onboardingInviteBanner: document.getElementById('onboarding-invite-banner'),
    onboardingInviteCodePreview: document.getElementById('onboarding-invite-code-preview'),
    formOnboardingAlias: document.getElementById('form-onboarding-alias'),
    inputOnboardingAlias: document.getElementById('input-onboarding-alias'),
    onboardingStepBubble: document.getElementById('onboarding-step-bubble'),
    onboardingAliasDisplay: document.getElementById('onboarding-alias-display'),
    btnChangeOnboardingAlias: document.getElementById('btn-change-onboarding-alias'),
    tabCreateBubble: document.getElementById('tab-create-bubble'),
    tabJoinBubble: document.getElementById('tab-join-bubble'),
    formOnboardingCreate: document.getElementById('form-onboarding-create'),
    inputOnboardBubbleName: document.getElementById('input-onboard-bubble-name'),
    inputOnboardVehicleName: document.getElementById('input-onboard-vehicle-name'),
    formOnboardingJoin: document.getElementById('form-onboarding-join'),
    inputOnboardJoinCode: document.getElementById('input-onboard-join-code'),
    onboardingError: document.getElementById('onboarding-error'),

    // Modals
    addVehicleBackdrop: document.getElementById('add-vehicle-backdrop'),
    formAddVehicle: document.getElementById('form-add-vehicle'),
    inputNewVehicleName: document.getElementById('input-new-vehicle-name'),
    btnCancelAddVehicle: document.getElementById('btn-cancel-add-vehicle'),

    bubbleActionBackdrop: document.getElementById('bubble-action-backdrop'),
    bubbleActionTitle: document.getElementById('bubble-action-title'),
    formModalCreateBubble: document.getElementById('form-modal-create-bubble'),
    inputModalBubbleName: document.getElementById('input-modal-bubble-name'),
    inputModalVehicleName: document.getElementById('input-modal-vehicle-name'),
    modalCreateError: document.getElementById('modal-create-error'),
    formModalJoinBubble: document.getElementById('form-modal-join-bubble'),
    inputModalJoinCode: document.getElementById('input-modal-join-code'),
    modalJoinError: document.getElementById('modal-join-error'),

    confirmClearBackdrop: document.getElementById('confirm-clear-backdrop'),
    confirmClearTitle: document.getElementById('confirm-clear-title'),
    confirmClearDesc: document.getElementById('confirm-clear-desc'),
    btnCancelClear: document.getElementById('btn-cancel-clear'),
    btnConfirmClear: document.getElementById('btn-confirm-clear'),

    toast: document.getElementById('toast'),
  };

  // =========================================================================
  // INICIALIZACIÓN
  // =========================================================================

  async function init() {
    registerServiceWorker();
    initMap();
    initMobileKeyboardSupport();
    bindEvents();

    const params = new URLSearchParams(window.location.search);
    const joinParam = Storage.normalizeInviteCode(params.get('join'));
    if (joinParam.length === 6) {
      state.pendingInviteCode = joinParam;
    }

    state.session = await API.ensureSession();
    await refreshAppData({ animateMap: false });

    // Si vino con ?join=CODIGO y ya tiene alias, intentar unirse automáticamente
    if (state.pendingInviteCode && state.session.alias) {
      await tryAutoJoinFromUrl();
    }

    setInterval(updateRelativeTime, 30000);
  }

  function registerServiceWorker() {
    if ('serviceWorker' in navigator && window.isSecureContext) {
      window.addEventListener('load', () => {
        navigator.serviceWorker.register('./service-worker.js').catch((err) => {
          console.warn('No se pudo registrar el Service Worker:', err);
        });
      });
    }
  }

  function initMap() {
    map = L.map('map', {
      center: DEFAULT_MAP_COORDS,
      zoom: DEFAULT_ZOOM,
      zoomControl: true,
    });

    L.maplibreGL({
      style: 'https://tiles.openfreemap.org/styles/positron',
      attribution: '© OpenFreeMap © OpenStreetMap',
    }).addTo(map);

    map.on('click', async (event) => {
      if (state.ui.isPickingOnMap && state.context && state.context.activeVehicle) {
        const { lat, lng } = event.latlng;
        const vehicle = state.context.activeVehicle;
        const isParked = isVehicleParked(vehicle);
        const note = isParked
          ? els.inputNoteSaved.value.trim()
          : els.inputNoteInitial.value.trim();

        setPickingMode(false);
        const saved = await saveVehicleParking(lat, lng, note);
        if (saved) {
          showToast(`${state.session.alias} guardó ${vehicle.name} en el mapa`);
        }
        return;
      }

      if (state.ui.carMenuOpen) {
        setCarMenuOpen(false);
      }
    });
  }

  function initMobileKeyboardSupport() {
    const root = document.documentElement;
    const vv = window.visualViewport;

    function syncVisualViewport() {
      if (!vv) return;
      const height = Math.round(vv.height);
      const offset = Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop));
      root.style.setProperty('--app-height', `${height}px`);
      root.style.setProperty('--keyboard-offset', `${offset}px`);

      const isKeyboardLikelyOpen = offset > 80 || window.innerHeight - height > 120;
      document.body.classList.toggle('keyboard-open', isKeyboardLikelyOpen);

      if (map) {
        map.invalidateSize({ animate: false });
      }
    }

    if (vv) {
      vv.addEventListener('resize', syncVisualViewport);
      vv.addEventListener('scroll', syncVisualViewport);
      syncVisualViewport();
    }

    [els.inputNoteInitial, els.inputNoteSaved].forEach((input) => {
      input.addEventListener('focus', () => {
        document.body.classList.add('keyboard-open');
        setTimeout(() => {
          syncVisualViewport();
          input.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }, 220);
      });

      input.addEventListener('blur', () => {
        setTimeout(() => {
          const active = document.activeElement;
          if (active !== els.inputNoteInitial && active !== els.inputNoteSaved) {
            document.body.classList.remove('keyboard-open');
            root.style.setProperty('--keyboard-offset', '0px');
            if (vv) syncVisualViewport();
          }
        }, 120);
      });
    });
  }

  // =========================================================================
  // SINCRONIZACIÓN DE DATOS Y SUBSCRIPCIÓN
  // =========================================================================

  async function refreshAppData({ animateMap = true, centerOnActive = true } = {}) {
    state.session = await API.ensureSession();
    state.bubbles = await API.listMyBubbles();
    state.context = state.session.alias ? await API.getBubbleContext() : null;

    setupBubbleSubscription();
    renderApp({ animateMap, centerOnActive });
  }

  function setupBubbleSubscription() {
    if (state.unsubscribeBubble) {
      state.unsubscribeBubble();
      state.unsubscribeBubble = null;
    }
    if (state.context && state.context.bubble) {
      state.unsubscribeBubble = API.subscribeToBubble(state.context.bubble.id, async () => {
        await refreshAppData({ animateMap: false, centerOnActive: false });
      });
    }
  }

  async function tryAutoJoinFromUrl() {
    const code = state.pendingInviteCode;
    if (!code) return;
    try {
      state.context = await API.joinBubbleByCode(code);
      state.pendingInviteCode = '';
      clearJoinParamFromUrl();
      await refreshAppData({ animateMap: true });
      showToast(`Te uniste a la burbuja ${state.context.bubble.name}`);
    } catch (err) {
      // Abrir modal de unión con el código precargado para mostrar el aviso
      openBubbleActionModal('join', code);
      els.modalJoinError.textContent = err.message;
      els.modalJoinError.classList.remove('hidden');
      state.pendingInviteCode = '';
      clearJoinParamFromUrl();
    }
  }

  function clearJoinParamFromUrl() {
    try {
      const url = new URL(window.location.href);
      if (url.searchParams.has('join')) {
        url.searchParams.delete('join');
        window.history.replaceState({}, '', url.toString());
      }
    } catch (_) {
      // Ignorar si el navegador restringe replaceState
    }
  }

  // =========================================================================
  // RENDERIZADO PRINCIPAL Y ONBOARDING
  // =========================================================================

  function renderApp({ animateMap = false, centerOnActive = true } = {}) {
    const hasAlias = Boolean(state.session && state.session.alias);
    const hasBubble = Boolean(state.context && state.context.bubble);

    if (!hasAlias || !hasBubble) {
      showOnboarding();
      els.topBar.classList.add('hidden');
      els.vehicleBar.classList.add('hidden');
      els.mapControls.classList.add('hidden');
      els.bottomSheet.classList.add('hidden');
      document.body.classList.remove('has-vehicle-bar');
      clearAllVehicleMarkers();
      return;
    }

    hideOnboarding();
    els.topBar.classList.remove('hidden');
    els.mapControls.classList.remove('hidden');
    els.bottomSheet.classList.remove('hidden');

    renderTopBar();
    renderVehicleBar();
    renderBottomSheet();
    syncMapMarkers({ animate: animateMap, centerOnActive });
  }

  function showOnboarding() {
    els.onboardingOverlay.classList.remove('hidden');
    els.onboardingError.classList.add('hidden');

    const hasAlias = Boolean(state.session && state.session.alias);
    const hasPendingCode = Boolean(state.pendingInviteCode);

    els.onboardingInviteBanner.classList.toggle('hidden', !hasPendingCode);
    if (hasPendingCode) {
      els.onboardingInviteCodePreview.textContent = state.pendingInviteCode;
      els.inputOnboardJoinCode.value = state.pendingInviteCode;
    }

    if (!hasAlias) {
      els.formOnboardingAlias.classList.remove('hidden');
      els.onboardingStepBubble.classList.add('hidden');
      setTimeout(() => els.inputOnboardingAlias.focus(), 60);
    } else {
      els.formOnboardingAlias.classList.add('hidden');
      els.onboardingStepBubble.classList.remove('hidden');
      els.onboardingAliasDisplay.textContent = state.session.alias;
      setOnboardingBubbleTab(hasPendingCode ? 'join' : 'create');
    }
  }

  function hideOnboarding() {
    els.onboardingOverlay.classList.add('hidden');
  }

  function setOnboardingBubbleTab(tab) {
    const isCreate = tab === 'create';
    els.tabCreateBubble.classList.toggle('active', isCreate);
    els.tabCreateBubble.setAttribute('aria-selected', String(isCreate));
    els.tabJoinBubble.classList.toggle('active', !isCreate);
    els.tabJoinBubble.setAttribute('aria-selected', String(!isCreate));

    els.formOnboardingCreate.classList.toggle('hidden', !isCreate);
    els.formOnboardingJoin.classList.toggle('hidden', isCreate);
    els.onboardingError.classList.add('hidden');

    setTimeout(() => {
      if (isCreate) els.inputOnboardBubbleName.focus();
      else els.inputOnboardJoinCode.focus();
    }, 40);
  }

  function isBubbleCreator(bubble) {
    return Boolean(bubble && state.session && bubble.created_by === state.session.userId);
  }

  function isCurrentBubbleCreator() {
    return Boolean(state.context && isBubbleCreator(state.context.bubble));
  }

  function renderTopBar() {
    const { bubble, members } = state.context;
    const isCreator = isBubbleCreator(bubble);

    els.activeBubbleName.textContent = bubble.name;
    els.activeInviteCode.textContent = bubble.invite_code;
    els.btnOpenAddVehicle.classList.toggle('hidden', !isCreator);

    const initials = getInitials(state.session.alias);
    els.profileAvatar.textContent = initials;
    els.profileModalAvatar.textContent = initials;
    els.profileModalTitle.textContent = state.session.alias || 'Mi perfil';
    els.inputEditAlias.value = state.session.alias;

    // Lista de burbujas en el modal de 3 puntitos
    els.bubbleList.innerHTML = '';
    state.bubbles.forEach((b) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `dropdown-option${b.id === bubble.id ? ' active' : ''}`;
      btn.setAttribute('role', 'menuitemradio');
      btn.setAttribute('aria-checked', String(b.id === bubble.id));

      const left = document.createElement('span');
      left.className = 'dropdown-option-text';

      const nameSpan = document.createElement('span');
      nameSpan.className = 'dropdown-option-name';
      nameSpan.textContent = b.name;

      const subSpan = document.createElement('span');
      subSpan.className = 'dropdown-option-sub';
      const vehiclesLabel = `${b.vehicleCount} ${b.vehicleCount === 1 ? 'auto' : 'autos'}`;
      subSpan.textContent = b.parkedCount > 0
        ? `${vehiclesLabel} · ${b.parkedCount} estacionado${b.parkedCount > 1 ? 's' : ''}`
        : `${vehiclesLabel} · Sin ubicar`;

      left.appendChild(nameSpan);
      left.appendChild(subSpan);

      const dot = document.createElement('span');
      dot.className = `status-dot${b.parkedCount > 0 ? '' : ' empty'}`;

      btn.appendChild(left);
      btn.appendChild(dot);

      btn.addEventListener('click', () => handleSwitchBubble(b.id));
      els.bubbleList.appendChild(btn);
    });

    // Menú central: únicamente los miembros de la burbuja activa
    els.bubbleMembersList.innerHTML = '';
    members.forEach((m) => {
      const row = document.createElement('div');
      row.className = 'member-row';

      const avatar = document.createElement('span');
      avatar.className = 'member-avatar';
      avatar.textContent = getInitials(m.alias);

      const name = document.createElement('span');
      name.textContent = m.alias;

      row.appendChild(avatar);
      row.appendChild(name);

      if (m.user_id === state.session.userId) {
        const you = document.createElement('span');
        you.className = 'member-you-tag';
        you.textContent = 'Vos';
        row.appendChild(you);
      }

      els.bubbleMembersList.appendChild(row);
    });

    renderProfileModal();
  }

  function renderProfileModal() {
    if (!state.context || !state.context.bubble) return;
    const { bubble, members } = state.context;
    const isCreator = isBubbleCreator(bubble);

    // Estado de sincronización y preferencias
    const isConfigured = typeof API.isConfigured === 'function' ? API.isConfigured() : true;
    const isOnline = isConfigured && API.getConnectionStatus() === 'online';
    if (els.syncStatusDot && els.syncStatusText) {
      els.syncStatusDot.classList.toggle('offline', !isOnline);
      if (!isConfigured) {
        els.syncStatusText.textContent = 'Sin configurar · Revisá config.js';
      } else {
        els.syncStatusText.textContent = isOnline
          ? 'En vivo · Supabase Realtime'
          : 'Sin señal · Caché offline';
      }
    }
    if (els.toggleAutoCenter) {
      els.toggleAutoCenter.checked = state.prefs.autoCenterOnVehicleSwitch;
    }

    // Burbuja actual
    els.manageActiveBubbleName.textContent = bubble.name;
    els.manageActiveBubbleMeta.textContent = `${isCreator ? 'Creador' : 'Miembro'} · ${members.length}/${bubble.max_members || 10} miembros`;

    // Sección "Tus burbujas" (creadas por el usuario)
    const ownedBubbles = state.bubbles.filter((b) => b.isCreator);
    els.managedBubblesList.innerHTML = '';

    if (ownedBubbles.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'managed-empty';
      empty.textContent = 'Todavía no creaste ninguna burbuja.';
      els.managedBubblesList.appendChild(empty);
      return;
    }

    ownedBubbles.forEach((b) => {
      const isExpanded = state.ui.expandedManagedBubbleId === b.id;
      const card = document.createElement('div');
      card.className = `managed-bubble-card${isExpanded ? ' expanded' : ''}`;

      // Cabecera desplegable de la burbuja
      const summaryBtn = document.createElement('button');
      summaryBtn.type = 'button';
      summaryBtn.className = 'managed-bubble-summary';
      summaryBtn.setAttribute('aria-expanded', String(isExpanded));

      const summaryText = document.createElement('span');
      summaryText.className = 'managed-bubble-summary-text';

      const titleSpan = document.createElement('span');
      titleSpan.className = 'managed-bubble-title';
      titleSpan.textContent = b.name;

      const subSpan = document.createElement('span');
      subSpan.className = 'managed-bubble-sub';
      subSpan.textContent = `${b.memberCount}/${b.max_members || 10} miembros · ${b.vehicleCount} ${b.vehicleCount === 1 ? 'vehículo' : 'vehículos'} · ${b.invite_code}`;

      summaryText.appendChild(titleSpan);
      summaryText.appendChild(subSpan);

      const chevron = document.createElement('span');
      chevron.className = 'managed-bubble-chevron';
      chevron.innerHTML =
        '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6" /></svg>';

      summaryBtn.appendChild(summaryText);
      summaryBtn.appendChild(chevron);
      summaryBtn.addEventListener('click', () => {
        state.ui.expandedManagedBubbleId = isExpanded ? null : b.id;
        renderProfileModal();
      });

      card.appendChild(summaryBtn);

      if (isExpanded) {
        const details = document.createElement('div');
        details.className = 'managed-bubble-details';

        // Formulario: Nombre y Máximo de miembros
        const settingsForm = document.createElement('form');
        settingsForm.className = 'managed-subsection';

        const grid = document.createElement('div');
        grid.className = 'managed-form-grid';

        const nameField = document.createElement('div');
        nameField.className = 'managed-field';
        const nameLabel = document.createElement('label');
        nameLabel.textContent = 'Nombre de la burbuja';
        const nameInput = document.createElement('input');
        nameInput.type = 'text';
        nameInput.className = 'managed-input';
        nameInput.maxLength = 26;
        nameInput.value = b.name;
        nameInput.required = true;
        nameField.appendChild(nameLabel);
        nameField.appendChild(nameInput);

        const maxField = document.createElement('div');
        maxField.className = 'managed-field';
        const maxLabel = document.createElement('label');
        maxLabel.textContent = 'Máx. miembros';
        const maxInput = document.createElement('input');
        maxInput.type = 'number';
        maxInput.className = 'managed-input';
        maxInput.min = String(Math.max(1, b.memberCount));
        maxInput.max = '50';
        maxInput.value = String(b.max_members || 10);
        maxInput.required = true;
        maxField.appendChild(maxLabel);
        maxField.appendChild(maxInput);

        grid.appendChild(nameField);
        grid.appendChild(maxField);

        const saveBtn = document.createElement('button');
        saveBtn.type = 'submit';
        saveBtn.className = 'btn-mini btn-mini-primary';
        saveBtn.textContent = 'Guardar cambios';

        settingsForm.appendChild(grid);
        settingsForm.appendChild(saveBtn);
        settingsForm.addEventListener('submit', async (ev) => {
          ev.preventDefault();
          try {
            await API.updateBubble(b.id, {
              name: nameInput.value,
              max_members: maxInput.value,
            });
            await refreshAppData({ animateMap: false, centerOnActive: false });
            showToast('Burbuja actualizada');
          } catch (err) {
            showToast(err.message || 'No se pudo actualizar la burbuja.');
          }
        });
        details.appendChild(settingsForm);

        // Subsección: Miembros
        const membersSection = document.createElement('div');
        membersSection.className = 'managed-subsection';
        const membersTitle = document.createElement('span');
        membersTitle.className = 'managed-subtitle';
        membersTitle.textContent = `Miembros (${b.members.length}/${b.max_members || 10})`;
        membersSection.appendChild(membersTitle);

        const membersList = document.createElement('div');
        membersList.className = 'managed-item-list';
        b.members.forEach((m) => {
          const row = document.createElement('div');
          row.className = 'managed-item-row';

          const left = document.createElement('span');
          left.className = 'managed-item-left';

          const av = document.createElement('span');
          av.className = 'member-avatar';
          av.textContent = getInitials(m.alias);

          const nm = document.createElement('span');
          nm.className = 'managed-item-name';
          nm.textContent = m.alias;

          left.appendChild(av);
          left.appendChild(nm);
          row.appendChild(left);

          if (m.user_id === state.session.userId) {
            const tag = document.createElement('span');
            tag.className = 'member-you-tag';
            tag.textContent = 'Vos';
            row.appendChild(tag);
          } else {
            const kickBtn = document.createElement('button');
            kickBtn.type = 'button';
            kickBtn.className = 'btn-mini btn-mini-danger';
            kickBtn.textContent = 'Quitar';
            kickBtn.addEventListener('click', () => {
              openConfirmAction({
                title: `¿Quitar a "${m.alias}"?`,
                desc: `${m.alias} dejará de ver los vehículos de "${b.name}".`,
                confirmLabel: 'Quitar',
                onConfirm: async () => {
                  try {
                    await API.removeMember(b.id, m.user_id);
                    await refreshAppData({ animateMap: false, centerOnActive: false });
                    showToast(`${m.alias} fue quitado de "${b.name}"`);
                  } catch (err) {
                    showToast(err.message || 'No se pudo quitar al miembro.');
                  }
                },
              });
            });
            row.appendChild(kickBtn);
          }

          membersList.appendChild(row);
        });
        membersSection.appendChild(membersList);
        details.appendChild(membersSection);

        // Subsección: Vehículos (agregar y quitar, solo creador)
        const vehiclesSection = document.createElement('div');
        vehiclesSection.className = 'managed-subsection';
        const vehiclesTitle = document.createElement('span');
        vehiclesTitle.className = 'managed-subtitle';
        vehiclesTitle.textContent = `Vehículos (${b.vehicles.length})`;
        vehiclesSection.appendChild(vehiclesTitle);

        const vehiclesList = document.createElement('div');
        vehiclesList.className = 'managed-item-list';
        b.vehicles.forEach((v) => {
          const row = document.createElement('div');
          row.className = 'managed-item-row';

          const left = document.createElement('span');
          left.className = 'managed-item-left';

          const dot = document.createElement('span');
          dot.className = `status-dot${isVehicleParked(v) ? '' : ' empty'}`;

          const nm = document.createElement('span');
          nm.className = 'managed-item-name';
          nm.textContent = v.name;

          left.appendChild(dot);
          left.appendChild(nm);
          row.appendChild(left);

          const delBtn = document.createElement('button');
          delBtn.type = 'button';
          delBtn.className = 'btn-mini btn-mini-danger';
          delBtn.textContent = 'Quitar';
          delBtn.disabled = b.vehicles.length <= 1;
          delBtn.title = b.vehicles.length <= 1 ? 'Debe quedar al menos un vehículo' : `Quitar ${v.name}`;
          delBtn.addEventListener('click', () => {
            openConfirmAction({
              title: `¿Quitar "${v.name}"?`,
              desc: `Se eliminará "${v.name}" y su ubicación guardada de "${b.name}".`,
              confirmLabel: 'Quitar',
              onConfirm: async () => {
                try {
                  await API.removeVehicle(b.id, v.id);
                  await refreshAppData({ animateMap: false, centerOnActive: false });
                  showToast(`Vehículo "${v.name}" eliminado`);
                } catch (err) {
                  showToast(err.message || 'No se pudo eliminar el vehículo.');
                }
              },
            });
          });
          row.appendChild(delBtn);
          vehiclesList.appendChild(row);
        });
        vehiclesSection.appendChild(vehiclesList);

        // Agregar vehículo desde gestión
        const addVehForm = document.createElement('form');
        addVehForm.className = 'inline-create-form inline-create-form-flush';
        const addVehInput = document.createElement('input');
        addVehInput.type = 'text';
        addVehInput.className = 'managed-input';
        addVehInput.maxLength = 24;
        addVehInput.placeholder = 'Nuevo vehículo (ej. Moto, Auto 2)...';
        addVehInput.required = true;
        const addVehBtn = document.createElement('button');
        addVehBtn.type = 'submit';
        addVehBtn.className = 'btn-mini btn-mini-primary';
        addVehBtn.textContent = '+ Agregar';
        addVehForm.appendChild(addVehInput);
        addVehForm.appendChild(addVehBtn);
        addVehForm.addEventListener('submit', async (ev) => {
          ev.preventDefault();
          try {
            await API.addVehicle(b.id, addVehInput.value);
            addVehInput.value = '';
            await refreshAppData({ animateMap: false, centerOnActive: false });
            showToast('Vehículo agregado');
          } catch (err) {
            showToast(err.message || 'No se pudo agregar el vehículo.');
          }
        });
        vehiclesSection.appendChild(addVehForm);
        details.appendChild(vehiclesSection);

        // Acción eliminar burbuja
        const footer = document.createElement('div');
        footer.className = 'managed-footer-actions';
        const deleteBubbleBtn = document.createElement('button');
        deleteBubbleBtn.type = 'button';
        deleteBubbleBtn.className = 'btn-mini btn-mini-danger';
        deleteBubbleBtn.textContent = 'Eliminar burbuja';
        deleteBubbleBtn.addEventListener('click', () => {
          openConfirmAction({
            title: `¿Eliminar "${b.name}"?`,
            desc: 'Se eliminará la burbuja, sus miembros y todos sus vehículos de forma permanente.',
            confirmLabel: 'Eliminar',
            onConfirm: async () => {
              try {
                await API.deleteBubble(b.id);
                if (state.ui.expandedManagedBubbleId === b.id) {
                  state.ui.expandedManagedBubbleId = null;
                }
                await refreshAppData({ animateMap: false, centerOnActive: true });
                if (!state.context) setProfileModalOpen(false);
                showToast(`Burbuja "${b.name}" eliminada`);
              } catch (err) {
                showToast(err.message || 'No se pudo eliminar la burbuja.');
              }
            },
          });
        });
        footer.appendChild(deleteBubbleBtn);
        details.appendChild(footer);

        card.appendChild(details);
      }

      els.managedBubblesList.appendChild(card);
    });
  }

  function renderVehicleBar() {
    const { bubble, vehicles, activeVehicle } = state.context;
    const showBar = vehicles.length > 1;
    const isCreator = isBubbleCreator(bubble);

    els.vehicleBar.classList.toggle('hidden', !showBar);
    document.body.classList.toggle('has-vehicle-bar', showBar);
    els.btnQuickAddVehicle.classList.toggle('hidden', !isCreator);

    if (!showBar) return;

    els.vehicleChips.innerHTML = '';
    vehicles.forEach((v) => {
      const isActive = activeVehicle && v.id === activeVehicle.id;
      const parked = isVehicleParked(v);

      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = `vehicle-chip${isActive ? ' active' : ''}`;
      chip.setAttribute('role', 'tab');
      chip.setAttribute('aria-selected', String(isActive));
      chip.dataset.vehicleId = v.id;

      const dot = document.createElement('span');
      dot.className = `status-dot${parked ? '' : ' empty'}`;

      const label = document.createElement('span');
      label.textContent = v.name;

      chip.appendChild(dot);
      chip.appendChild(label);

      chip.addEventListener('click', () => handleSelectVehicle(v.id));
      els.vehicleChips.appendChild(chip);
    });
  }

  function renderBottomSheet() {
    const { bubble, vehicles, activeVehicle } = state.context;
    if (!activeVehicle) return;

    const parked = isVehicleParked(activeVehicle);
    const hasMultiple = vehicles.length > 1;

    els.viewEmpty.classList.toggle('hidden', parked);
    els.viewParked.classList.toggle('hidden', !parked);
    els.btnCenterCar.classList.toggle('hidden', !parked);

    if (parked) {
      els.parkedVehicleBadge.classList.toggle('hidden', !hasMultiple);
      els.parkedVehicleBadge.textContent = activeVehicle.name;

      els.parkedByText.textContent = `Estacionado por ${activeVehicle.parked_by_alias || 'Un miembro'}`;
      els.parkedDatetime.textContent = `${formatDateTime(activeVehicle.parked_at)} · ${bubble.name}`;
      updateRelativeTime();

      const noteText = activeVehicle.note || '';
      if (document.activeElement !== els.inputNoteSaved) {
        els.inputNoteSaved.value = noteText;
      }
      els.parkedNotePreviewText.textContent = noteText;

      setCarMenuOpen(state.ui.carMenuOpen);

      const { lat, lng } = activeVehicle;
      els.btnGoogleMaps.href = `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(lat)},${encodeURIComponent(lng)}&travelmode=walking`;
      els.btnWalkLabel.textContent = hasMultiple
        ? `Caminar a ${activeVehicle.name} (Google Maps)`
        : 'Caminar al auto (Google Maps)';
    } else {
      els.emptyContextText.innerHTML = hasMultiple
        ? `<strong>${escapeHtml(activeVehicle.name)}</strong> sin ubicación en ${escapeHtml(bubble.name)}`
        : `Sin auto guardado en <strong>${escapeHtml(bubble.name)}</strong>`;
      els.btnParkLabel.textContent = hasMultiple
        ? `Estacionar ${activeVehicle.name} aquí`
        : 'Estacionar aquí';
      els.mapControls.classList.remove('sheet-expanded');
    }
  }

  function updateRelativeTime() {
    if (!state.context || !state.context.activeVehicle) return;
    const vehicle = state.context.activeVehicle;
    if (!isVehicleParked(vehicle)) return;

    const diffMs = Math.max(0, Date.now() - vehicle.parked_at);
    const diffMin = Math.floor(diffMs / 60000);

    let text = 'Recién';
    if (diffMin >= 1 && diffMin < 60) {
      text = `Hace ${diffMin} min`;
    } else if (diffMin >= 60) {
      const hours = Math.floor(diffMin / 60);
      const mins = diffMin % 60;
      text = mins > 0 ? `Hace ${hours} h ${mins} min` : `Hace ${hours} h`;
    }

    els.parkedRelative.textContent = text;
    els.parkedRelative.classList.remove('time-normal', 'time-warning', 'time-alert');
    if (diffMin >= 240) {
      els.parkedRelative.classList.add('time-alert');
    } else if (diffMin >= 60) {
      els.parkedRelative.classList.add('time-warning');
    } else {
      els.parkedRelative.classList.add('time-normal');
    }
  }

  // =========================================================================
  // MARCADORES DEL MAPA (MULTI-VEHÍCULO)
  // =========================================================================

  function createCarIcon(isPrimary) {
    const size = isPrimary ? 46 : 36;
    const svgSize = isPrimary ? 22 : 17;
    return L.divIcon({
      className: 'car-marker-wrapper',
      html: `
        <div class="car-pin${isPrimary ? '' : ' car-pin-secondary'}">
          <svg viewBox="0 0 24 24" width="${svgSize}" height="${svgSize}" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M5 17H3a1 1 0 0 1-1-1v-4l2.4-5.2A2 2 0 0 1 6.2 5.5h11.6a2 2 0 0 1 1.8 1.3L22 12v4a1 1 0 0 1-1 1h-2" />
            <circle cx="7" cy="17" r="2" />
            <circle cx="17" cy="17" r="2" />
            <path d="M9 17h6" />
          </svg>
        </div>
      `,
      iconSize: [size, size],
      iconAnchor: [size / 2, size],
      popupAnchor: [0, -(size - 2)],
    });
  }

  function createUserIcon() {
    return L.divIcon({
      className: 'user-marker-wrapper',
      html: '<div class="user-dot"></div>',
      iconSize: [18, 18],
      iconAnchor: [9, 9],
    });
  }

  function clearAllVehicleMarkers() {
    vehicleMarkers.forEach((marker) => {
      marker.closePopup();
      map.removeLayer(marker);
    });
    vehicleMarkers.clear();
  }

  function buildVehiclePopupHtml(vehicle, bubbleName) {
    const dateStr = formatDateTime(vehicle.parked_at);
    const noteHtml = vehicle.note
      ? `<div style="margin-top:4px;color:#334155;">📝 ${escapeHtml(vehicle.note)}</div>`
      : '';
    return (
      `<strong>${escapeHtml(vehicle.name)}</strong> <span style="color:#64748B;font-size:11px;">(${escapeHtml(bubbleName)})</span><br>` +
      `<span style="color:#2563EB;font-weight:600;font-size:12px;">Estacionado por ${escapeHtml(vehicle.parked_by_alias || 'Un miembro')}</span><br>` +
      `<span style="color:#64748B;font-size:12px;">${dateStr}</span>${noteHtml}`
    );
  }

  function syncMapMarkers({ animate = true, centerOnActive = true } = {}) {
    if (!state.context) return;
    const { bubble, vehicles, activeVehicle } = state.context;

    clearAllVehicleMarkers();

    vehicles.forEach((v) => {
      if (!isVehicleParked(v)) return;
      const isPrimary = activeVehicle && v.id === activeVehicle.id;

      const marker = L.marker([v.lat, v.lng], {
        icon: createCarIcon(isPrimary),
        zIndexOffset: isPrimary ? 500 : 100,
      }).addTo(map);

      marker.bindPopup(buildVehiclePopupHtml(v, bubble.name));

      marker.on('click', (e) => {
        L.DomEvent.stopPropagation(e);
        if (state.ui.isPickingOnMap) return;
        if (activeVehicle && v.id !== activeVehicle.id) {
          handleSelectVehicle(v.id);
        } else {
          setCarMenuOpen(!state.ui.carMenuOpen);
        }
      });

      vehicleMarkers.set(v.id, marker);
    });

    if (centerOnActive && activeVehicle && isVehicleParked(activeVehicle)) {
      const target = [activeVehicle.lat, activeVehicle.lng];
      if (animate) map.flyTo(target, PARKED_ZOOM, { duration: 0.6 });
      else map.setView(target, PARKED_ZOOM);
    }
  }

  function placeUserMarker(lat, lng) {
    if (userMarker) {
      userMarker.setLatLng([lat, lng]);
    } else {
      userMarker = L.marker([lat, lng], {
        icon: createUserIcon(),
        interactive: false,
        zIndexOffset: -10,
      }).addTo(map);
    }
  }

  // =========================================================================
  // ACCIONES DE USUARIO
  // =========================================================================

  async function handleSwitchBubble(bubbleId) {
    closeAllDropdowns();
    if (state.context && state.context.bubble.id === bubbleId) return;

    await API.setActiveBubble(bubbleId);
    setPickingMode(false);
    setCarMenuOpen(false);
    setConfirmClearOpen(false);
    els.inputNoteInitial.value = '';
    await refreshAppData({ animateMap: true });
    showToast(`Burbuja activa: ${state.context.bubble.name}`);
  }

  async function handleSelectVehicle(vehicleId) {
    if (!state.context) return;
    if (state.context.activeVehicle && state.context.activeVehicle.id === vehicleId) return;

    await API.setActiveVehicle(state.context.bubble.id, vehicleId);
    setPickingMode(false);
    setCarMenuOpen(false);
    setConfirmClearOpen(false);
    els.inputNoteInitial.value = '';
    await refreshAppData({
      animateMap: state.prefs.autoCenterOnVehicleSwitch,
      centerOnActive: state.prefs.autoCenterOnVehicleSwitch,
    });
  }

  async function saveVehicleParking(lat, lng, note = '') {
    if (!state.context || !state.context.activeVehicle) return false;
    const vehicle = state.context.activeVehicle;
    try {
      await API.parkVehicle(vehicle.id, { lat, lng, note });
      els.inputNoteInitial.value = '';
      setCarMenuOpen(false);
      setConfirmClearOpen(false);
      await refreshAppData({ animateMap: true });
      return true;
    } catch (err) {
      showToast(err.message || 'No se pudo guardar la ubicación.');
      return false;
    }
  }

  async function confirmClearParking() {
    if (!state.context || !state.context.activeVehicle) return;
    const vehicle = state.context.activeVehicle;
    try {
      await API.clearVehicleParking(vehicle.id);
      setCarMenuOpen(false);
      setConfirmClearOpen(false);
      await refreshAppData({ animateMap: false, centerOnActive: false });
      showToast(`${state.session.alias} retiró ${vehicle.name}. ¡Buen viaje!`);
    } catch (err) {
      setConfirmClearOpen(false);
      showToast(err.message || 'No se pudo retirar el vehículo.');
    }
  }

  function getCurrentPositionPromise() {
    return new Promise((resolve, reject) => {
      if (!('geolocation' in navigator)) {
        reject(new Error('UNSUPPORTED'));
        return;
      }
      navigator.geolocation.getCurrentPosition(
        (pos) => resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude }),
        (err) => reject(err),
        { enableHighAccuracy: true, timeout: 7000, maximumAge: 15000 }
      );
    });
  }

  async function handleLocateUser() {
    els.btnLocate.classList.add('loading');
    els.btnLocate.disabled = true;

    try {
      const { lat, lng } = await getCurrentPositionPromise();
      placeUserMarker(lat, lng);
      map.flyTo([lat, lng], 16, { duration: 0.8 });
      showToast('Mapa centrado en tu ubicación.');
    } catch (err) {
      showToast(getGeolocationErrorMessage(err));
    } finally {
      els.btnLocate.classList.remove('loading');
      els.btnLocate.disabled = false;
    }
  }

  async function handleParkHere() {
    if (!state.context || !state.context.activeVehicle) return;
    setPickingMode(false);
    const vehicle = state.context.activeVehicle;
    const note = els.inputNoteInitial.value.trim();

    els.btnParkHere.disabled = true;
    els.btnParkLabel.textContent = 'Obteniendo ubicación...';

    try {
      const { lat, lng } = await getCurrentPositionPromise();
      placeUserMarker(lat, lng);
      const saved = await saveVehicleParking(lat, lng, note);
      if (saved) {
        showToast(`${state.session.alias} estacionó ${vehicle.name}`);
      }
    } catch (_) {
      setPickingMode(true);
      showToast('No se pudo usar el GPS. Tocá un punto en el mapa para guardar.');
    } finally {
      els.btnParkHere.disabled = false;
      renderBottomSheet();
    }
  }

  async function handleSaveNoteSubmit(e) {
    e.preventDefault();
    if (!state.context || !state.context.activeVehicle) return;
    const vehicle = state.context.activeVehicle;
    if (!isVehicleParked(vehicle)) return;

    await withSubmitLock('save-note', els.formNoteSaved, 'Guardando...', async () => {
      const nextValue = els.inputNoteSaved.value.trim();
      const updated = await API.updateVehicleNote(vehicle.id, nextValue);
      if (!updated) {
        showToast('No se pudo guardar la nota. Verificá tu conexión.');
        return;
      }

      vehicle.note = updated.note;
      els.inputNoteSaved.value = updated.note;
      els.parkedNotePreviewText.textContent = updated.note;
      els.parkedNotePreview.classList.toggle('hidden', state.ui.carMenuOpen || !updated.note);

      const marker = vehicleMarkers.get(vehicle.id);
      if (marker) {
        marker.bindPopup(buildVehiclePopupHtml(vehicle, state.context.bubble.name));
      }

      els.inputNoteSaved.blur();
      showToast(updated.note ? 'Nota guardada' : 'Nota eliminada');
    });
  }

  function buildInviteLink() {
    if (!state.context || !state.context.bubble) return window.location.href;
    const url = new URL(window.location.href);
    url.search = '';
    url.hash = '';
    url.searchParams.set('join', state.context.bubble.invite_code);
    return url.toString();
  }

  async function copyInviteCode() {
    if (!state.context || !state.context.bubble) return;
    const code = state.context.bubble.invite_code;
    try {
      await navigator.clipboard.writeText(code);
      showToast(`Código copiado: ${code}`);
    } catch (_) {
      showToast(`Código de invitación: ${code}`);
    }
    closeAllDropdowns();
  }

  async function shareInviteLink() {
    if (!state.context || !state.context.bubble) return;
    const link = buildInviteLink();
    const { name, invite_code } = state.context.bubble;
    if (navigator.share) {
      try {
        await navigator.share({
          title: `Unite a ${name} en ¿Dónde estacioné?`,
          text: `Sumate a nuestra burbuja "${name}" con el código ${invite_code}:`,
          url: link,
        });
        closeAllDropdowns();
        return;
      } catch (err) {
        if (err && err.name === 'AbortError') return;
      }
    }
    try {
      await navigator.clipboard.writeText(link);
      showToast('Link de invitación copiado');
    } catch (_) {
      showToast(`Link: ${link}`);
    }
    closeAllDropdowns();
  }

  // =========================================================================
  // ESTADOS DE MODALES Y MENÚS
  // =========================================================================

  function setPickingMode(active) {
    state.ui.isPickingOnMap = active;
    els.pickBanner.classList.toggle('hidden', !active);
    els.mapContainer.classList.toggle('picking-mode', active);
    if (active && state.context && state.context.activeVehicle) {
      els.pickBannerLabel.textContent = `Tocá el mapa para ubicar "${state.context.activeVehicle.name}"`;
    }
  }

  function setCarMenuOpen(open, { focusNote = false } = {}) {
    const activeVehicle = state.context && state.context.activeVehicle;
    const nextOpen = Boolean(open && activeVehicle && isVehicleParked(activeVehicle));
    state.ui.carMenuOpen = nextOpen;

    els.parkedActionsDrawer.classList.toggle('hidden', !nextOpen);
    els.btnToggleCarMenu.classList.toggle('active', nextOpen);
    els.btnToggleCarMenu.setAttribute('aria-expanded', String(nextOpen));
    els.mapControls.classList.toggle('sheet-expanded', nextOpen);

    const hasNote = Boolean(activeVehicle && activeVehicle.note);
    els.parkedNotePreview.classList.toggle('hidden', nextOpen || !hasNote);

    if (nextOpen && focusNote) {
      els.inputNoteSaved.focus();
    }
  }

  function setConfirmClearOpen(open) {
    const activeVehicle = state.context && state.context.activeVehicle;
    state.ui.confirmClearOpen = Boolean(open && activeVehicle && isVehicleParked(activeVehicle));
    els.confirmClearBackdrop.classList.toggle('hidden', !state.ui.confirmClearOpen);
    els.confirmClearBackdrop.setAttribute('aria-hidden', String(!state.ui.confirmClearOpen));

    if (state.ui.confirmClearOpen) {
      closeAllDropdowns();
      els.confirmClearTitle.textContent = `¿Querés retirar "${activeVehicle.name}"?`;
      els.confirmClearDesc.textContent =
        `Se borrará la ubicación actual de ${activeVehicle.name} para toda la burbuja ${state.context.bubble.name}.`;
    }
  }

  function setAddVehicleModalOpen(open) {
    if (open && !isCurrentBubbleCreator()) {
      showToast('Solo el creador de la burbuja puede agregar vehículos.');
      return;
    }
    state.ui.addVehicleModalOpen = open;
    els.addVehicleBackdrop.classList.toggle('hidden', !open);
    els.addVehicleBackdrop.setAttribute('aria-hidden', String(!open));
    if (open) {
      closeAllDropdowns();
      els.inputNewVehicleName.value = '';
      setTimeout(() => els.inputNewVehicleName.focus(), 50);
    }
  }

  function openBubbleActionModal(mode, prefillCode = '') {
    closeAllDropdowns();
    state.ui.bubbleActionModalMode = mode;
    els.bubbleActionBackdrop.classList.remove('hidden');
    els.bubbleActionBackdrop.setAttribute('aria-hidden', 'false');

    const isCreate = mode === 'create';
    els.bubbleActionTitle.textContent = isCreate ? 'Nueva burbuja' : 'Unirse con código';
    els.formModalCreateBubble.classList.toggle('hidden', !isCreate);
    els.formModalJoinBubble.classList.toggle('hidden', isCreate);
    els.modalCreateError.classList.add('hidden');
    els.modalJoinError.classList.add('hidden');

    if (isCreate) {
      els.inputModalBubbleName.value = '';
      els.inputModalVehicleName.value = '';
      setTimeout(() => els.inputModalBubbleName.focus(), 50);
    } else {
      els.inputModalJoinCode.value = prefillCode;
      setTimeout(() => els.inputModalJoinCode.focus(), 50);
    }
  }

  function closeBubbleActionModal() {
    state.ui.bubbleActionModalMode = null;
    els.bubbleActionBackdrop.classList.add('hidden');
    els.bubbleActionBackdrop.setAttribute('aria-hidden', 'true');
  }

  function setBubbleMenuOpen(open) {
    state.ui.bubbleMenuOpen = open;
    els.bubbleMenuBackdrop.classList.toggle('hidden', !open);
    els.bubbleMenuBackdrop.setAttribute('aria-hidden', String(!open));
    els.btnBubbleMenu.setAttribute('aria-expanded', String(open));
    if (open) {
      setMembersMenuOpen(false);
      setProfileModalOpen(false);
    }
  }

  function setMembersMenuOpen(open) {
    state.ui.membersMenuOpen = open;
    els.membersDropdown.classList.toggle('hidden', !open);
    els.btnMembersMenu.setAttribute('aria-expanded', String(open));
    if (open) {
      setBubbleMenuOpen(false);
      setProfileModalOpen(false);
    }
  }

  function setProfileModalOpen(open) {
    state.ui.profileModalOpen = open;
    els.profileModalBackdrop.classList.toggle('hidden', !open);
    els.profileModalBackdrop.setAttribute('aria-hidden', String(!open));
    els.btnProfileMenu.setAttribute('aria-expanded', String(open));
    if (open) {
      setBubbleMenuOpen(false);
      setMembersMenuOpen(false);
      renderProfileModal();
    }
  }

  function openConfirmAction({ title, desc, confirmLabel = 'Confirmar', onConfirm }) {
    state.ui.confirmActionOpen = true;
    state.ui.confirmActionCallback = onConfirm;
    els.confirmActionTitle.textContent = title;
    els.confirmActionDesc.textContent = desc;
    els.btnConfirmAction.textContent = confirmLabel;
    els.confirmActionBackdrop.classList.remove('hidden');
    els.confirmActionBackdrop.setAttribute('aria-hidden', 'false');
  }

  function closeConfirmAction() {
    state.ui.confirmActionOpen = false;
    state.ui.confirmActionCallback = null;
    els.confirmActionBackdrop.classList.add('hidden');
    els.confirmActionBackdrop.setAttribute('aria-hidden', 'true');
  }

  function closeAllDropdowns() {
    setBubbleMenuOpen(false);
    setMembersMenuOpen(false);
    setProfileModalOpen(false);
  }

  // =========================================================================
  // EVENTOS
  // =========================================================================

  function bindEvents() {
    // Onboarding Paso 1: Alias
    els.formOnboardingAlias.addEventListener('submit', async (e) => {
      e.preventDefault();
      els.onboardingError.classList.add('hidden');
      try {
        state.session = await API.setAlias(els.inputOnboardingAlias.value);
        if (state.pendingInviteCode) {
          try {
            state.context = await API.joinBubbleByCode(state.pendingInviteCode);
            state.pendingInviteCode = '';
            clearJoinParamFromUrl();
            await refreshAppData({ animateMap: true });
            showToast(`¡Bienvenido, ${state.session.alias}! Te uniste a ${state.context.bubble.name}`);
            return;
          } catch (joinErr) {
            showOnboarding();
            els.onboardingError.textContent = joinErr.message;
            els.onboardingError.classList.remove('hidden');
            return;
          }
        }
        showOnboarding();
      } catch (err) {
        els.onboardingError.textContent = err.message;
        els.onboardingError.classList.remove('hidden');
      }
    });

    els.btnChangeOnboardingAlias.addEventListener('click', () => {
      els.formOnboardingAlias.classList.remove('hidden');
      els.onboardingStepBubble.classList.add('hidden');
      els.inputOnboardingAlias.value = state.session ? state.session.alias : '';
      els.inputOnboardingAlias.focus();
    });

    els.tabCreateBubble.addEventListener('click', () => setOnboardingBubbleTab('create'));
    els.tabJoinBubble.addEventListener('click', () => setOnboardingBubbleTab('join'));

    // Auto-mayúsculas para códigos
    [els.inputOnboardJoinCode, els.inputModalJoinCode].forEach((input) => {
      input.addEventListener('input', () => {
        input.value = Storage.normalizeInviteCode(input.value);
      });
    });

    // Onboarding Paso 2A: Crear burbuja
    els.formOnboardingCreate.addEventListener('submit', async (e) => {
      e.preventDefault();
      await withSubmitLock('create-bubble', els.formOnboardingCreate, 'Creando...', async () => {
        els.onboardingError.classList.add('hidden');
        try {
          await API.createBubble({
            name: els.inputOnboardBubbleName.value,
            initialVehicleName: els.inputOnboardVehicleName.value || 'Auto Principal',
          });
          state.pendingInviteCode = '';
          clearJoinParamFromUrl();
          await refreshAppData({ animateMap: false });
          showToast(`Burbuja "${state.context.bubble.name}" creada (código ${state.context.bubble.invite_code})`);
        } catch (err) {
          els.onboardingError.textContent = err.message;
          els.onboardingError.classList.remove('hidden');
        }
      });
    });

    // Onboarding Paso 2B: Unirse a burbuja
    els.formOnboardingJoin.addEventListener('submit', async (e) => {
      e.preventDefault();
      await withSubmitLock('join-bubble', els.formOnboardingJoin, 'Uniéndome...', async () => {
        els.onboardingError.classList.add('hidden');
        try {
          await API.joinBubbleByCode(els.inputOnboardJoinCode.value);
          state.pendingInviteCode = '';
          clearJoinParamFromUrl();
          await refreshAppData({ animateMap: true });
          showToast(`Te uniste a la burbuja ${state.context.bubble.name}`);
        } catch (err) {
          els.onboardingError.textContent = err.message;
          els.onboardingError.classList.remove('hidden');
        }
      });
    });

    // Menú de Burbuja (3 puntitos -> modal centrado)
    els.btnBubbleMenu.addEventListener('click', (e) => {
      e.stopPropagation();
      setBubbleMenuOpen(!state.ui.bubbleMenuOpen);
    });
    els.btnCloseBubbleMenu.addEventListener('click', () => setBubbleMenuOpen(false));
    els.bubbleMenuBackdrop.addEventListener('click', (e) => {
      if (e.target === els.bubbleMenuBackdrop) setBubbleMenuOpen(false);
    });

    els.btnCopyInvite.addEventListener('click', copyInviteCode);
    els.btnShareInvite.addEventListener('click', shareInviteLink);
    els.btnOpenAddVehicle.addEventListener('click', () => setAddVehicleModalOpen(true));
    els.btnQuickAddVehicle.addEventListener('click', () => setAddVehicleModalOpen(true));
    els.btnOpenNewBubble.addEventListener('click', () => openBubbleActionModal('create'));
    els.btnOpenJoinBubble.addEventListener('click', () => openBubbleActionModal('join'));

    // Menú central: Nombre de la burbuja -> desplegable con miembros
    els.btnMembersMenu.addEventListener('click', (e) => {
      e.stopPropagation();
      setMembersMenuOpen(!state.ui.membersMenuOpen);
    });

    // Ícono de Perfil -> Modal de gestión
    els.btnProfileMenu.addEventListener('click', (e) => {
      e.stopPropagation();
      setProfileModalOpen(!state.ui.profileModalOpen);
    });
    els.btnCloseProfileModal.addEventListener('click', () => setProfileModalOpen(false));
    els.profileModalBackdrop.addEventListener('click', (e) => {
      if (e.target === els.profileModalBackdrop) setProfileModalOpen(false);
    });

    els.formEditAlias.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await API.setAlias(els.inputEditAlias.value);
        await refreshAppData({ animateMap: false, centerOnActive: false });
        showToast(`Nombre actualizado a "${state.session.alias}"`);
      } catch (err) {
        showToast(err.message);
      }
    });

    els.btnLeaveActiveBubble.addEventListener('click', () => {
      if (!state.context || !state.context.bubble) return;
      const bubble = state.context.bubble;
      const isSoleMember = state.context.members.length <= 1;
      openConfirmAction({
        title: isSoleMember
          ? `¿Salir y eliminar "${bubble.name}"?`
          : `¿Salir de "${bubble.name}"?`,
        desc: isSoleMember
          ? 'Sos el único miembro, por lo que al salir la burbuja y sus vehículos se eliminarán de forma permanente.'
          : 'Dejarás de ver los vehículos y miembros de esta burbuja. Podrás volver con el código de invitación.',
        confirmLabel: isSoleMember ? 'Salir y eliminar' : 'Salir',
        onConfirm: async () => {
          try {
            const result = await API.leaveBubble(bubble.id);
            if (state.ui.expandedManagedBubbleId === bubble.id) {
              state.ui.expandedManagedBubbleId = null;
            }
            setProfileModalOpen(false);
            await refreshAppData({ animateMap: false, centerOnActive: true });
            showToast(
              result && result.bubbleDeleted
                ? `Saliste y se eliminó "${bubble.name}"`
                : `Saliste de "${bubble.name}"`
            );
          } catch (err) {
            showToast(err.message || 'No se pudo salir de la burbuja.');
          }
        },
      });
    });

    els.toggleAutoCenter.addEventListener('change', () => {
      state.prefs.autoCenterOnVehicleSwitch = els.toggleAutoCenter.checked;
      savePrefs(state.prefs);
    });

    els.btnManualSync.addEventListener('click', async () => {
      els.btnManualSync.disabled = true;
      try {
        await refreshAppData({ animateMap: false, centerOnActive: false });
        showToast('Datos sincronizados');
      } catch (_) {
        showToast('No se pudo sincronizar en este momento.');
      } finally {
        els.btnManualSync.disabled = false;
      }
    });

    // Confirmación genérica
    els.btnCancelAction.addEventListener('click', closeConfirmAction);
    els.confirmActionBackdrop.addEventListener('click', (e) => {
      if (e.target === els.confirmActionBackdrop) closeConfirmAction();
    });
    els.btnConfirmAction.addEventListener('click', async () => {
      const cb = state.ui.confirmActionCallback;
      closeConfirmAction();
      if (typeof cb === 'function') {
        await cb();
      }
    });

    // Modal Agregar Vehículo
    els.formAddVehicle.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!state.context) return;
      await withSubmitLock('add-vehicle', els.formAddVehicle, 'Agregando...', async () => {
        try {
          const name = els.inputNewVehicleName.value;
          await API.addVehicle(state.context.bubble.id, name);
          setAddVehicleModalOpen(false);
          setPickingMode(false);
          setCarMenuOpen(false);
          els.inputNoteInitial.value = '';
          await refreshAppData({ animateMap: false, centerOnActive: false });
          showToast(`Vehículo "${state.context.activeVehicle.name}" agregado`);
        } catch (err) {
          showToast(err.message);
        }
      });
    });

    els.btnCancelAddVehicle.addEventListener('click', () => setAddVehicleModalOpen(false));
    els.addVehicleBackdrop.addEventListener('click', (e) => {
      if (e.target === els.addVehicleBackdrop) setAddVehicleModalOpen(false);
    });

    // Modal Crear / Unirse a Burbuja
    document.querySelectorAll('.btn-close-bubble-modal').forEach((btn) => {
      btn.addEventListener('click', closeBubbleActionModal);
    });
    els.bubbleActionBackdrop.addEventListener('click', (e) => {
      if (e.target === els.bubbleActionBackdrop) closeBubbleActionModal();
    });

    els.formModalCreateBubble.addEventListener('submit', async (e) => {
      e.preventDefault();
      await withSubmitLock('create-bubble', els.formModalCreateBubble, 'Creando...', async () => {
        els.modalCreateError.classList.add('hidden');
        try {
          await API.createBubble({
            name: els.inputModalBubbleName.value,
            initialVehicleName: els.inputModalVehicleName.value || 'Auto Principal',
          });
          closeBubbleActionModal();
          setPickingMode(false);
          setCarMenuOpen(false);
          els.inputNoteInitial.value = '';
          await refreshAppData({ animateMap: false });
          showToast(`Burbuja "${state.context.bubble.name}" creada`);
        } catch (err) {
          els.modalCreateError.textContent = err.message;
          els.modalCreateError.classList.remove('hidden');
        }
      });
    });

    els.formModalJoinBubble.addEventListener('submit', async (e) => {
      e.preventDefault();
      await withSubmitLock('join-bubble', els.formModalJoinBubble, 'Uniéndome...', async () => {
        els.modalJoinError.classList.add('hidden');
        try {
          await API.joinBubbleByCode(els.inputModalJoinCode.value);
          closeBubbleActionModal();
          setPickingMode(false);
          setCarMenuOpen(false);
          els.inputNoteInitial.value = '';
          await refreshAppData({ animateMap: true });
          showToast(`Te uniste a "${state.context.bubble.name}"`);
        } catch (err) {
          els.modalJoinError.textContent = err.message;
          els.modalJoinError.classList.remove('hidden');
        }
      });
    });

    // Cerrar desplegable central al tocar afuera o Escape
    document.addEventListener('click', (e) => {
      if (
        state.ui.membersMenuOpen &&
        !els.membersDropdown.contains(e.target) &&
        !els.btnMembersMenu.contains(e.target)
      ) {
        setMembersMenuOpen(false);
      }
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if (state.ui.confirmActionOpen) {
          closeConfirmAction();
          return;
        }
        if (state.ui.confirmClearOpen) setConfirmClearOpen(false);
        if (state.ui.addVehicleModalOpen) setAddVehicleModalOpen(false);
        if (state.ui.bubbleActionModalMode) closeBubbleActionModal();
        closeAllDropdowns();
      }
    });

    // Bottom sheet: menú desplegable y confirmación de retiro
    els.btnToggleCarMenu.addEventListener('click', () => {
      setCarMenuOpen(!state.ui.carMenuOpen);
    });

    els.parkedNotePreview.addEventListener('click', () => {
      setCarMenuOpen(true, { focusNote: true });
    });

    els.btnClear.addEventListener('click', () => setConfirmClearOpen(true));
    els.btnCancelClear.addEventListener('click', () => setConfirmClearOpen(false));
    els.btnConfirmClear.addEventListener('click', confirmClearParking);
    els.confirmClearBackdrop.addEventListener('click', (e) => {
      if (e.target === els.confirmClearBackdrop) setConfirmClearOpen(false);
    });

    // Controles de mapa y estacionamiento
    els.btnLocate.addEventListener('click', handleLocateUser);

    els.btnCenterCar.addEventListener('click', () => {
      if (!state.context || !state.context.activeVehicle) return;
      const v = state.context.activeVehicle;
      if (!isVehicleParked(v)) return;
      map.flyTo([v.lat, v.lng], PARKED_ZOOM, { duration: 0.6 });
      const marker = vehicleMarkers.get(v.id);
      if (marker) marker.openPopup();
    });

    els.btnParkHere.addEventListener('click', handleParkHere);

    els.btnPickMap.addEventListener('click', () => {
      setPickingMode(true);
      showToast('Tocá el lugar exacto en el mapa.');
    });

    els.btnCancelPick.addEventListener('click', () => {
      setPickingMode(false);
    });

    els.btnRelocate.addEventListener('click', () => {
      setCarMenuOpen(false);
      setPickingMode(true);
      showToast('Tocá el nuevo lugar en el mapa para mover el vehículo.');
    });

    els.formNoteSaved.addEventListener('submit', handleSaveNoteSubmit);
  }

  // =========================================================================
  // UTILIDADES
  // =========================================================================

  function isVehicleParked(vehicle) {
    return Boolean(vehicle && typeof vehicle.lat === 'number' && typeof vehicle.lng === 'number');
  }

  function getInitials(name) {
    const clean = (name || '').trim();
    if (!clean) return 'U';
    const parts = clean.split(/\s+/);
    if (parts.length >= 2) {
      return (parts[0][0] + parts[1][0]).toUpperCase();
    }
    return clean.slice(0, 2).toUpperCase();
  }

  function formatDateTime(timestamp) {
    const date = new Date(timestamp);
    const datePart = new Intl.DateTimeFormat('es-AR', {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
    }).format(date);
    const timePart = new Intl.DateTimeFormat('es-AR', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(date);
    return `${capitalize(datePart)}, ${timePart} hs`;
  }

  function capitalize(str) {
    return str ? str.charAt(0).toUpperCase() + str.slice(1) : '';
  }

  function escapeHtml(text) {
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
  }

  function getGeolocationErrorMessage(err) {
    if (!err || err.message === 'UNSUPPORTED') {
      return 'Tu navegador no soporta GPS. Podés marcar un punto en el mapa.';
    }
    switch (err.code) {
      case 1:
        return 'Permiso de GPS denegado. Podés elegir un punto tocando el mapa.';
      case 2:
        return 'No se pudo detectar tu ubicación GPS.';
      case 3:
        return 'El GPS tardó demasiado. Probá de nuevo o tocá el mapa.';
      default:
        return 'No se pudo obtener tu ubicación actual.';
    }
  }

  function showToast(message) {
    els.toast.textContent = message;
    els.toast.classList.add('visible');
    clearTimeout(toastTimeout);
    toastTimeout = setTimeout(() => {
      els.toast.classList.remove('visible');
    }, 3200);
  }

  init();
})();
