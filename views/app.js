import {
  DEFAULT_CONFIG,
  VACCINE_GROUPS,
  getActiveSchemaGroups,
  resolveReportGroups,
  flattenVaccineColumns,
  computeAgeParts,
  formatAge,
  getSuggestedGroupIds,
  getLocalTodayISO,
} from '/shared/schema.js';

const LS_RECORDS_KEY = 'cps_vacunas_records_v1';
const LS_CONFIG_KEY = 'cps_vacunas_config_v1';

import {
  clearSensitiveLocalCache,
  installAuthFetchGuard,
  logoutAndRedirect,
  redirectToLogin,
  ROLE_LABELS,
  startIdleMonitor,
} from '/session.js';

installAuthFetchGuard();

const state = {
  user: null,
  idleMonitor: null,
  storageMode: 'disk', // 'disk' | 'local'
  config: { ...DEFAULT_CONFIG },
  groups: getActiveSchemaGroups(VACCINE_GROUPS),
  allGroups: VACCINE_GROUPS,
  activeDisplayGroups: getActiveSchemaGroups(VACCINE_GROUPS),
  vaccineColumns: flattenVaccineColumns(getActiveSchemaGroups(VACCINE_GROUPS)),
  records: [],
  filterMode: 'today', // 'today' | 'month' | 'range' | 'all'
  filterDate: getLocalTodayISO(),
  filterMonth: getLocalTodayISO().slice(0, 7),
  filterFrom: getLocalTodayISO().slice(0, 8) + '01',
  filterTo: getLocalTodayISO(),
  searchQuery: '',
  sortOrder: 'asc', // 'asc' | 'desc'
  activeRowId: null,
  suggestedGroupIds: [],
  pendingDeleteId: null,
  reportMode: 'month',
};

const els = {
  hdrOrg: document.getElementById('hdr-org'),
  hdrTitle: document.getElementById('hdr-title'),
  hdrRegional: document.getElementById('hdr-regional'),
  hdrLicenciada: document.getElementById('hdr-licenciada'),
  hdrHorario: document.getElementById('hdr-horario'),
  modeToday: document.getElementById('mode-today'),
  modeMonth: document.getElementById('mode-month'),
  modeRange: document.getElementById('mode-range'),
  modeAll: document.getElementById('mode-all'),
  wrapDatePicker: document.getElementById('wrap-date-picker'),
  wrapMonthPicker: document.getElementById('wrap-month-picker'),
  wrapRangePicker: document.getElementById('wrap-range-picker'),
  filterDate: document.getElementById('filter-date'),
  filterMonth: document.getElementById('filter-month'),
  filterFrom: document.getElementById('filter-from'),
  filterTo: document.getElementById('filter-to'),
  searchInput: document.getElementById('search-input'),
  btnSortDate: document.getElementById('btn-sort-date'),
  statPatients: document.getElementById('stat-patients'),
  statDoses: document.getElementById('stat-doses'),
  statF: document.getElementById('stat-f'),
  statM: document.getElementById('stat-m'),
  saveStatus: document.getElementById('save-status'),
  jumpPills: document.getElementById('jump-pills'),
  tableWrapper: document.getElementById('table-wrapper'),
  table: document.getElementById('vaccine-table'),
  colgroup: document.getElementById('table-colgroup'),
  thead: document.getElementById('table-head'),
  tbody: document.getElementById('table-body'),
  tfoot: document.getElementById('table-foot'),
  btnNewRow: document.getElementById('btn-new-row'),
  btnExportExcel: document.getElementById('btn-export-excel'),
  btnExportCsv: document.getElementById('btn-export-csv'),
  btnPrint: document.getElementById('btn-print'),
  configDialog: document.getElementById('config-dialog'),
  configForm: document.getElementById('config-form'),
  cfgRegional: document.getElementById('cfg-regional'),
  cfgLic1: document.getElementById('cfg-lic1'),
  cfgLic2: document.getElementById('cfg-lic2'),
  cfgHorario: document.getElementById('cfg-horario'),
  btnExportJson: document.getElementById('btn-export-json'),
  importJsonInput: document.getElementById('import-json-input'),
  deleteDialog: document.getElementById('delete-dialog'),
  deleteDesc: document.getElementById('delete-desc'),
  summaryDialog: document.getElementById('summary-dialog'),
  summaryBody: document.getElementById('summary-body'),
  reportsDialog: document.getElementById('reports-dialog'),
  repModeMonth: document.getElementById('rep-mode-month'),
  repModeRange: document.getElementById('rep-mode-range'),
  repWrapMonth: document.getElementById('rep-wrap-month'),
  repWrapRange: document.getElementById('rep-wrap-range'),
  repMonth: document.getElementById('rep-month'),
  repFrom: document.getElementById('rep-from'),
  repTo: document.getElementById('rep-to'),
  repRefresh: document.getElementById('rep-refresh'),
  repKpis: document.getElementById('rep-kpis'),
  repBody: document.getElementById('rep-body'),
  repApplyGrid: document.getElementById('rep-apply-grid'),
  repExportCsv: document.getElementById('rep-export-csv'),
  repExportXlsx: document.getElementById('rep-export-xlsx'),
  toastRegion: document.getElementById('toast-region'),
  srLive: document.getElementById('sr-live'),
};

const saveTimers = new Map();
const syncStates = new Map(); // id -> { createdOnServer, inFlight, dirty, promise }
const deletedIds = new Set();

function isValidIsoDate(str) {
  if (!str || !/^\d{4}-\d{2}-\d{2}$/.test(str)) return false;
  const [y, m, d] = str.split('-').map(Number);
  if (y < 1900 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function formatIsoInputLive(raw) {
  const str = String(raw || '');
  if (/[-/]/.test(str)) {
    const parts = str.split(/[-/]/).slice(0, 3);
    const clean = parts.map((p, idx) => p.replace(/\D/g, '').slice(0, idx === 0 ? 4 : 2));
    return clean.join('-');
  }
  const digits = str.replace(/\D/g, '').slice(0, 8);
  if (digits.length <= 4) return digits;
  if (digits.length <= 6) return `${digits.slice(0, 4)}-${digits.slice(4)}`;
  return `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6)}`;
}

function normalizeFlexibleIsoDate(raw) {
  const m = String(raw || '').trim().match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
  if (!m) return null;
  const iso = `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  return isValidIsoDate(iso) ? iso : null;
}

function attachIsoDateMask(input, onDateUpdate) {
  input.type = 'text';
  input.inputMode = 'numeric';
  input.placeholder = 'yyyy-mm-dd';
  input.maxLength = 10;
  input.autocorrect = 'off';
  input.spellcheck = false;

  let lastCommitted = input.value.trim();

  const emitIfChanged = (val) => {
    if (val === lastCommitted) return;
    lastCommitted = val;
    onDateUpdate(val);
  };

  const commitIfValid = () => {
    const val = input.value.trim();
    if (val === '') {
      input.setCustomValidity('');
      emitIfChanged('');
      return;
    }
    const normalized = normalizeFlexibleIsoDate(val);
    if (normalized) {
      input.value = normalized;
      input.setCustomValidity('');
      emitIfChanged(normalized);
    } else {
      input.setCustomValidity('Fecha inválida (use yyyy-mm-dd)');
    }
  };

  input.addEventListener('input', () => {
    const formatted = formatIsoInputLive(input.value);
    if (input.value !== formatted) {
      input.value = formatted;
    }
    if (formatted === '') {
      input.setCustomValidity('');
      emitIfChanged('');
      return;
    }
    if (/^\d{4}-\d{2}-\d{2}$/.test(formatted)) {
      if (isValidIsoDate(formatted)) {
        input.setCustomValidity('');
        emitIfChanged(formatted);
      } else {
        input.setCustomValidity('Fecha inválida (use yyyy-mm-dd)');
      }
    } else {
      input.setCustomValidity('');
    }
  });

  input.addEventListener('blur', commitIfValid);
  input.dataset.hasDateMask = '1';
  input._commitDate = commitIfValid;
}

/* ---------------- Utilidades UI / Notificaciones ---------------- */

function announce(msg) {
  if (typeof document.ariaNotify === 'function') {
    document.ariaNotify(msg);
  } else {
    els.srLive.textContent = '';
    requestAnimationFrame(() => {
      els.srLive.textContent = msg;
    });
  }
}

function showToast(message) {
  if (document.querySelector('dialog[open]')) {
    announce(message);
    return;
  }
  const toast = document.createElement('div');
  toast.className = 'toast-item';
  toast.setAttribute('popover', 'manual');

  const span = document.createElement('span');
  span.textContent = message;

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'toast-close';
  closeBtn.setAttribute('aria-label', 'Cerrar notificación');
  closeBtn.textContent = '✕';

  toast.append(span, closeBtn);
  els.toastRegion.appendChild(toast);

  const removeToast = () => {
    try {
      if (typeof toast.hidePopover === 'function' && toast.matches(':popover-open')) {
        toast.hidePopover();
      }
    } catch {
      // ignore
    }
    toast.remove();
  };

  closeBtn.addEventListener('click', removeToast);

  try {
    if (typeof toast.showPopover === 'function') {
      toast.showPopover();
    } else {
      toast.classList.add(':popover-open');
    }
  } catch {
    toast.classList.add(':popover-open');
  }

  announce(message);

  let timer = setTimeout(removeToast, 3200);
  toast.addEventListener('focusin', () => clearTimeout(timer));
  toast.addEventListener('focusout', () => {
    timer = setTimeout(removeToast, 2000);
  });
}

function setSaveBadge(status) {
  if (status === 'saving') {
    els.saveStatus.textContent = 'Guardando...';
    els.saveStatus.className = 'save-badge is-saving';
    return;
  }
  if (state.storageMode === 'disk') {
    els.saveStatus.textContent = 'PostgreSQL activo';
    els.saveStatus.className = 'save-badge';
  } else {
    els.saveStatus.textContent = 'Guardado local';
    els.saveStatus.className = 'save-badge is-local';
  }
}

/* ---------------- Capa de datos (API disco + respaldo localStorage) ---------------- */

async function loadBootstrap() {
  try {
    const res = await fetch('/api/bootstrap', { cache: 'no-store' });
    if (res.status === 401) {
      let reason = '';
      try {
        const errData = await res.json();
        if (errData?.reason === 'timeout') reason = 'timeout';
      } catch {
        // ignore
      }
      redirectToLogin(reason);
      return;
    }
    if (!res.ok) throw new Error('API no disponible');
    const data = await res.json();
    state.storageMode = 'disk';
    state.user = data.user || null;
    state.config = { ...DEFAULT_CONFIG, ...(data.config || {}) };
    if (data.schema?.allGroups) {
      state.allGroups = data.schema.allGroups;
      state.groups = getActiveSchemaGroups(data.schema.allGroups);
      state.activeDisplayGroups = state.groups;
      state.vaccineColumns = flattenVaccineColumns(state.groups);
    }
    state.records = Array.isArray(data.records) ? data.records : [];
    syncStates.clear();
    for (const r of state.records) {
      syncStates.set(r.id, { createdOnServer: true, inFlight: false, dirty: false });
    }
    localStorage.setItem(LS_CONFIG_KEY, JSON.stringify(state.config));
    localStorage.setItem(LS_RECORDS_KEY, JSON.stringify(state.records));
    applyUserRoleUI();
  } catch {
    if (!state.user) {
      clearSensitiveLocalCache();
      redirectToLogin();
      return;
    }
    state.storageMode = 'local';
    try {
      const savedCfg = JSON.parse(localStorage.getItem(LS_CONFIG_KEY) || 'null');
      const savedRecs = JSON.parse(localStorage.getItem(LS_RECORDS_KEY) || 'null');
      state.config = { ...DEFAULT_CONFIG, ...(savedCfg || {}) };
      state.records = Array.isArray(savedRecs) ? savedRecs : [];
    } catch {
      state.config = { ...DEFAULT_CONFIG };
      state.records = [];
    }
  }
  setSaveBadge('saved');
}

function applyUserRoleUI() {
  const user = state.user;
  if (!user) return;
  const userNameEl = document.getElementById('hdr-user-name');
  const mobileUserEl = document.getElementById('mobile-user-mini');
  const userRoleEl = document.getElementById('hdr-user-role');
  const adminLinkEl = document.getElementById('btn-admin-link');
  const cfgBtnEl = document.getElementById('btn-config');

  if (userNameEl) userNameEl.textContent = user.fullName || user.username;
  if (mobileUserEl) mobileUserEl.textContent = user.username || user.fullName;
  if (userRoleEl) {
    userRoleEl.textContent = ROLE_LABELS[user.role] || user.role;
    userRoleEl.dataset.role = user.role;
  }

  const isRespOrAdmin = user.role === 'responsable' || user.role === 'administrador';
  if (cfgBtnEl) cfgBtnEl.classList.toggle('is-hidden', !isRespOrAdmin);
  if (adminLinkEl) {
    adminLinkEl.classList.toggle('is-hidden', !isRespOrAdmin);
    adminLinkEl.textContent = user.role === 'administrador' ? 'Admin / Seguridad' : 'Vacunas y Logs';
  }

  if (user.mustChangePassword) {
    showToast('Seguridad: cambia tu contraseña inicial desde "Mi clave".');
  }

  if (!state.idleMonitor) {
    state.idleMonitor = startIdleMonitor({
      timeoutMinutes: user.idleTimeoutMinutes || 15,
      onWarn: (secs) => showToast(`Sesión inactiva: se cerrará en ~${secs} s si no registras actividad.`),
    });
  } else {
    state.idleMonitor.setTimeoutMinutes(user.idleTimeoutMinutes || 15);
  }
}

function syncLocalStorage() {
  try {
    localStorage.setItem(LS_RECORDS_KEY, JSON.stringify(state.records));
    localStorage.setItem(LS_CONFIG_KEY, JSON.stringify(state.config));
  } catch {
    // ignore quota error
  }
}

async function flushRecordSync(record) {
  const id = record.id;
  if (!id || deletedIds.has(id)) return;
  let st = syncStates.get(id);
  if (!st) {
    st = { createdOnServer: false, inFlight: false, dirty: false, promise: null };
    syncStates.set(id, st);
  }
  if (st.inFlight) {
    st.dirty = true;
    return st.promise;
  }
  if (state.storageMode !== 'disk') {
    syncLocalStorage();
    setSaveBadge('saved');
    return;
  }

  st.inFlight = true;
  st.dirty = false;
  setSaveBadge('saving');
  syncLocalStorage();

  st.promise = (async () => {
    try {
      const isNew = !st.createdOnServer;
      const url = isNew ? '/api/records' : `/api/records/${encodeURIComponent(id)}`;
      const method = isNew ? 'POST' : 'PUT';
      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(record),
      });
      if (res.status === 401) {
        redirectToLogin('timeout');
        return;
      }
      if (!res.ok) throw new Error('Error al guardar');
      await res.json();
      st.createdOnServer = true;
    } catch {
      showToast('No se pudo sincronizar con el servidor; guardado localmente.');
      state.storageMode = 'local';
    } finally {
      st.inFlight = false;
      if (deletedIds.has(id)) {
        try {
          await fetch(`/api/records/${encodeURIComponent(id)}`, { method: 'DELETE' });
        } catch {
          // ignore
        }
        setSaveBadge('saved');
      } else if (st.dirty && state.records.some((r) => r.id === id)) {
        await flushRecordSync(record);
      } else {
        setSaveBadge('saved');
      }
    }
  })();

  return st.promise;
}

function scheduleSave(record, immediate = false) {
  if (!record.id || deletedIds.has(record.id)) return;
  syncLocalStorage();
  if (saveTimers.has(record.id)) {
    clearTimeout(saveTimers.get(record.id));
    saveTimers.delete(record.id);
  }
  if (immediate) {
    flushRecordSync(record);
    return;
  }
  setSaveBadge('saving');
  const t = setTimeout(() => {
    saveTimers.delete(record.id);
    flushRecordSync(record);
  }, 280);
  saveTimers.set(record.id, t);
}

async function deleteRecordById(id) {
  deletedIds.add(id);
  if (saveTimers.has(id)) {
    clearTimeout(saveTimers.get(id));
    saveTimers.delete(id);
  }
  const st = syncStates.get(id);
  state.records = state.records.filter((r) => r.id !== id);
  syncLocalStorage();
  renderBody();
  updateTotalsAndStats();

  if (state.storageMode === 'disk') {
    try {
      if (st?.inFlight && st.promise) await st.promise;
      await fetch(`/api/records/${encodeURIComponent(id)}`, { method: 'DELETE' });
    } catch {
      // ignore
    }
  }
  syncStates.delete(id);
  showToast('Registro eliminado.');
}

/* ---------------- Filtrado ---------------- */

function getFilteredRecords() {
  const q = state.searchQuery.trim().toLowerCase();
  const filtered = state.records.filter((r) => {
    if (state.filterMode === 'today' && state.filterDate) {
      if (r.fecha !== state.filterDate) return false;
    } else if (state.filterMode === 'month' && state.filterMonth) {
      if (!r.fecha || !r.fecha.startsWith(state.filterMonth)) return false;
    } else if (state.filterMode === 'range') {
      if (state.filterFrom && (!r.fecha || r.fecha < state.filterFrom)) return false;
      if (state.filterTo && (!r.fecha || r.fecha > state.filterTo)) return false;
    }
    if (q) {
      const hay = `${r.nombre || ''} ${r.ciCelular || ''} ${r.nota || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const dir = state.sortOrder === 'desc' ? -1 : 1;
  return filtered.sort((a, b) => {
    const fa = a.fecha || '';
    const fb = b.fecha || '';
    if (!fa && !fb) return 0;
    if (!fa) return 1;
    if (!fb) return -1;
    if (fa !== fb) return fa < fb ? -1 * dir : 1 * dir;
    const ca = a.createdAt || '';
    const cb = b.createdAt || '';
    if (ca === cb) return 0;
    return ca < cb ? -1 * dir : 1 * dir;
  });
}

function getDisplayGroups() {
  if (state.filterMode === 'today') return state.groups;
  return resolveReportGroups(state.allGroups, getFilteredRecords());
}

function rebuildTableStructure() {
  const groups = getDisplayGroups();
  state.activeDisplayGroups = groups;
  state.vaccineColumns = flattenVaccineColumns(groups);
  buildTableHeaderAndJumpBar(groups);
  buildTableFooter(groups);
}

function getDefaultRowDate() {
  if (state.filterMode === 'today' && state.filterDate) return state.filterDate;
  return getLocalTodayISO();
}

/* ---------------- Construcción de Encabezados y Barra de Salto ---------------- */

function renderConfigHeader() {
  const c = state.config;
  els.hdrOrg.textContent = `${c.institucion} · ${c.departamental}`;
  els.hdrTitle.textContent = c.titulo;
  els.hdrRegional.textContent = c.regional || '—';
  els.hdrLicenciada.textContent = [c.licenciada1, c.licenciada2].filter(Boolean).join(' / ') || '—';
  els.hdrHorario.textContent = c.horario || '—';
  updatePrintBanner();
}

function getActiveFilterPrintLabel() {
  if (state.filterMode === 'today' && state.filterDate) {
    return `FECHA: ${state.filterDate}`;
  }
  if (state.filterMode === 'month' && state.filterMonth) {
    return `MES: ${state.filterMonth}`;
  }
  if (state.filterMode === 'range') {
    return `RANGO: ${state.filterFrom || '...'} a ${state.filterTo || '...'}`;
  }
  return 'REGISTRO COMPLETO';
}

function formatDateIsoDisplay(iso) {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return '';
  return iso;
}

function updatePrintBanner() {
  const banner = els.thead.querySelector('.print-banner-row');
  if (!banner) return;
  const c = state.config;
  const lic = [c.licenciada1, c.licenciada2].filter(Boolean).join(' / ') || '—';
  banner.querySelector('.pb-org').textContent = c.institucion;
  banner.querySelector('.pb-dept').textContent = c.departamental;
  banner.querySelector('.pb-title').textContent = c.titulo;
  banner.querySelector('.pb-regional').textContent = c.regional || '—';
  banner.querySelector('.pb-lic').textContent = lic;
  banner.querySelector('.pb-horario').textContent = c.horario || '—';
  banner.querySelector('.pb-fecha').textContent = getActiveFilterPrintLabel();
}

function buildTableHeaderAndJumpBar(groups = state.groups) {
  const cols = flattenVaccineColumns(groups);
  // Colgroup explícito para que table-layout: fixed respete cada ancho incluso en impresión
  const colClasses = [
    'col-num',
    'col-fecha',
    'col-ci',
    'col-nombre',
    'col-fnac',
    'col-edad',
    'col-sex-f',
    'col-sex-m',
  ];
  for (const g of groups) {
    for (const v of g.vaccines) {
      for (let i = 0; i < v.doses.length; i++) {
        colClasses.push(g.singleRowHeader ? 'col-vax-wide' : 'col-vax');
      }
    }
  }
  const colEls = colClasses.map((cls) => {
    const col = document.createElement('col');
    col.className = cls;
    return col;
  });
  els.colgroup.replaceChildren(...colEls);

  // Fila 0 (solo impresión): Encabezado institucional repetido en cada página
  const trBanner = document.createElement('tr');
  trBanner.className = 'print-banner-row';
  const thBanner = document.createElement('th');
  thBanner.colSpan = 8 + cols.length;
  thBanner.className = 'print-banner-cell';
  thBanner.innerHTML = `
    <div class="print-banner-grid">
      <div class="pb-left">
        <img src="/assets/logo-cps.png" alt="" class="pb-logo" width="34" height="34" />
        <div>
          <div class="pb-org"></div>
          <div class="pb-dept"></div>
        </div>
      </div>
      <div class="pb-center">
        <div class="pb-title"></div>
      </div>
      <div class="pb-right">
        <div><span>REGIONAL:</span> <strong class="pb-regional"></strong></div>
        <div><span>LICENCIADA:</span> <strong class="pb-lic"></strong></div>
        <div><span>HORARIO:</span> <strong class="pb-horario"></strong></div>
        <div><strong class="pb-fecha"></strong></div>
      </div>
    </div>
  `;
  trBanner.appendChild(thBanner);

  // Fila 1: columnas fijas + grupos de edad
  const tr1 = document.createElement('tr');
  tr1.className = 'hdr-row-groups';
  const fixedSpecs = [
    { label: 'N°', cls: 'col-num sticky-col sticky-num', rowspan: 3 },
    { label: 'FECHA', cls: 'col-fecha print-vertical-hdr is-sortable', rowspan: 3, sortableDate: true },
    { label: 'C.I. O CELULAR', cls: 'col-ci print-vertical-hdr', rowspan: 3 },
    { label: 'NOMBRE Y APELLIDO', cls: 'col-nombre sticky-col sticky-nombre', rowspan: 3 },
    { label: 'FECHA DE NACIMIENTO', cls: 'col-fnac print-vertical-hdr', rowspan: 3 },
    { label: 'EDAD', cls: 'col-edad sticky-col sticky-edad print-vertical-hdr', rowspan: 3 },
    { label: 'SEXO', cls: 'sticky-col sticky-sex-f group-end', colspan: 2, rowspan: 2 },
  ];

  for (const spec of fixedSpecs) {
    const th = document.createElement('th');
    th.scope = 'col';
    th.className = spec.cls;
    if (spec.rowspan) th.rowSpan = spec.rowspan;
    if (spec.colspan) th.colSpan = spec.colspan;
    const span = document.createElement('span');
    span.className = 'hdr-text';
    span.textContent = spec.label;
    th.appendChild(span);
    if (spec.sortableDate) {
      const arrow = document.createElement('span');
      arrow.className = 'sort-arrow';
      arrow.id = 'hdr-sort-arrow';
      arrow.textContent = state.sortOrder === 'desc' ? '↓' : '↑';
      th.appendChild(arrow);
      th.title = 'Clic para ordenar por fecha';
      th.addEventListener('click', toggleDateSort);
    }
    tr1.appendChild(th);
  }

  els.jumpPills.innerHTML = '';

  for (const g of groups) {
    const spanCount = g.vaccines.reduce((acc, v) => acc + v.doses.length, 0);
    const th = document.createElement('th');
    th.scope = 'col';
    th.className = 'hdr-group';
    th.dataset.groupId = g.id;
    const textSpan = document.createElement('span');
    textSpan.className = 'hdr-text';
    textSpan.textContent = g.label;
    th.appendChild(textSpan);
    if (g.singleRowHeader) {
      th.rowSpan = 3;
      th.classList.add('col-vax-wide', 'print-vertical-hdr');
    } else if (spanCount > 1) {
      th.colSpan = spanCount;
    }
    tr1.appendChild(th);

    // Botón en la barra de salto rápido
    const pill = document.createElement('button');
    pill.type = 'button';
    pill.className = 'jump-pill';
    pill.dataset.groupId = g.id;
    pill.textContent = g.shortLabel;
    pill.title = `Ir a ${g.label}`;
    pill.addEventListener('click', () => scrollToGroup(g.id));
    els.jumpPills.appendChild(pill);
  }

  // Fila 2: Vacunas
  const tr2 = document.createElement('tr');
  tr2.className = 'hdr-row-vaccines';
  for (const g of groups) {
    if (g.singleRowHeader) continue;
    g.vaccines.forEach((v, vIdx) => {
      const th = document.createElement('th');
      th.scope = 'col';
      th.className = 'hdr-vax';
      if (v.doses.length > 1) th.colSpan = v.doses.length;
      else th.classList.add('print-vertical-hdr');
      if (vIdx === g.vaccines.length - 1) th.classList.add('group-end');
      if (v.color) th.style.backgroundColor = v.color;
      const textSpan = document.createElement('span');
      textSpan.className = 'hdr-text';
      textSpan.textContent = v.name;
      th.appendChild(textSpan);
      tr2.appendChild(th);
    });
  }

  // Fila 3: F, M y Dosis
  const tr3 = document.createElement('tr');
  tr3.className = 'hdr-row-doses';
  const thF = document.createElement('th');
  thF.scope = 'col';
  thF.className = 'col-sex-f sticky-col sticky-sex-f';
  thF.textContent = 'F';
  const thM = document.createElement('th');
  thM.scope = 'col';
  thM.className = 'col-sex-m sticky-col sticky-sex-m';
  thM.textContent = 'M';
  tr3.append(thF, thM);

  for (const g of groups) {
    if (g.singleRowHeader) continue;
    g.vaccines.forEach((v, vIdx) => {
      v.doses.forEach((d, dIdx) => {
        const th = document.createElement('th');
        th.scope = 'col';
        th.className = 'hdr-dose col-vax';
        if (d.label.length > 2) th.classList.add('print-vertical-hdr');
        const isGroupEnd = vIdx === g.vaccines.length - 1 && dIdx === v.doses.length - 1;
        if (isGroupEnd) th.classList.add('group-end');
        const c = d.color || v.color;
        if (c) th.style.backgroundColor = c;
        const textSpan = document.createElement('span');
        textSpan.className = 'hdr-text';
        textSpan.textContent = d.label;
        th.appendChild(textSpan);
        th.title = `${g.label} · ${v.name} (${d.label})`;
        tr3.appendChild(th);
      });
    });
  }

  els.thead.replaceChildren(trBanner, tr1, tr2, tr3);
  updatePrintBanner();
}

function buildTableFooter(groups = state.groups) {
  const tr = document.createElement('tr');

  const tdNum = document.createElement('td');
  tdNum.className = 'col-num sticky-col sticky-num';
  tdNum.textContent = 'Σ';

  const tdFecha = document.createElement('td');
  tdFecha.className = 'col-fecha';

  const tdCi = document.createElement('td');
  tdCi.className = 'col-ci';

  const tdNombre = document.createElement('td');
  tdNombre.className = 'col-nombre sticky-col sticky-nombre tfoot-label';
  tdNombre.textContent = 'TOTALES';

  const tdFnac = document.createElement('td');
  tdFnac.className = 'col-fnac';

  const tdEdad = document.createElement('td');
  tdEdad.className = 'col-edad sticky-col sticky-edad';
  tdEdad.dataset.totalKey = 'patients';
  tdEdad.textContent = '0';

  const tdF = document.createElement('td');
  tdF.className = 'col-sex-f sticky-col sticky-sex-f';
  tdF.dataset.totalKey = 'sex_F';
  tdF.textContent = '0';

  const tdM = document.createElement('td');
  tdM.className = 'col-sex-m sticky-col sticky-sex-m';
  tdM.dataset.totalKey = 'sex_M';
  tdM.textContent = '0';

  tr.append(tdNum, tdFecha, tdCi, tdNombre, tdFnac, tdEdad, tdF, tdM);

  for (const g of groups) {
    g.vaccines.forEach((v, vIdx) => {
      v.doses.forEach((d, dIdx) => {
        const td = document.createElement('td');
        td.className = g.singleRowHeader ? 'col-vax-wide' : 'col-vax';
        td.dataset.totalKey = d.key;
        const isGroupEnd = vIdx === g.vaccines.length - 1 && dIdx === v.doses.length - 1;
        if (isGroupEnd) td.classList.add('group-end');
        td.textContent = '0';
        tr.appendChild(td);
      });
    });
  }

  els.tfoot.replaceChildren(tr);
}

function getFrozenColumnsWidth() {
  const selectors = [
    '.col-num',
    '.col-nombre',
    '.col-edad',
    '.col-sex-f',
    '.col-sex-m',
  ];
  let total = 0;
  for (const sel of selectors) {
    const el = els.thead.querySelector(sel);
    if (el) total += el.offsetWidth;
  }
  return total || 390;
}

function scrollToGroup(groupId) {
  const th = els.thead.querySelector(`th.hdr-group[data-group-id="${CSS.escape(groupId)}"]`);
  if (!th) return;
  const frozenWidth = getFrozenColumnsWidth();
  const targetLeft = Math.max(0, th.offsetLeft - frozenWidth - 6);
  els.tableWrapper.scrollTo({ left: targetLeft, behavior: 'smooth' });
}

/* ---------------- Construcción de Filas de Pacientes ---------------- */

function updateAgeSuggestionHighlight(parts) {
  const suggested = getSuggestedGroupIds(parts, state.activeDisplayGroups || state.groups);
  state.suggestedGroupIds = suggested;
  const set = new Set(suggested);

  for (const th of els.thead.querySelectorAll('th.hdr-group')) {
    th.classList.toggle('is-suggested-group', set.has(th.dataset.groupId));
  }
  for (const pill of els.jumpPills.querySelectorAll('.jump-pill')) {
    pill.classList.toggle('is-suggested', set.has(pill.dataset.groupId));
  }
}

function createPatientRowElement(record, indexNumber, isDraft = false) {
  const tr = document.createElement('tr');
  tr.dataset.rowId = isDraft ? '__draft__' : record.id;
  if (isDraft) tr.classList.add('is-draft-row');

  const promoteDraftIfNeeded = () => {
    if (!isDraft) return;
    isDraft = false;
    const newId =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `rec_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    record.id = newId;
    record.createdAt = new Date().toISOString();
    tr.dataset.rowId = newId;
    tr.classList.remove('is-draft-row');

    const visibleCount = els.tbody.querySelectorAll('tr:not(.is-draft-row)').length;
    numText.textContent = String(visibleCount);

    state.records.push(record);
    syncStates.set(newId, { createdOnServer: false, inFlight: false, dirty: false, promise: null });
    scheduleSave(record, true);

    // Agregar una nueva fila borrador vacía al final sin mover el foco actual
    if (!state.searchQuery.trim()) {
      const nextDraft = createEmptyRecord();
      els.tbody.appendChild(createPatientRowElement(nextDraft, null, true));
    }
    updateTotalsAndStats();
  };

  // 1. Columna N° + botón eliminar
  const tdNum = document.createElement('td');
  tdNum.className = 'col-num sticky-col sticky-num';
  const numWrap = document.createElement('div');
  numWrap.className = 'num-cell';
  const numText = document.createElement('span');
  numText.className = 'row-num-text';
  numText.textContent = isDraft ? '+' : String(indexNumber);

  const delBtn = document.createElement('button');
  delBtn.type = 'button';
  delBtn.className = 'row-del-btn';
  delBtn.title = 'Eliminar fila';
  delBtn.setAttribute('aria-label', 'Eliminar fila');
  delBtn.textContent = '✕';
  delBtn.addEventListener('click', () => {
    if (isDraft || !record.id) return;
    state.pendingDeleteId = record.id;
    const rowNum = numText.textContent || '?';
    const detail = record.nombre || record.ciCelular || 'fila vacía sin datos';
    els.deleteDesc.textContent = `¿Desea eliminar la fila N° ${rowNum} (${record.fecha || 'sin fecha'} · ${detail})? Esta acción no se puede deshacer.`;
    els.deleteDialog.showModal();
  });

  numWrap.append(numText, delBtn);
  tdNum.appendChild(numWrap);
  tr.appendChild(tdNum);

  // 2. FECHA (formato yyyy-mm-dd, se oculta al hacer scroll horizontal; no promueve fila vacía sola)
  const tdFecha = document.createElement('td');
  tdFecha.className = 'col-fecha';
  const printFecha = document.createElement('span');
  printFecha.className = 'print-val';
  printFecha.textContent = formatDateIsoDisplay(record.fecha);
  const inFecha = document.createElement('input');
  inFecha.className = 'cell-input';
  inFecha.value = record.fecha || '';
  inFecha.setAttribute('aria-label', 'Fecha de vacunación (yyyy-mm-dd)');
  attachIsoDateMask(inFecha, (val) => {
    record.fecha = val;
    printFecha.textContent = formatDateIsoDisplay(val);
    refreshRowAge();
    if (!isDraft) {
      scheduleSave(record);
      updateTotalsAndStats();
      if (state.filterMode === 'today' && state.filterDate && val && val !== state.filterDate) {
        showToast(`Fecha cambiada a ${val} (fuera del filtro Hoy; visible en Mes o Todo).`);
      }
    }
  });
  tdFecha.append(inFecha, printFecha);
  tr.appendChild(tdFecha);

  // 3. C.I. O CELULAR (se oculta al hacer scroll horizontal)
  const tdCi = document.createElement('td');
  tdCi.className = 'col-ci';
  const printCi = document.createElement('span');
  printCi.className = 'print-val';
  printCi.textContent = record.ciCelular || '';
  const inCi = document.createElement('input');
  inCi.type = 'text';
  inCi.inputMode = 'numeric';
  inCi.className = 'cell-input';
  inCi.placeholder = isDraft ? 'C.I. / Cel.' : '';
  inCi.value = record.ciCelular || '';
  inCi.setAttribute('aria-label', 'C.I. o Celular');
  inCi.autocorrect = 'off';
  inCi.spellcheck = false;
  inCi.addEventListener('input', () => {
    record.ciCelular = inCi.value;
    printCi.textContent = inCi.value;
    if (isDraft && inCi.value.trim()) promoteDraftIfNeeded();
    else if (!isDraft) scheduleSave(record);
  });
  tdCi.append(inCi, printCi);
  tr.appendChild(tdCi);

  // 4. NOMBRE Y APELLIDO (fijo al recorrer)
  const tdNombre = document.createElement('td');
  tdNombre.className = 'col-nombre sticky-col sticky-nombre';
  const printNombre = document.createElement('span');
  printNombre.className = 'print-val print-val-left';
  printNombre.textContent = record.nombre || '';
  const inNombre = document.createElement('input');
  inNombre.type = 'text';
  inNombre.className = 'cell-input';
  inNombre.placeholder = isDraft ? 'Nombre y apellido...' : '';
  inNombre.value = record.nombre || '';
  inNombre.setAttribute('aria-label', 'Nombre y apellido');
  inNombre.addEventListener('input', () => {
    record.nombre = inNombre.value;
    printNombre.textContent = inNombre.value;
    if (isDraft && inNombre.value.trim()) promoteDraftIfNeeded();
    else if (!isDraft) scheduleSave(record);
  });
  tdNombre.append(inNombre, printNombre);
  tr.appendChild(tdNombre);

  // 5. FECHA DE NACIMIENTO (formato yyyy-mm-dd, se oculta al hacer scroll horizontal)
  const tdFnac = document.createElement('td');
  tdFnac.className = 'col-fnac';
  const printFnac = document.createElement('span');
  printFnac.className = 'print-val';
  printFnac.textContent = formatDateIsoDisplay(record.fechaNacimiento);
  const inFnac = document.createElement('input');
  inFnac.className = 'cell-input';
  inFnac.value = record.fechaNacimiento || '';
  inFnac.setAttribute('aria-label', 'Fecha de nacimiento (yyyy-mm-dd)');
  attachIsoDateMask(inFnac, (val) => {
    record.fechaNacimiento = val;
    printFnac.textContent = formatDateIsoDisplay(val);
    const parts = refreshRowAge();
    updateAgeSuggestionHighlight(parts);
    if (isDraft && val) promoteDraftIfNeeded();
    else if (!isDraft) scheduleSave(record);
  });
  tdFnac.append(inFnac, printFnac);
  tr.appendChild(tdFnac);

  // 6. EDAD (calculada automáticamente)
  const tdEdad = document.createElement('td');
  tdEdad.className = 'col-edad sticky-col sticky-edad';
  const edadSpan = document.createElement('span');
  edadSpan.className = 'cell-edad';
  const refreshRowAge = () => {
    const parts = computeAgeParts(record.fechaNacimiento, record.fecha);
    edadSpan.textContent = formatAge(parts);
    return parts;
  };
  refreshRowAge();
  tdEdad.appendChild(edadSpan);
  tr.appendChild(tdEdad);

  // 7 y 8. SEXO (F | M)
  const makeSexCell = (sexVal, cls) => {
    const td = document.createElement('td');
    td.className = `${cls} sticky-col ${sexVal === 'F' ? 'sticky-sex-f' : 'sticky-sex-m'}`;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'dose-btn sex-btn';
    btn.dataset.cellType = 'sex';
    btn.dataset.sex = sexVal;
    const active = record.sex === sexVal;
    btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    btn.setAttribute('aria-label', `Sexo ${sexVal}`);
    btn.textContent = active ? '✓' : '';
    btn.addEventListener('click', () => {
      const next = record.sex === sexVal ? '' : sexVal;
      record.sex = next;
      const fBtn = tr.querySelector('button[data-sex="F"]');
      const mBtn = tr.querySelector('button[data-sex="M"]');
      fBtn.setAttribute('aria-pressed', next === 'F' ? 'true' : 'false');
      fBtn.textContent = next === 'F' ? '✓' : '';
      mBtn.setAttribute('aria-pressed', next === 'M' ? 'true' : 'false');
      mBtn.textContent = next === 'M' ? '✓' : '';
      if (isDraft) promoteDraftIfNeeded();
      else {
        updateTotalsAndStats();
        scheduleSave(record, true);
      }
    });
    td.appendChild(btn);
    return td;
  };

  tr.appendChild(makeSexCell('F', 'col-sex-f'));
  tr.appendChild(makeSexCell('M', 'col-sex-m'));

  // 9+: Columnas de vacunas dinámicas
  const groups = state.activeDisplayGroups || state.groups;
  for (const g of groups) {
    g.vaccines.forEach((v, vIdx) => {
      v.doses.forEach((d, dIdx) => {
        const td = document.createElement('td');
        td.className = g.singleRowHeader ? 'col-vax-wide' : 'col-vax';
        const isGroupEnd = vIdx === g.vaccines.length - 1 && dIdx === v.doses.length - 1;
        if (isGroupEnd) td.classList.add('group-end');

        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'dose-btn';
        btn.dataset.cellType = 'vax';
        btn.dataset.vaxKey = d.key;
        const active = record.vaccines?.[d.key] === 1;
        btn.setAttribute('aria-pressed', active ? 'true' : 'false');
        btn.setAttribute('aria-label', `${g.label} - ${v.name} (${d.label})`);
        btn.title = `${g.label} · ${v.name} (${d.label})`;
        btn.textContent = active ? '✓' : '';

        btn.addEventListener('click', () => {
          if (!record.vaccines) record.vaccines = {};
          const nowActive = record.vaccines[d.key] !== 1;
          if (nowActive) record.vaccines[d.key] = 1;
          else delete record.vaccines[d.key];
          btn.setAttribute('aria-pressed', nowActive ? 'true' : 'false');
          btn.textContent = nowActive ? '✓' : '';
          if (isDraft) promoteDraftIfNeeded();
          else {
            updateTotalsAndStats();
            scheduleSave(record, true);
          }
        });

        td.appendChild(btn);
        tr.appendChild(td);
      });
    });
  }

  tr.addEventListener('focusin', () => {
    for (const row of els.tbody.querySelectorAll('tr.is-active-row')) {
      row.classList.remove('is-active-row');
    }
    tr.classList.add('is-active-row');
    state.activeRowId = isDraft ? '__draft__' : record.id;
    const parts = computeAgeParts(record.fechaNacimiento, record.fecha);
    updateAgeSuggestionHighlight(parts);
  });

  return tr;
}

function createEmptyRecord() {
  return {
    id: '',
    fecha: getDefaultRowDate(),
    ciCelular: '',
    nombre: '',
    fechaNacimiento: '',
    sex: '',
    vaccines: {},
    nota: '',
  };
}

function generateRecordId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `rec_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

function isMobileCardsMode() {
  const shell = document.getElementById('app-shell');
  return Boolean(shell && shell.dataset.mobileView === 'cards' && window.matchMedia('(max-width: 768px)').matches);
}

function buildDoseMetaLookup() {
  const map = new Map();
  for (const g of state.allGroups || state.groups || []) {
    for (const v of g.vaccines || []) {
      for (const d of v.doses || []) {
        map.set(d.key, {
          groupLabel: g.label,
          vaccineName: v.name,
          doseLabel: d.label,
          color: d.color || v.color || '',
        });
      }
    }
  }
  return map;
}

function renderMobileCards(filtered) {
  const container = document.getElementById('mobile-cards-view');
  if (!container) return;

  if (filtered.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'mobile-empty-state';
    empty.textContent = state.searchQuery.trim()
      ? 'No se encontraron pacientes para esa búsqueda.'
      : 'No hay pacientes registrados en este período. Toca "+ Nuevo paciente" para registrar.';
    container.replaceChildren(empty);
    return;
  }

  const doseMeta = buildDoseMetaLookup();
  const list = document.createElement('div');
  list.className = 'mobile-cards-list';

  let totalF = 0;
  let totalM = 0;
  let totalDoses = 0;
  for (const r of filtered) {
    if (r.sex === 'F') totalF += 1;
    if (r.sex === 'M') totalM += 1;
    for (const v of Object.values(r.vaccines || {})) {
      if (v === 1) totalDoses += 1;
    }
  }
  const summaryBar = document.createElement('div');
  summaryBar.className = 'mobile-cards-summary-bar';
  summaryBar.textContent = `${filtered.length} pac. · ${totalDoses} dosis · F: ${totalF} · M: ${totalM}`;
  list.appendChild(summaryBar);

  filtered.forEach((rec, idx) => {
    const card = document.createElement('article');
    card.className = 'patient-card';

    const top = document.createElement('div');
    top.className = 'patient-card-top';

    const titleWrap = document.createElement('div');
    titleWrap.className = 'patient-card-title-wrap';

    const nameEl = document.createElement('div');
    nameEl.className = 'patient-card-name';
    nameEl.textContent = `${idx + 1}. ${rec.nombre || '(Sin nombre)'}`;

    const metaEl = document.createElement('div');
    metaEl.className = 'patient-card-meta';
    const fechaTxt = rec.fecha || 'Sin fecha';
    const ciTxt = rec.ciCelular ? `C.I.: ${rec.ciCelular}` : 'Sin C.I.';
    metaEl.textContent = `${fechaTxt} · ${ciTxt}`;

    titleWrap.append(nameEl, metaEl);

    const badges = document.createElement('div');
    badges.className = 'patient-card-badges';
    const ageStr = formatAge(computeAgeParts(rec.fechaNacimiento, rec.fecha));
    if (ageStr) {
      const ageB = document.createElement('span');
      ageB.className = 'pc-age-badge';
      ageB.textContent = ageStr;
      badges.appendChild(ageB);
    }
    if (rec.sex === 'F' || rec.sex === 'M') {
      const sexB = document.createElement('span');
      sexB.className = 'pc-sex-badge';
      sexB.textContent = rec.sex;
      badges.appendChild(sexB);
    }

    top.append(titleWrap, badges);

    const dosesRow = document.createElement('div');
    dosesRow.className = 'patient-card-doses';
    const appliedKeys = Object.keys(rec.vaccines || {}).filter((k) => rec.vaccines[k] === 1);
    if (appliedKeys.length === 0) {
      const none = document.createElement('span');
      none.className = 'pc-no-doses';
      none.textContent = 'Sin dosis marcadas aún';
      dosesRow.appendChild(none);
    } else {
      for (const k of appliedKeys) {
        const info = doseMeta.get(k);
        const chip = document.createElement('span');
        chip.className = 'pc-dose-chip';
        chip.textContent = info ? `${info.vaccineName} (${info.doseLabel}) ✓` : `${k} ✓`;
        if (info?.color) chip.style.backgroundColor = info.color;
        dosesRow.appendChild(chip);
      }
    }

    const actions = document.createElement('div');
    actions.className = 'patient-card-actions';

    const btnEdit = document.createElement('button');
    btnEdit.type = 'button';
    btnEdit.className = 'btn btn-secondary btn-sm';
    btnEdit.textContent = 'Vacunar / Editar';
    btnEdit.addEventListener('click', () => openPatientModal(rec));

    const btnDel = document.createElement('button');
    btnDel.type = 'button';
    btnDel.className = 'btn btn-ghost btn-sm';
    btnDel.setAttribute('aria-label', `Eliminar a ${rec.nombre || 'paciente'}`);
    btnDel.textContent = 'Eliminar';
    btnDel.addEventListener('click', () => {
      state.pendingDeleteId = rec.id;
      els.deleteDesc.textContent = `¿Desea eliminar el registro de "${rec.nombre || rec.ciCelular || 'este paciente'}"?`;
      els.deleteDialog.showModal();
    });

    actions.append(btnEdit, btnDel);
    card.append(top, dosesRow, actions);
    list.appendChild(card);
  });

  container.replaceChildren(list);
}

let activeModalContext = null;

function openPatientModal(existingRecord = null) {
  const modal = document.getElementById('patient-modal');
  const form = document.getElementById('patient-modal-form');
  const titleEl = document.getElementById('patient-modal-title');
  const nombreIn = document.getElementById('pm-nombre');
  const fechaIn = document.getElementById('pm-fecha');
  const ciIn = document.getElementById('pm-ci');
  const fnacIn = document.getElementById('pm-fnac');
  const ageBadge = document.getElementById('pm-age-badge');
  const sexF = document.getElementById('pm-sex-f');
  const sexM = document.getElementById('pm-sex-m');
  const vaxSearch = document.getElementById('pm-vax-search');
  const selectedCountEl = document.getElementById('pm-selected-count');
  const groupsContainer = document.getElementById('pm-groups-container');

  if (!modal || !form || !groupsContainer) return;

  const working = existingRecord
    ? { ...existingRecord, vaccines: { ...(existingRecord.vaccines || {}) } }
    : createEmptyRecord();

  titleEl.textContent = existingRecord ? 'Vacunar / Editar paciente' : 'Nuevo paciente';
  nombreIn.value = working.nombre || '';
  fechaIn.value = working.fecha || getDefaultRowDate();
  ciIn.value = working.ciCelular || '';
  fnacIn.value = working.fechaNacimiento || '';
  vaxSearch.value = '';

  const updateSexButtons = () => {
    sexF.setAttribute('aria-pressed', working.sex === 'F' ? 'true' : 'false');
    sexM.setAttribute('aria-pressed', working.sex === 'M' ? 'true' : 'false');
  };
  updateSexButtons();

  const updateSelectedCounter = () => {
    const count = Object.values(working.vaccines || {}).filter((v) => v === 1).length;
    selectedCountEl.textContent = `${count} dosis`;
  };

  const renderModalGroups = (forceExpandSuggested = false) => {
    const parts = computeAgeParts(working.fechaNacimiento, working.fecha);
    const ageText = formatAge(parts);
    ageBadge.textContent = ageText || 'Ingresa fecha de nac.';

    const suggestedSet = new Set(getSuggestedGroupIds(parts, state.groups));
    const q = vaxSearch.value.trim().toLowerCase();
    const frag = document.createDocumentFragment();

    for (const g of state.groups || []) {
      const matchingVaccines = (g.vaccines || []).filter((v) => {
        if (!q) return true;
        if (g.label.toLowerCase().includes(q) || v.name.toLowerCase().includes(q)) return true;
        return (v.doses || []).some((d) => d.label.toLowerCase().includes(q));
      });
      if (matchingVaccines.length === 0) continue;

      let groupSelected = 0;
      for (const v of g.vaccines || []) {
        for (const d of v.doses || []) {
          if (working.vaccines[d.key] === 1) groupSelected += 1;
        }
      }

      const details = document.createElement('details');
      const isSuggested = suggestedSet.has(g.id);
      details.className = `pm-group${isSuggested ? ' is-suggested' : ''}`;
      if (q || groupSelected > 0 || (forceExpandSuggested && isSuggested)) {
        details.open = true;
      }

      const summary = document.createElement('summary');
      summary.className = 'pm-group-summary';

      const lblSpan = document.createElement('span');
      lblSpan.textContent = g.label;

      const badgeWrap = document.createElement('span');
      badgeWrap.className = 'pm-group-badges';
      if (isSuggested) {
        const sug = document.createElement('span');
        sug.textContent = '★ Sugerido';
        badgeWrap.appendChild(sug);
      }
      const cnt = document.createElement('span');
      cnt.className = 'pm-group-count';
      cnt.textContent = groupSelected > 0 ? `${groupSelected} ✓` : '';
      cnt.classList.toggle('is-hidden', groupSelected === 0);
      badgeWrap.appendChild(cnt);

      summary.append(lblSpan, badgeWrap);
      details.appendChild(summary);

      const body = document.createElement('div');
      body.className = 'pm-group-body';

      for (const v of matchingVaccines) {
        const subRow = document.createElement('div');
        subRow.className = 'pm-sub-row';

        const subTitle = document.createElement('div');
        subTitle.className = 'pm-sub-name';
        subTitle.textContent = v.name;
        if (v.color) subTitle.style.backgroundColor = v.color;

        const dosesGrid = document.createElement('div');
        dosesGrid.className = 'pm-doses-grid';

        for (const d of v.doses || []) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'pm-dose-pill';
          const isOn = working.vaccines[d.key] === 1;
          btn.setAttribute('aria-pressed', isOn ? 'true' : 'false');
          btn.textContent = isOn ? `${d.label} ✓` : d.label;

          btn.addEventListener('click', () => {
            const nextOn = working.vaccines[d.key] !== 1;
            if (nextOn) working.vaccines[d.key] = 1;
            else delete working.vaccines[d.key];
            btn.setAttribute('aria-pressed', nextOn ? 'true' : 'false');
            btn.textContent = nextOn ? `${d.label} ✓` : d.label;

            let updatedGroupCount = 0;
            for (const vv of g.vaccines || []) {
              for (const dd of vv.doses || []) {
                if (working.vaccines[dd.key] === 1) updatedGroupCount += 1;
              }
            }
            cnt.textContent = updatedGroupCount > 0 ? `${updatedGroupCount} ✓` : '';
            cnt.classList.toggle('is-hidden', updatedGroupCount === 0);
            updateSelectedCounter();
          });

          dosesGrid.appendChild(btn);
        }

        subRow.append(subTitle, dosesGrid);
        body.appendChild(subRow);
      }

      details.appendChild(body);
      frag.appendChild(details);
    }

    groupsContainer.replaceChildren(frag);
    updateSelectedCounter();
  };

  activeModalContext = {
    existingRecord,
    working,
    nombreIn,
    fechaIn,
    ciIn,
    fnacIn,
    sexF,
    sexM,
    vaxSearch,
    updateSexButtons,
    renderModalGroups,
  };

  renderModalGroups(true);
  modal.showModal();
  if (!existingRecord) nombreIn.focus();
}

function setupPatientModalListeners() {
  const modal = document.getElementById('patient-modal');
  const form = document.getElementById('patient-modal-form');
  const nombreIn = document.getElementById('pm-nombre');
  const fechaIn = document.getElementById('pm-fecha');
  const ciIn = document.getElementById('pm-ci');
  const fnacIn = document.getElementById('pm-fnac');
  const sexF = document.getElementById('pm-sex-f');
  const sexM = document.getElementById('pm-sex-m');
  const vaxSearch = document.getElementById('pm-vax-search');

  if (!modal || !form) return;

  nombreIn.addEventListener('input', () => {
    if (activeModalContext) activeModalContext.working.nombre = nombreIn.value;
  });
  ciIn.addEventListener('input', () => {
    if (activeModalContext) activeModalContext.working.ciCelular = ciIn.value;
  });

  const bindModalDateInput = (input, fieldKey) => {
    input.addEventListener('input', () => {
      const formatted = formatIsoInputLive(input.value);
      if (input.value !== formatted) input.value = formatted;
      if (activeModalContext) {
        activeModalContext.working[fieldKey] = input.value;
        if (isValidIsoDate(input.value)) activeModalContext.renderModalGroups(true);
      }
    });
    input.addEventListener('blur', () => {
      const raw = input.value.trim();
      if (!raw) {
        if (activeModalContext) {
          activeModalContext.working[fieldKey] = '';
          activeModalContext.renderModalGroups(true);
        }
        return;
      }
      const norm = normalizeFlexibleIsoDate(raw);
      if (norm) {
        input.value = norm;
        if (activeModalContext) {
          activeModalContext.working[fieldKey] = norm;
          activeModalContext.renderModalGroups(true);
        }
      }
    });
  };

  bindModalDateInput(fechaIn, 'fecha');
  bindModalDateInput(fnacIn, 'fechaNacimiento');

  const toggleSex = (val) => {
    if (!activeModalContext) return;
    activeModalContext.working.sex = activeModalContext.working.sex === val ? '' : val;
    activeModalContext.updateSexButtons();
  };
  sexF.addEventListener('click', () => toggleSex('F'));
  sexM.addEventListener('click', () => toggleSex('M'));

  vaxSearch.addEventListener('input', () => {
    if (activeModalContext) activeModalContext.renderModalGroups(false);
  });

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (!activeModalContext) return;
    const { existingRecord, working } = activeModalContext;

    const rawFecha = fechaIn.value.trim();
    if (rawFecha) {
      const normF = normalizeFlexibleIsoDate(rawFecha);
      if (!normF) {
        showToast('Fecha de atención inválida. Usa yyyy-mm-dd.');
        fechaIn.focus();
        return;
      }
      working.fecha = normF;
    } else {
      working.fecha = '';
    }

    const rawFnac = fnacIn.value.trim();
    if (rawFnac) {
      const normN = normalizeFlexibleIsoDate(rawFnac);
      if (!normN) {
        showToast('Fecha de nacimiento inválida. Usa yyyy-mm-dd.');
        fnacIn.focus();
        return;
      }
      working.fechaNacimiento = normN;
    } else {
      working.fechaNacimiento = '';
    }

    working.nombre = nombreIn.value.trim();
    working.ciCelular = ciIn.value.trim();

    const hasDose = Object.values(working.vaccines || {}).some((v) => v === 1);
    if (!working.nombre && !working.ciCelular && !working.sex && !hasDose) {
      showToast('Ingresa al menos el nombre, C.I. o una dosis.');
      nombreIn.focus();
      return;
    }

    if (existingRecord) {
      existingRecord.fecha = working.fecha;
      existingRecord.ciCelular = working.ciCelular;
      existingRecord.nombre = working.nombre;
      existingRecord.fechaNacimiento = working.fechaNacimiento;
      existingRecord.sex = working.sex;
      existingRecord.vaccines = { ...working.vaccines };
      scheduleSave(existingRecord, true);
      showToast('Registro actualizado.');
    } else {
      const newId = generateRecordId();
      working.id = newId;
      working.createdAt = new Date().toISOString();
      state.records.push(working);
      syncStates.set(newId, { createdOnServer: false, inFlight: false, dirty: false, promise: null });
      scheduleSave(working, true);
      showToast('Paciente registrado.');
    }

    renderBody();
    updateTotalsAndStats();
    modal.close();
  });
}

function renderBody() {
  const filtered = getFilteredRecords();
  const frag = document.createDocumentFragment();

  filtered.forEach((rec, i) => {
    frag.appendChild(createPatientRowElement(rec, i + 1, false));
  });

  // Siempre tener lista una fila vacía al final para llenado continuo tipo Excel
  if (!state.searchQuery.trim()) {
    frag.appendChild(createPatientRowElement(createEmptyRecord(), null, true));
  }

  els.tbody.replaceChildren(frag);
  renderMobileCards(filtered);
}

function updateTotalsAndStats() {
  const filtered = getFilteredRecords();
  let totalF = 0;
  let totalM = 0;
  let totalDoses = 0;
  const colTotals = Object.create(null);

  for (const r of filtered) {
    if (r.sex === 'F') totalF += 1;
    if (r.sex === 'M') totalM += 1;
    if (r.vaccines) {
      for (const col of state.vaccineColumns) {
        if (r.vaccines[col.key] === 1) {
          colTotals[col.key] = (colTotals[col.key] || 0) + 1;
          totalDoses += 1;
        }
      }
    }
  }

  els.statPatients.textContent = String(filtered.length);
  els.statDoses.textContent = String(totalDoses);
  els.statF.textContent = String(totalF);
  els.statM.textContent = String(totalM);

  const cellPatients = els.tfoot.querySelector('[data-total-key="patients"]');
  if (cellPatients) {
    cellPatients.textContent = `${filtered.length} pac.`;
  }
  const cellF = els.tfoot.querySelector('[data-total-key="sex_F"]');
  const cellM = els.tfoot.querySelector('[data-total-key="sex_M"]');
  if (cellF) {
    cellF.textContent = String(totalF);
    cellF.classList.toggle('total-nonzero', totalF > 0);
  }
  if (cellM) {
    cellM.textContent = String(totalM);
    cellM.classList.toggle('total-nonzero', totalM > 0);
  }

  for (const col of state.vaccineColumns) {
    const val = colTotals[col.key] || 0;
    const td = els.tfoot.querySelector(`[data-total-key="${CSS.escape(col.key)}"]`);
    if (td) {
      td.textContent = String(val);
      td.classList.toggle('total-nonzero', val > 0);
    }
  }
}

/* ---------------- Navegación rápida con teclado en horizontal ---------------- */

function handleGridKeydown(e) {
  const btn = e.target.closest('button.dose-btn');
  if (!btn) return;

  const td = btn.closest('td');
  const tr = td.closest('tr');
  const cellIndex = td.cellIndex;

  if (e.key === '1') {
    e.preventDefault();
    if (btn.getAttribute('aria-pressed') !== 'true') btn.click();
    return;
  }
  if (e.key === '0' || e.key === 'Backspace' || e.key === 'Delete') {
    e.preventDefault();
    if (btn.getAttribute('aria-pressed') === 'true') btn.click();
    return;
  }
  if (e.key === 'ArrowRight') {
    e.preventDefault();
    const nextTd = tr.cells[cellIndex + 1];
    const target = nextTd?.querySelector('button.dose-btn, input');
    target?.focus();
    return;
  }
  if (e.key === 'ArrowLeft') {
    e.preventDefault();
    const prevTd = tr.cells[cellIndex - 1];
    const target = prevTd?.querySelector('button.dose-btn, input');
    target?.focus();
    return;
  }
  if (e.key === 'ArrowDown') {
    e.preventDefault();
    const nextTr = tr.nextElementSibling;
    const target = nextTr?.cells[cellIndex]?.querySelector('button.dose-btn, input');
    target?.focus();
    return;
  }
  if (e.key === 'ArrowUp') {
    e.preventDefault();
    const prevTr = tr.previousElementSibling;
    const target = prevTr?.cells[cellIndex]?.querySelector('button.dose-btn, input');
    target?.focus();
  }
}

/* ---------------- Resumen modal ---------------- */

function renderSummaryCards(groups, countsByKey, container, emptyText) {
  const cards = [];
  for (const g of groups) {
    const items = [];
    for (const v of g.vaccines || []) {
      for (const d of v.doses || []) {
        const n = countsByKey[d.key] || 0;
        if (n > 0) {
          items.push({ label: `${v.name} (${d.label})`, count: n });
        }
      }
    }
    if (items.length > 0) {
      const card = document.createElement('div');
      card.className = 'summary-card';
      const h2 = document.createElement('h2');
      h2.textContent = g.label;
      const ul = document.createElement('ul');
      ul.className = 'summary-list';
      for (const item of items) {
        const li = document.createElement('li');
        const nameSpan = document.createElement('span');
        nameSpan.textContent = item.label;
        const valStrong = document.createElement('strong');
        valStrong.textContent = String(item.count);
        li.append(nameSpan, valStrong);
        ul.appendChild(li);
      }
      card.append(h2, ul);
      cards.push(card);
    }
  }

  if (cards.length === 0) {
    const p = document.createElement('p');
    p.textContent = emptyText;
    container.replaceChildren(p);
    return;
  }

  const grid = document.createElement('div');
  grid.className = 'summary-grid';
  grid.append(...cards);
  container.replaceChildren(grid);
}

function populateSummaryDialog() {
  const filtered = getFilteredRecords();
  const counts = Object.create(null);
  for (const r of filtered) {
    if (!r.vaccines) continue;
    for (const [k, v] of Object.entries(r.vaccines)) {
      if (v === 1) counts[k] = (counts[k] || 0) + 1;
    }
  }
  renderSummaryCards(
    state.activeDisplayGroups || state.groups,
    counts,
    els.summaryBody,
    'No hay dosis registradas en el filtro seleccionado todavía.'
  );
}

/* ---------------- Reportes históricos (Mes o Rango) ---------------- */

function buildReportQuery() {
  const params = new URLSearchParams();
  if (state.reportMode === 'month' && els.repMonth.value) {
    params.set('month', els.repMonth.value);
  } else {
    if (els.repFrom.value) params.set('from', els.repFrom.value);
    if (els.repTo.value) params.set('to', els.repTo.value);
  }
  const s = params.toString();
  return s ? `?${s}` : '';
}

function setReportMode(mode) {
  state.reportMode = mode;
  els.repModeMonth.classList.toggle('is-active', mode === 'month');
  els.repModeRange.classList.toggle('is-active', mode === 'range');
  els.repWrapMonth.classList.toggle('is-hidden', mode !== 'month');
  els.repWrapRange.classList.toggle('is-hidden', mode !== 'range');
}

async function loadReportSummary() {
  const q = buildReportQuery();
  let data;
  if (state.storageMode === 'disk') {
    const res = await fetch(`/api/reports/summary${q}`, { cache: 'no-store' });
    data = await res.json();
  } else {
    const recs = state.records.filter((r) => {
      if (state.reportMode === 'month' && els.repMonth.value) {
        return r.fecha && r.fecha.startsWith(els.repMonth.value);
      }
      if (els.repFrom.value && (!r.fecha || r.fecha < els.repFrom.value)) return false;
      if (els.repTo.value && (!r.fecha || r.fecha > els.repTo.value)) return false;
      return true;
    });
    const counts = Object.create(null);
    let totalF = 0;
    let totalM = 0;
    let totalDoses = 0;
    for (const r of recs) {
      if (r.sex === 'F') totalF += 1;
      if (r.sex === 'M') totalM += 1;
      for (const [k, v] of Object.entries(r.vaccines || {})) {
        if (v === 1) {
          counts[k] = (counts[k] || 0) + 1;
          totalDoses += 1;
        }
      }
    }
    data = {
      groups: resolveReportGroups(state.allGroups, recs),
      summary: { totalPatients: recs.length, totalF, totalM, totalDoses, countsByKey: counts },
    };
  }

  const s = data.summary;
  els.repKpis.innerHTML = `
    <span class="stat-pill"><strong>${s.totalPatients}</strong> pacientes</span>
    <span class="stat-pill"><strong>${s.totalDoses}</strong> dosis aplicadas</span>
    <span class="stat-pill">F: <strong>${s.totalF}</strong> · M: <strong>${s.totalM}</strong></span>
  `;

  renderSummaryCards(
    data.groups,
    s.countsByKey,
    els.repBody,
    'No existen registros en el mes o rango seleccionado.'
  );
}

/* ---------------- Exportación (Disco API o descarga directa en modo local) ---------------- */

function buildExportQuery() {
  const params = new URLSearchParams();
  if (state.filterMode === 'today' && state.filterDate) params.set('date', state.filterDate);
  if (state.filterMode === 'month' && state.filterMonth) params.set('month', state.filterMonth);
  if (state.filterMode === 'range') {
    if (state.filterFrom) params.set('from', state.filterFrom);
    if (state.filterTo) params.set('to', state.filterTo);
  }
  if (state.searchQuery.trim()) params.set('q', state.searchQuery.trim());
  params.set('sort', state.sortOrder);
  const s = params.toString();
  return s ? `?${s}` : '';
}

function updateSortIndicators() {
  const arrow = state.sortOrder === 'desc' ? '↓' : '↑';
  if (els.btnSortDate) {
    els.btnSortDate.textContent = `Fecha ${arrow}`;
    els.btnSortDate.title =
      state.sortOrder === 'desc'
        ? 'Orden actual: más recientes primero (clic para invertir)'
        : 'Orden actual: más antiguas primero (clic para invertir)';
  }
  const hdrArrow = document.getElementById('hdr-sort-arrow');
  if (hdrArrow) hdrArrow.textContent = arrow;
}

function toggleDateSort() {
  state.sortOrder = state.sortOrder === 'asc' ? 'desc' : 'asc';
  updateSortIndicators();
  renderBody();
  updateTotalsAndStats();
}

function downloadBlob(filename, content, mime) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/* ---------------- Eventos y Ciclo de Vida ---------------- */

function setFilterMode(mode) {
  state.filterMode = mode;
  els.modeToday.classList.toggle('is-active', mode === 'today');
  els.modeMonth.classList.toggle('is-active', mode === 'month');
  els.modeRange.classList.toggle('is-active', mode === 'range');
  els.modeAll.classList.toggle('is-active', mode === 'all');
  els.wrapDatePicker.classList.toggle('is-hidden', mode !== 'today');
  els.wrapMonthPicker.classList.toggle('is-hidden', mode !== 'month');
  els.wrapRangePicker.classList.toggle('is-hidden', mode !== 'range');
  if ((mode === 'month' || mode === 'range') && window.matchMedia('(max-width: 768px)').matches) {
    const toolbar = document.getElementById('main-toolbar');
    const btnFilters = document.getElementById('btn-mobile-filters');
    if (toolbar && !toolbar.classList.contains('is-filters-open')) {
      toolbar.classList.add('is-filters-open');
      if (btnFilters) {
        btnFilters.setAttribute('aria-expanded', 'true');
        btnFilters.textContent = 'Filtros ▴';
      }
    }
  }
  rebuildTableStructure();
  updatePrintBanner();
  renderBody();
  updateTotalsAndStats();
}

function focusDraftRow() {
  if (state.searchQuery.trim()) {
    state.searchQuery = '';
    els.searchInput.value = '';
    renderBody();
    updateTotalsAndStats();
  }
  const draft = els.tbody.querySelector('tr.is-draft-row');
  if (!draft) return;
  draft.scrollIntoView({ block: 'nearest' });
  els.tableWrapper.scrollTo({ left: 0, behavior: 'smooth' });
  const targetInput = draft.querySelector('.col-ci input') || draft.querySelector('.col-nombre input');
  targetInput?.focus();
}

function setupFallbacks() {
  // Fallback para closedby="any"
  if (!('closedBy' in HTMLDialogElement.prototype)) {
    const outside = (e, dialog) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    for (const dialog of document.querySelectorAll('dialog[closedby="any"]')) {
      let pressedOutside = false;
      dialog.addEventListener('pointerdown', (e) => {
        pressedOutside = outside(e, dialog);
      });
      dialog.addEventListener('pointerup', (e) => {
        if (pressedOutside && outside(e, dialog)) dialog.close();
      });
    }
  }

  // Fallback para command / commandfor
  if (!('commandForElement' in HTMLButtonElement.prototype)) {
    document.addEventListener('click', (e) => {
      const btn = e.target.closest('button[command][commandfor]');
      if (!btn) return;
      const target = document.getElementById(btn.getAttribute('commandfor'));
      if (!target) return;
      const cmd = btn.getAttribute('command');
      if (cmd === 'show-modal' && typeof target.showModal === 'function') target.showModal();
      else if (cmd === 'close' && typeof target.close === 'function') target.close();
    });
  }
}

async function init() {
  setupFallbacks();

  els.filterDate.value = state.filterDate;
  els.filterMonth.value = state.filterMonth;
  els.filterFrom.value = state.filterFrom;
  els.filterTo.value = state.filterTo;

  els.repMonth.value = state.filterMonth;
  els.repFrom.value = state.filterFrom;
  els.repTo.value = state.filterTo;

  await loadBootstrap();
  renderConfigHeader();
  updateSortIndicators();
  setFilterMode('today');

  els.btnSortDate?.addEventListener('click', toggleDateSort);

  // Filtros
  els.modeToday.addEventListener('click', () => setFilterMode('today'));
  els.modeMonth.addEventListener('click', () => setFilterMode('month'));
  els.modeRange.addEventListener('click', () => setFilterMode('range'));
  els.modeAll.addEventListener('click', () => setFilterMode('all'));

  els.filterDate.addEventListener('change', () => {
    state.filterDate = els.filterDate.value;
    updatePrintBanner();
    renderBody();
    updateTotalsAndStats();
  });

  els.filterMonth.addEventListener('change', () => {
    state.filterMonth = els.filterMonth.value;
    rebuildTableStructure();
    updatePrintBanner();
    renderBody();
    updateTotalsAndStats();
  });

  els.filterFrom.addEventListener('change', () => {
    state.filterFrom = els.filterFrom.value;
    rebuildTableStructure();
    updatePrintBanner();
    renderBody();
    updateTotalsAndStats();
  });

  els.filterTo.addEventListener('change', () => {
    state.filterTo = els.filterTo.value;
    rebuildTableStructure();
    updatePrintBanner();
    renderBody();
    updateTotalsAndStats();
  });

  els.searchInput.addEventListener('input', () => {
    state.searchQuery = els.searchInput.value;
    if (state.filterMode !== 'today') rebuildTableStructure();
    renderBody();
    updateTotalsAndStats();
  });

  els.btnNewRow.addEventListener('click', () => {
    if (isMobileCardsMode()) openPatientModal(null);
    else focusDraftRow();
  });

  // Atajo Alt+N para nuevo paciente
  document.addEventListener('keydown', (e) => {
    if (e.altKey && (e.key === 'n' || e.key === 'N')) {
      e.preventDefault();
      if (isMobileCardsMode()) openPatientModal(null);
      else focusDraftRow();
    }
  });

  // Teclado dentro de la grilla
  els.tbody.addEventListener('keydown', handleGridKeydown);

  // Configuración del servicio
  document.getElementById('btn-config').addEventListener('click', () => {
    els.cfgRegional.value = state.config.regional || '';
    els.cfgLic1.value = state.config.licenciada1 || '';
    els.cfgLic2.value = state.config.licenciada2 || '';
    els.cfgHorario.value = state.config.horario || '';
  });

  els.configForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const nextCfg = {
      ...state.config,
      regional: els.cfgRegional.value.trim(),
      licenciada1: els.cfgLic1.value.trim(),
      licenciada2: els.cfgLic2.value.trim(),
      horario: els.cfgHorario.value.trim(),
    };
    state.config = nextCfg;
    syncLocalStorage();
    if (state.storageMode === 'disk') {
      try {
        await fetch('/api/config', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(nextCfg),
        });
      } catch {
        // ignore
      }
    }
    renderConfigHeader();
    els.configDialog.close('save');
    showToast('Datos del servicio actualizados.');
  });

  // Eliminar fila con confirmación
  els.deleteDialog.addEventListener('close', () => {
    const val = els.deleteDialog.returnValue;
    els.deleteDialog.returnValue = '';
    const id = state.pendingDeleteId;
    state.pendingDeleteId = null;
    if (val === 'confirm' && id) {
      deleteRecordById(id);
    }
  });

  // Resumen modal
  document.getElementById('btn-summary').addEventListener('click', populateSummaryDialog);

  // Reportes históricos modal
  document.getElementById('btn-reports').addEventListener('click', () => {
    setReportMode(state.reportMode);
    loadReportSummary();
  });
  els.repModeMonth.addEventListener('click', () => {
    setReportMode('month');
    loadReportSummary();
  });
  els.repModeRange.addEventListener('click', () => {
    setReportMode('range');
    loadReportSummary();
  });
  els.repRefresh.addEventListener('click', loadReportSummary);
  els.repMonth.addEventListener('change', loadReportSummary);
  els.repFrom.addEventListener('change', loadReportSummary);
  els.repTo.addEventListener('change', loadReportSummary);

  els.repExportXlsx.addEventListener('click', () => {
    if (state.storageMode === 'disk') {
      window.location.href = `/api/export/excel${buildReportQuery()}`;
      showToast('Descargando reporte Excel (.xlsx)...');
    } else {
      showToast('Requiere el servidor activo para exportar .xlsx.');
    }
  });

  els.repExportCsv.addEventListener('click', () => {
    if (state.storageMode === 'disk') {
      window.location.href = `/api/export/csv${buildReportQuery()}`;
      showToast('Descargando reporte CSV...');
    }
  });

  els.repApplyGrid.addEventListener('click', () => {
    if (state.reportMode === 'month') {
      state.filterMonth = els.repMonth.value;
      els.filterMonth.value = state.filterMonth;
      setFilterMode('month');
    } else {
      state.filterFrom = els.repFrom.value;
      state.filterTo = els.repTo.value;
      els.filterFrom.value = state.filterFrom;
      els.filterTo.value = state.filterTo;
      setFilterMode('range');
    }
    els.reportsDialog.close();
    showToast('Filtro aplicado a la planilla.');
  });

  // Exportaciones
  els.btnExportExcel.addEventListener('click', () => {
    if (state.storageMode === 'disk') {
      window.location.href = `/api/export/excel${buildExportQuery()}`;
      showToast('Descargando Excel...');
    } else {
      showToast('Para exportar Excel con formato completo, abre desde Iniciar Registro.bat.');
    }
  });

  els.btnExportCsv.addEventListener('click', () => {
    if (state.storageMode === 'disk') {
      window.location.href = `/api/export/csv${buildExportQuery()}`;
    } else {
      const filtered = getFilteredRecords();
      const headers = ['N°', 'FECHA', 'C.I. O CELULAR', 'NOMBRE Y APELLIDO', 'FECHA DE NACIMIENTO', 'EDAD', 'F', 'M', ...state.vaccineColumns.map((c) => `${c.groupLabel} | ${c.vaccineName} | ${c.doseLabel}`)];
      const rows = filtered.map((r, i) => [
        i + 1,
        r.fecha,
        r.ciCelular,
        r.nombre,
        r.fechaNacimiento,
        formatAge(computeAgeParts(r.fechaNacimiento, r.fecha)),
        r.sex === 'F' ? 1 : '',
        r.sex === 'M' ? 1 : '',
        ...state.vaccineColumns.map((c) => (r.vaccines?.[c.key] === 1 ? 1 : '')),
      ]);
      const csv = '\uFEFF' + [headers, ...rows].map((row) => row.map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`).join(',')).join('\r\n');
      downloadBlob('registro_vacunas.csv', csv, 'text/csv;charset=utf-8');
    }
    showToast('Descargando CSV...');
  });

  const commitPendingDates = () => {
    for (const inp of els.tbody.querySelectorAll('tr:not(.is-draft-row) input[data-has-date-mask="1"]')) {
      if (typeof inp._commitDate === 'function' && inp.value.trim()) {
        inp._commitDate();
      }
    }
  };

  window.addEventListener('beforeprint', commitPendingDates);

  els.btnPrint.addEventListener('click', () => {
    commitPendingDates();
    window.print();
  });

  els.btnExportJson.addEventListener('click', () => {
    if (state.storageMode === 'disk') {
      window.location.href = '/api/export/json';
    } else {
      downloadBlob(
        'respaldo_registro_vacunas.json',
        JSON.stringify({ config: state.config, records: state.records }, null, 2),
        'application/json'
      );
    }
  });

  els.importJsonInput.addEventListener('change', async () => {
    const file = els.importJsonInput.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const list = Array.isArray(parsed) ? parsed : parsed.records;
      if (!Array.isArray(list)) throw new Error('Formato inválido');

      if (state.storageMode === 'disk') {
        const res = await fetch('/api/records/import', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ records: list, mode: 'merge' }),
        });
        if (!res.ok) throw new Error('Error importando');
        const out = await res.json();
        state.records = out.records;
      } else {
        const byId = new Map(state.records.map((r) => [r.id, r]));
        for (const r of list) {
          if (r && r.id) byId.set(r.id, r);
        }
        state.records = Array.from(byId.values());
      }
      syncLocalStorage();
      renderBody();
      updateTotalsAndStats();
      els.configDialog.close();
      showToast(`Respaldo importado (${list.length} registros procesados).`);
    } catch {
      showToast('El archivo JSON no es válido.');
    } finally {
      els.importJsonInput.value = '';
    }
  });

  const btnLogout = document.getElementById('btn-logout');
  if (btnLogout) {
    btnLogout.addEventListener('click', () => logoutAndRedirect('logout'));
  }

  const ownPassDialog = document.getElementById('own-pass-dialog');
  const ownPassForm = document.getElementById('own-pass-form');
  const ownPassErr = document.getElementById('own-pass-err');
  if (ownPassForm && ownPassDialog) {
    ownPassForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (ownPassErr) {
        ownPassErr.textContent = '';
        ownPassErr.classList.add('is-hidden');
      }
      const cur = document.getElementById('own-cur-pass').value;
      const next = document.getElementById('own-new-pass').value;
      const rep = document.getElementById('own-rep-pass').value;
      if (next.length < 6) {
        ownPassErr.textContent = 'La nueva contraseña debe tener al menos 6 caracteres.';
        ownPassErr.classList.remove('is-hidden');
        return;
      }
      if (next !== rep) {
        ownPassErr.textContent = 'Las contraseñas nuevas no coinciden.';
        ownPassErr.classList.remove('is-hidden');
        return;
      }
      try {
        const res = await fetch('/api/auth/password', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ currentPassword: cur, newPassword: next }),
        });
        const out = await res.json().catch(() => ({}));
        if (!res.ok) {
          ownPassErr.textContent = out.error || 'No se pudo cambiar la contraseña.';
          ownPassErr.classList.remove('is-hidden');
          return;
        }
        ownPassForm.reset();
        ownPassDialog.close();
        if (state.user) state.user.mustChangePassword = false;
        showToast('Contraseña actualizada correctamente.');
      } catch {
        ownPassErr.textContent = 'Error de conexión con el servidor.';
        ownPassErr.classList.remove('is-hidden');
      }
    });
  }

  setupPatientModalListeners();

  const btnMobileMenu = document.getElementById('btn-mobile-menu');
  const metaStrip = document.getElementById('meta-strip');
  if (btnMobileMenu && metaStrip) {
    btnMobileMenu.addEventListener('click', () => {
      const open = metaStrip.classList.toggle('is-open');
      btnMobileMenu.setAttribute('aria-expanded', String(open));
      btnMobileMenu.textContent = open ? '✕ Cerrar' : '☰ Menú';
    });
  }

  const btnMobileFilters = document.getElementById('btn-mobile-filters');
  const mainToolbar = document.getElementById('main-toolbar');
  if (btnMobileFilters && mainToolbar) {
    btnMobileFilters.addEventListener('click', () => {
      const open = mainToolbar.classList.toggle('is-filters-open');
      btnMobileFilters.setAttribute('aria-expanded', String(open));
      btnMobileFilters.textContent = open ? 'Filtros ▴' : 'Filtros ▾';
    });
  }

  const btnToggleMobileView = document.getElementById('btn-toggle-mobile-view');
  const appShell = document.getElementById('app-shell');
  if (btnToggleMobileView && appShell) {
    btnToggleMobileView.addEventListener('click', () => {
      const nextView = appShell.dataset.mobileView === 'cards' ? 'table' : 'cards';
      appShell.dataset.mobileView = nextView;
      btnToggleMobileView.textContent = nextView === 'cards' ? 'Tabla' : 'Tarjetas';
      if (nextView === 'table') {
        rebuildTableStructure();
        renderBody();
        updateTotalsAndStats();
      }
      showToast(nextView === 'cards' ? 'Vista en tarjetas activada.' : 'Vista en tabla horizontal activada.');
    });
  }
}

init();
