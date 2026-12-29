import {
  clearSensitiveLocalCache,
  installAuthFetchGuard,
  logoutAndRedirect,
  redirectToLogin,
  ROLE_LABELS,
  startIdleMonitor,
} from '/session.js';

installAuthFetchGuard();

const els = {
  panelView: document.getElementById('panel-view'),
  userName: document.getElementById('admin-user-name'),
  userRole: document.getElementById('admin-user-role'),
  btnLogout: document.getElementById('btn-logout'),
  mustChangeBanner: document.getElementById('must-change-banner'),
  tabButtons: Array.from(document.querySelectorAll('.tab-btn')),
  tabPanels: {
    schema: document.getElementById('tab-panel-schema'),
    logs: document.getElementById('tab-panel-logs'),
    admin: document.getElementById('tab-panel-admin'),
    password: document.getElementById('tab-panel-password'),
  },
  tabBtnAdmin: document.getElementById('tab-btn-admin'),
  versionBadge: document.getElementById('schema-version-badge'),
  countsBadge: document.getElementById('schema-counts-badge'),
  btnAddGroup: document.getElementById('btn-add-group'),
  btnSaveSchema: document.getElementById('btn-save-schema'),
  groupsContainer: document.getElementById('groups-container'),
  logsFilterForm: document.getElementById('logs-filter-form'),
  logActor: document.getElementById('log-filter-actor'),
  logAction: document.getElementById('log-filter-action'),
  logFrom: document.getElementById('log-filter-from'),
  logTo: document.getElementById('log-filter-to'),
  btnLogsClear: document.getElementById('btn-logs-clear'),
  logsTbody: document.getElementById('logs-tbody'),
  createUserForm: document.getElementById('create-user-form'),
  newUsername: document.getElementById('new-u-username'),
  newFullName: document.getElementById('new-u-fullname'),
  newRole: document.getElementById('new-u-role'),
  newPassword: document.getElementById('new-u-password'),
  usersTbody: document.getElementById('users-tbody'),
  settingsForm: document.getElementById('settings-form'),
  idleMinutes: document.getElementById('idle-timeout-minutes'),
  purgeForm: document.getElementById('purge-form'),
  purgeConfirmText: document.getElementById('purge-confirm-text'),
  purgeAdminPass: document.getElementById('purge-admin-pass'),
  passwordForm: document.getElementById('password-form'),
  curPass: document.getElementById('cur-pass'),
  newPass: document.getElementById('new-pass'),
  repPass: document.getElementById('rep-pass'),
  passMsg: document.getElementById('pass-msg'),
  toast: document.getElementById('admin-toast'),
};

const COLOR_PRESETS = [
  { label: 'Sin color', value: '' },
  { label: 'Verde BCG', value: '#C5E0B4' },
  { label: 'Verde Influenza', value: '#99FF66' },
  { label: 'Verde Intenso', value: '#7CF767' },
  { label: 'Durazno SRP', value: '#F8CBAD' },
  { label: 'Amarillo FA', value: '#FFF000' },
  { label: 'Celeste 4a', value: '#DEEBF7' },
  { label: 'Crema SR', value: '#FBE5D6' },
  { label: 'Naranja VPH', value: '#FFC000' },
  { label: 'Rosa Hep B', value: '#FFABD5' },
  { label: 'Azul Vit A', value: '#B4C7E7' },
  { label: 'Azul COVID', value: '#DAE3F3' },
];

let currentUser = null;
let idleMonitor = null;
let schemaState = {
  version: 1,
  groups: [],
  dirty: false,
};

let toastTimer = null;
function showToast(msg) {
  els.toast.textContent = msg;
  els.toast.classList.remove('is-hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => els.toast.classList.add('is-hidden'), 3400);
}

function makeUniqueSlug(prefix) {
  const rand = Math.random().toString(36).slice(2, 7);
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
}

function markDirty() {
  schemaState.dirty = true;
  els.btnSaveSchema.textContent = 'Guardar cambios *';
  updateCounts();
}

function updateCounts() {
  const activeGroups = schemaState.groups.filter((g) => g.active !== false);
  let activeDoses = 0;
  for (const g of activeGroups) {
    for (const v of g.vaccines || []) {
      if (v.active === false) continue;
      for (const d of v.doses || []) {
        if (d.active !== false) activeDoses += 1;
      }
    }
  }
  els.versionBadge.textContent = `v${schemaState.version}`;
  els.countsBadge.textContent = `${activeGroups.length} grupos activos · ${activeDoses} dosis activas`;
}

function moveItem(arr, index, delta) {
  const target = index + delta;
  if (target < 0 || target >= arr.length) return;
  const [item] = arr.splice(index, 1);
  arr.splice(target, 0, item);
  markDirty();
  renderGroups();
}

function renderGroups() {
  updateCounts();
  const frag = document.createDocumentFragment();

  schemaState.groups.forEach((g, gIdx) => {
    const card = document.createElement('section');
    card.className = `group-card${g.active === false ? ' is-archived' : ''}`;

    const head = document.createElement('div');
    head.className = 'group-head';

    const inputs = document.createElement('div');
    inputs.className = 'group-inputs';

    const lblInput = document.createElement('input');
    lblInput.type = 'text';
    lblInput.className = 'ctrl ctrl-sm';
    lblInput.value = g.label || '';
    lblInput.placeholder = 'Nombre del grupo (ej. 7 A 49 AÑOS)';
    lblInput.title = 'Nombre del Grupo';
    lblInput.addEventListener('input', () => {
      g.label = lblInput.value;
      markDirty();
    });

    const shortInput = document.createElement('input');
    shortInput.type = 'text';
    shortInput.className = 'ctrl ctrl-sm';
    shortInput.style.width = '120px';
    shortInput.value = g.shortLabel || '';
    shortInput.placeholder = 'Etiqueta corta';
    shortInput.title = 'Texto en botón de salto rápido';
    shortInput.addEventListener('input', () => {
      g.shortLabel = shortInput.value;
      markDirty();
    });

    inputs.append(lblInput, shortInput);

    const actions = document.createElement('div');
    actions.className = 'group-actions';

    const btnUp = document.createElement('button');
    btnUp.type = 'button';
    btnUp.className = 'btn btn-ghost btn-sm';
    btnUp.textContent = '↑';
    btnUp.title = 'Subir grupo';
    btnUp.disabled = gIdx === 0;
    btnUp.addEventListener('click', () => moveItem(schemaState.groups, gIdx, -1));

    const btnDown = document.createElement('button');
    btnDown.type = 'button';
    btnDown.className = 'btn btn-ghost btn-sm';
    btnDown.textContent = '↓';
    btnDown.title = 'Bajar grupo';
    btnDown.disabled = gIdx === schemaState.groups.length - 1;
    btnDown.addEventListener('click', () => moveItem(schemaState.groups, gIdx, 1));

    const btnAddSub = document.createElement('button');
    btnAddSub.type = 'button';
    btnAddSub.className = 'btn btn-secondary btn-sm';
    btnAddSub.textContent = '+ Subgrupo';
    btnAddSub.addEventListener('click', () => {
      const subId = makeUniqueSlug(`${g.id}_sub`);
      if (!Array.isArray(g.vaccines)) g.vaccines = [];
      g.vaccines.push({
        id: subId,
        name: 'NUEVA VACUNA',
        color: '',
        active: true,
        doses: [{ key: makeUniqueSlug(subId), label: '1', active: true }],
      });
      markDirty();
      renderGroups();
    });

    const btnToggle = document.createElement('button');
    btnToggle.type = 'button';
    btnToggle.className = 'btn btn-ghost btn-sm';
    btnToggle.textContent = g.active === false ? 'Reactivar' : 'Archivar';
    btnToggle.addEventListener('click', () => {
      g.active = g.active === false;
      markDirty();
      renderGroups();
    });

    actions.append(btnUp, btnDown, btnAddSub, btnToggle);
    head.append(inputs, actions);
    card.appendChild(head);

    const body = document.createElement('div');
    body.className = 'subgroups-body';

    (g.vaccines || []).forEach((v, vIdx) => {
      const subRow = document.createElement('div');
      subRow.className = `subgroup-row${v.active === false ? ' is-archived' : ''}`;

      const subHead = document.createElement('div');
      subHead.className = 'subgroup-head';

      const subInputs = document.createElement('div');
      subInputs.className = 'subgroup-inputs';

      const nameIn = document.createElement('input');
      nameIn.type = 'text';
      nameIn.className = 'ctrl ctrl-sm';
      nameIn.value = v.name || '';
      nameIn.placeholder = 'Subgrupo (ej. ANTI TETÁNICA)';
      nameIn.addEventListener('input', () => {
        v.name = nameIn.value;
        markDirty();
      });

      const colorWrap = document.createElement('label');
      colorWrap.className = 'color-swatch-select';
      colorWrap.textContent = 'Color: ';
      const colorSel = document.createElement('select');
      colorSel.className = 'ctrl ctrl-sm';
      for (const preset of COLOR_PRESETS) {
        const opt = document.createElement('option');
        opt.value = preset.value;
        opt.textContent = preset.label;
        colorSel.appendChild(opt);
      }
      if (v.color && !COLOR_PRESETS.some((p) => p.value.toUpperCase() === v.color.toUpperCase())) {
        const customOpt = document.createElement('option');
        customOpt.value = v.color;
        customOpt.textContent = v.color;
        colorSel.appendChild(customOpt);
      }
      colorSel.value = v.color || '';
      if (v.color) colorSel.style.backgroundColor = v.color;
      colorSel.addEventListener('change', () => {
        v.color = colorSel.value || undefined;
        colorSel.style.backgroundColor = colorSel.value || '';
        markDirty();
      });
      colorWrap.appendChild(colorSel);

      subInputs.append(nameIn, colorWrap);

      const subActions = document.createElement('div');
      subActions.className = 'group-actions';

      const sUp = document.createElement('button');
      sUp.type = 'button';
      sUp.className = 'btn btn-ghost btn-sm';
      sUp.textContent = '↑';
      sUp.disabled = vIdx === 0;
      sUp.addEventListener('click', () => moveItem(g.vaccines, vIdx, -1));

      const sDown = document.createElement('button');
      sDown.type = 'button';
      sDown.className = 'btn btn-ghost btn-sm';
      sDown.textContent = '↓';
      sDown.disabled = vIdx === g.vaccines.length - 1;
      sDown.addEventListener('click', () => moveItem(g.vaccines, vIdx, 1));

      const btnAddDose = document.createElement('button');
      btnAddDose.type = 'button';
      btnAddDose.className = 'btn btn-secondary btn-sm';
      btnAddDose.textContent = '+ Dosis';
      btnAddDose.addEventListener('click', () => {
        if (!Array.isArray(v.doses)) v.doses = [];
        const nextNum = String(v.doses.length + 1);
        v.doses.push({
          key: makeUniqueSlug(v.id || g.id),
          label: nextNum,
          active: true,
        });
        markDirty();
        renderGroups();
      });

      const sToggle = document.createElement('button');
      sToggle.type = 'button';
      sToggle.className = 'btn btn-ghost btn-sm';
      sToggle.textContent = v.active === false ? 'Reactivar' : 'Archivar';
      sToggle.addEventListener('click', () => {
        v.active = v.active === false;
        markDirty();
        renderGroups();
      });

      subActions.append(sUp, sDown, btnAddDose, sToggle);
      subHead.append(subInputs, subActions);
      subRow.appendChild(subHead);

      const dosesList = document.createElement('div');
      dosesList.className = 'doses-list';

      (v.doses || []).forEach((d, dIdx) => {
        const chip = document.createElement('div');
        chip.className = `dose-chip${d.active === false ? ' is-archived' : ''}`;

        const dIn = document.createElement('input');
        dIn.type = 'text';
        dIn.value = d.label || '';
        dIn.placeholder = 'Dosis';
        dIn.title = `Clave permanente: ${d.key}`;
        dIn.addEventListener('input', () => {
          d.label = dIn.value;
          markDirty();
        });

        const keyTag = document.createElement('span');
        keyTag.className = 'dose-key-tag';
        keyTag.textContent = d.key;
        keyTag.title = 'Clave interna inmutable en base de datos';

        const dLeft = document.createElement('button');
        dLeft.type = 'button';
        dLeft.className = 'btn btn-ghost btn-sm';
        dLeft.textContent = '←';
        dLeft.disabled = dIdx === 0;
        dLeft.addEventListener('click', () => moveItem(v.doses, dIdx, -1));

        const dRight = document.createElement('button');
        dRight.type = 'button';
        dRight.className = 'btn btn-ghost btn-sm';
        dRight.textContent = '→';
        dRight.disabled = dIdx === v.doses.length - 1;
        dRight.addEventListener('click', () => moveItem(v.doses, dIdx, 1));

        const dToggle = document.createElement('button');
        dToggle.type = 'button';
        dToggle.className = 'btn btn-ghost btn-sm';
        dToggle.textContent = d.active === false ? '↺' : '✕';
        dToggle.title = d.active === false ? 'Reactivar dosis' : 'Archivar dosis (conserva historial)';
        dToggle.addEventListener('click', () => {
          d.active = d.active === false;
          markDirty();
          renderGroups();
        });

        chip.append(dIn, dLeft, dRight, dToggle, keyTag);
        dosesList.appendChild(chip);
      });

      subRow.appendChild(dosesList);
      body.appendChild(subRow);
    });

    card.appendChild(body);
    frag.appendChild(card);
  });

  els.groupsContainer.replaceChildren(frag);
}

async function loadSchema() {
  const res = await fetch('/api/admin/schema', { cache: 'no-store' });
  if (!res.ok) return;
  const data = await res.json();
  schemaState.version = data.version;
  schemaState.groups = data.groups || [];
  schemaState.dirty = false;
  els.btnSaveSchema.textContent = 'Guardar cambios';
  renderGroups();
}

function formatDateTimeLocal(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleString('es-BO', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

async function loadLogs() {
  const params = new URLSearchParams();
  params.set('limit', '200');
  if (els.logActor.value.trim()) params.set('actor', els.logActor.value.trim());
  if (els.logAction.value) params.set('action', els.logAction.value);
  if (els.logFrom.value) params.set('from', els.logFrom.value);
  if (els.logTo.value) params.set('to', els.logTo.value);

  const res = await fetch(`/api/admin/logs?${params.toString()}`, { cache: 'no-store' });
  if (!res.ok) {
    showToast('No se pudieron cargar los logs de auditoría.');
    return;
  }
  const data = await res.json();
  const logs = Array.isArray(data.logs) ? data.logs : [];
  const frag = document.createDocumentFragment();

  if (logs.length === 0) {
    const tr = document.createElement('tr');
    const td = document.createElement('td');
    td.colSpan = 8;
    td.className = 'muted';
    td.textContent = 'No hay registros de auditoría para los filtros seleccionados.';
    tr.appendChild(td);
    frag.appendChild(tr);
  } else {
    for (const item of logs) {
      const tr = document.createElement('tr');

      const tdId = document.createElement('td');
      tdId.textContent = String(item.id);

      const tdTime = document.createElement('td');
      tdTime.style.whiteSpace = 'nowrap';
      tdTime.textContent = formatDateTimeLocal(item.createdAt);

      const tdActor = document.createElement('td');
      tdActor.textContent = item.actorUsername || '—';

      const tdRole = document.createElement('td');
      tdRole.textContent = ROLE_LABELS[item.actorRole] || item.actorRole || '—';

      const tdAction = document.createElement('td');
      const code = document.createElement('code');
      code.textContent = item.action;
      tdAction.appendChild(code);

      const tdSummary = document.createElement('td');
      tdSummary.textContent = item.summary || '';

      const tdDetails = document.createElement('td');
      if (item.details && Object.keys(item.details).length > 0) {
        const det = document.createElement('details');
        const sum = document.createElement('summary');
        sum.textContent = 'Ver JSON';
        const pre = document.createElement('pre');
        pre.className = 'log-details-pre';
        pre.textContent = JSON.stringify(item.details, null, 2);
        det.append(sum, pre);
        tdDetails.appendChild(det);
      } else {
        tdDetails.textContent = '—';
      }

      const tdIp = document.createElement('td');
      tdIp.textContent = item.ipAddress || '—';

      tr.append(tdId, tdTime, tdActor, tdRole, tdAction, tdSummary, tdDetails, tdIp);
      frag.appendChild(tr);
    }
  }
  els.logsTbody.replaceChildren(frag);
}

function renderUsers(users) {
  const frag = document.createDocumentFragment();
  for (const u of users) {
    const tr = document.createElement('tr');

    const tdUser = document.createElement('td');
    const strong = document.createElement('strong');
    strong.textContent = u.username;
    tdUser.appendChild(strong);
    if (u.mustChangePassword) {
      const note = document.createElement('div');
      note.className = 'muted small';
      note.textContent = 'Clave inicial';
      tdUser.appendChild(note);
    }

    const tdName = document.createElement('td');
    const nameIn = document.createElement('input');
    nameIn.type = 'text';
    nameIn.className = 'ctrl ctrl-sm';
    nameIn.value = u.fullName || '';
    tdName.appendChild(nameIn);

    const tdRole = document.createElement('td');
    const roleSel = document.createElement('select');
    roleSel.className = 'ctrl ctrl-sm';
    for (const [val, label] of Object.entries(ROLE_LABELS)) {
      const opt = document.createElement('option');
      opt.value = val;
      opt.textContent = label;
      roleSel.appendChild(opt);
    }
    roleSel.value = u.role;
    if (currentUser && u.username === currentUser.username) {
      roleSel.disabled = true;
      roleSel.title = 'No puedes cambiar tu propio rol activo';
    }
    tdRole.appendChild(roleSel);

    const tdActive = document.createElement('td');
    const activeChk = document.createElement('input');
    activeChk.type = 'checkbox';
    activeChk.checked = Boolean(u.active);
    if (currentUser && u.username === currentUser.username) {
      activeChk.disabled = true;
      activeChk.title = 'No puedes desactivar tu propia sesión';
    }
    tdActive.appendChild(activeChk);

    const tdPass = document.createElement('td');
    const passIn = document.createElement('input');
    passIn.type = 'password';
    passIn.className = 'ctrl ctrl-sm';
    passIn.placeholder = 'Dejar vacío si no cambia';
    passIn.autocomplete = 'new-password';
    tdPass.appendChild(passIn);

    const tdSave = document.createElement('td');
    const saveBtn = document.createElement('button');
    saveBtn.type = 'button';
    saveBtn.className = 'btn btn-secondary btn-sm';
    saveBtn.textContent = 'Guardar';
    saveBtn.addEventListener('click', async () => {
      const payload = {
        fullName: nameIn.value.trim(),
        role: roleSel.value,
        active: activeChk.checked,
      };
      if (passIn.value) {
        if (passIn.value.length < 6) {
          showToast('La nueva clave debe tener al menos 6 caracteres.');
          return;
        }
        payload.newPassword = passIn.value;
      }
      const res = await fetch(`/api/admin/users/${encodeURIComponent(u.username)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const out = await res.json().catch(() => ({}));
      if (!res.ok) {
        showToast(out.error || 'No se pudo actualizar el usuario.');
        return;
      }
      renderUsers(out.users || []);
      showToast(`Usuario "${u.username}" actualizado.`);
    });
    tdSave.appendChild(saveBtn);

    tr.append(tdUser, tdName, tdRole, tdActive, tdPass, tdSave);
    frag.appendChild(tr);
  }
  els.usersTbody.replaceChildren(frag);
}

async function loadUsersAndSettings() {
  if (currentUser?.role !== 'administrador') return;
  const [uRes, sRes] = await Promise.all([
    fetch('/api/admin/users', { cache: 'no-store' }),
    fetch('/api/admin/settings', { cache: 'no-store' }),
  ]);
  if (uRes.ok) {
    const uData = await uRes.json();
    renderUsers(uData.users || []);
  }
  if (sRes.ok) {
    const sData = await sRes.json();
    if (sData.idleTimeoutMinutes) {
      els.idleMinutes.value = String(sData.idleTimeoutMinutes);
    }
  }
}

function activateTab(tabName) {
  for (const btn of els.tabButtons) {
    const active = btn.dataset.tab === tabName;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-selected', String(active));
  }
  for (const [key, panel] of Object.entries(els.tabPanels)) {
    panel.classList.toggle('is-hidden', key !== tabName);
  }
  if (tabName === 'logs') loadLogs();
  if (tabName === 'admin') loadUsersAndSettings();
}

async function init() {
  const res = await fetch('/api/auth/me', { cache: 'no-store' });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.authenticated) {
    redirectToLogin(data?.reason === 'timeout' ? 'timeout' : '');
    return;
  }

  currentUser = data.user;
  if (currentUser.role === 'registrador') {
    window.location.replace('/');
    return;
  }

  els.userName.textContent = currentUser.fullName || currentUser.username;
  els.userRole.textContent = ROLE_LABELS[currentUser.role] || currentUser.role;
  els.userRole.dataset.role = currentUser.role;
  els.mustChangeBanner.classList.toggle('is-hidden', !currentUser.mustChangePassword);

  const isAdmin = currentUser.role === 'administrador';
  els.tabBtnAdmin.classList.toggle('is-hidden', !isAdmin);

  els.panelView.classList.remove('is-hidden');

  idleMonitor = startIdleMonitor({
    timeoutMinutes: currentUser.idleTimeoutMinutes || 15,
    onWarn: (secs) => showToast(`Sesión inactiva: se cerrará en ~${secs} s si no hay actividad.`),
  });

  await loadSchema();
}

for (const btn of els.tabButtons) {
  btn.addEventListener('click', () => {
    const target = btn.dataset.tab;
    if (target === 'admin' && currentUser?.role !== 'administrador') return;
    activateTab(target);
  });
}

els.btnLogout.addEventListener('click', () => logoutAndRedirect('logout'));

els.btnAddGroup.addEventListener('click', () => {
  const gId = makeUniqueSlug('grp');
  schemaState.groups.push({
    id: gId,
    label: 'NUEVO GRUPO',
    shortLabel: 'Nuevo',
    active: true,
    vaccines: [
      {
        id: `${gId}_sub_1`,
        name: 'NUEVA VACUNA',
        color: '',
        active: true,
        doses: [{ key: makeUniqueSlug(`${gId}_sub_1`), label: '1', active: true }],
      },
    ],
  });
  markDirty();
  renderGroups();
  window.scrollTo({ top: document.body.scrollHeight, behavior: 'smooth' });
});

els.btnSaveSchema.addEventListener('click', async () => {
  const res = await fetch('/api/admin/schema', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ groups: schemaState.groups }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    showToast(data.error || 'Error al guardar esquema.');
    return;
  }
  schemaState.version = data.version;
  schemaState.groups = data.groups;
  schemaState.dirty = false;
  els.btnSaveSchema.textContent = 'Guardar cambios';
  renderGroups();
  showToast(`Esquema guardado (v${data.version}). Registros anteriores intactos.`);
});

els.logsFilterForm.addEventListener('submit', (e) => {
  e.preventDefault();
  loadLogs();
});

els.btnLogsClear.addEventListener('click', () => {
  els.logActor.value = '';
  els.logAction.value = '';
  els.logFrom.value = '';
  els.logTo.value = '';
  loadLogs();
});

els.createUserForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const res = await fetch('/api/admin/users', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      username: els.newUsername.value.trim(),
      fullName: els.newFullName.value.trim(),
      role: els.newRole.value,
      password: els.newPassword.value,
    }),
  });
  const out = await res.json().catch(() => ({}));
  if (!res.ok) {
    showToast(out.error || 'No se pudo crear el usuario.');
    return;
  }
  els.createUserForm.reset();
  renderUsers(out.users || []);
  showToast('Usuario creado correctamente.');
});

els.settingsForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const mins = Number(els.idleMinutes.value);
  const res = await fetch('/api/admin/settings', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ idleTimeoutMinutes: mins }),
  });
  const out = await res.json().catch(() => ({}));
  if (!res.ok) {
    showToast(out.error || 'No se pudo guardar el tiempo de inactividad.');
    return;
  }
  els.idleMinutes.value = String(out.idleTimeoutMinutes);
  if (idleMonitor) idleMonitor.setTimeoutMinutes(out.idleTimeoutMinutes);
  showToast(`Autologout configurado a ${out.idleTimeoutMinutes} minuto(s).`);
});

els.purgeForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const confirmText = els.purgeConfirmText.value.trim();
  const password = els.purgeAdminPass.value;
  if (confirmText !== 'BORRAR TODO') {
    showToast('Debes escribir exactamente BORRAR TODO.');
    return;
  }
  if (!window.confirm('CONFIRMACIÓN FINAL: ¿Eliminar TODOS los registros de pacientes? Los logs de auditoría se conservarán intactos.')) {
    return;
  }
  const res = await fetch('/api/admin/purge-records', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ confirmText, password }),
  });
  const out = await res.json().catch(() => ({}));
  if (!res.ok) {
    showToast(out.error || 'No se pudo ejecutar la limpieza anual.');
    return;
  }
  clearSensitiveLocalCache();
  els.purgeForm.reset();
  showToast(`Limpieza anual completada: ${out.deletedCount} registro(s) eliminado(s). Logs conservados.`);
});

els.passwordForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  els.passMsg.textContent = '';
  if (els.newPass.value !== els.repPass.value) {
    els.passMsg.textContent = 'Las contraseñas nuevas no coinciden.';
    return;
  }
  const res = await fetch('/api/auth/password', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      currentPassword: els.curPass.value,
      newPassword: els.newPass.value,
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    els.passMsg.textContent = data.error || 'No se pudo actualizar la contraseña.';
    return;
  }
  els.curPass.value = '';
  els.newPass.value = '';
  els.repPass.value = '';
  els.mustChangeBanner.classList.add('is-hidden');
  els.passMsg.textContent = 'Contraseña actualizada correctamente.';
  showToast('Contraseña actualizada.');
});

init();
