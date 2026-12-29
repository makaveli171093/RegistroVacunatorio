const els = {
  loginView: document.getElementById('login-view'),
  panelView: document.getElementById('panel-view'),
  loginForm: document.getElementById('login-form'),
  loginUser: document.getElementById('login-user'),
  loginPass: document.getElementById('login-pass'),
  loginError: document.getElementById('login-error'),
  btnLogout: document.getElementById('btn-logout'),
  mustChangeBanner: document.getElementById('must-change-banner'),
  versionBadge: document.getElementById('schema-version-badge'),
  countsBadge: document.getElementById('schema-counts-badge'),
  btnAddGroup: document.getElementById('btn-add-group'),
  btnSaveSchema: document.getElementById('btn-save-schema'),
  groupsContainer: document.getElementById('groups-container'),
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
  toastTimer = setTimeout(() => els.toast.classList.add('is-hidden'), 3200);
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
  if (res.status === 401) {
    showLogin();
    return;
  }
  const data = await res.json();
  schemaState.version = data.version;
  schemaState.groups = data.groups || [];
  schemaState.dirty = false;
  els.btnSaveSchema.textContent = 'Guardar cambios';
  renderGroups();
}

function showLogin() {
  els.loginView.classList.remove('is-hidden');
  els.panelView.classList.add('is-hidden');
  els.btnLogout.classList.add('is-hidden');
}

function showPanel(mustChangePassword) {
  els.loginView.classList.add('is-hidden');
  els.panelView.classList.remove('is-hidden');
  els.btnLogout.classList.remove('is-hidden');
  els.mustChangeBanner.classList.toggle('is-hidden', !mustChangePassword);
  loadSchema();
}

async function checkSession() {
  const res = await fetch('/api/admin/me', { cache: 'no-store' });
  const data = await res.json();
  if (data.authenticated) {
    showPanel(data.mustChangePassword);
  } else {
    showLogin();
  }
}

els.loginForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  els.loginError.classList.add('is-hidden');
  const res = await fetch('/api/admin/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      username: els.loginUser.value.trim(),
      password: els.loginPass.value,
    }),
  });
  const data = await res.json();
  if (!res.ok) {
    els.loginError.textContent = data.error || 'Error de autenticación';
    els.loginError.classList.remove('is-hidden');
    return;
  }
  els.loginPass.value = '';
  showPanel(data.mustChangePassword);
});

els.btnLogout.addEventListener('click', async () => {
  await fetch('/api/admin/logout', { method: 'POST' });
  showLogin();
});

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
  if (res.status === 401) {
    showLogin();
    return;
  }
  const data = await res.json();
  if (!res.ok) {
    showToast(data.error || 'Error al guardar esquema');
    return;
  }
  schemaState.version = data.version;
  schemaState.groups = data.groups;
  schemaState.dirty = false;
  els.btnSaveSchema.textContent = 'Guardar cambios';
  renderGroups();
  showToast(`Esquema guardado (v${data.version}). Registros anteriores intactos.`);
});

els.passwordForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (els.newPass.value !== els.repPass.value) {
    els.passMsg.textContent = 'Las contraseñas nuevas no coinciden.';
    return;
  }
  const res = await fetch('/api/admin/password', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      currentPassword: els.curPass.value,
      newPassword: els.newPass.value,
    }),
  });
  const data = await res.json();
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

checkSession();
