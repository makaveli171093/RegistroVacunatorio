/**
 * Esquema completo de columnas de vacunación basado en DICIEMBRE 26.xlsx (CAJA PETROLERA DE SALUD).
 * Compartido entre el servidor (exportación Excel/CSV) y el frontend (grilla horizontal).
 */

export const DEFAULT_CONFIG = {
  institucion: 'CAJA PETROLERA DE SALUD',
  departamental: 'DEPARTAMENTAL - LA PAZ',
  titulo: 'REGISTRO DE VACUNACIÓN DENTRO DEL SERVICIO',
  regional: 'LA PAZ',
  licenciada1: 'NORAH LIMACHI Q.',
  licenciada2: '',
  horario: '08:00 A 14:00',
};

/**
 * Definición jerárquica de los 14 grupos (Fila 7), subgrupos/vacunas (Fila 8) y dosis (Fila 9).
 */
export const VACCINE_GROUPS = [
  {
    id: 'menores_1',
    label: 'MENORES DE 1 AÑO',
    shortLabel: '< 1 año',
    ageRule: { maxMonthsExclusive: 12 },
    vaccines: [
      {
        name: 'BCG',
        color: '#C5E0B4',
        doses: [{ key: 'm1_bcg_unica', label: 'única', excelLabel: 'unica', color: '#C5E0B4' }],
      },
      {
        name: 'PENTA VALENTE',
        doses: [
          { key: 'm1_penta_1', label: '1' },
          { key: 'm1_penta_2', label: '2' },
          { key: 'm1_penta_3', label: '3' },
        ],
      },
      {
        name: 'ANTI POLIO',
        doses: [
          { key: 'm1_polio_1', label: '1ra IPV' },
          { key: 'm1_polio_2', label: '2' },
          { key: 'm1_polio_3', label: '3ra IPV' },
        ],
      },
      {
        name: 'ANTIROTAVIRUS',
        doses: [
          { key: 'm1_rota_1', label: '1' },
          { key: 'm1_rota_2', label: '2' },
        ],
      },
      {
        name: 'INFLUENZA',
        color: '#7CF767',
        doses: [
          { key: 'm1_infl_1', label: '1', color: '#7CF767' },
          { key: 'm1_infl_2', label: '2', color: '#7CF767' },
        ],
      },
      {
        name: 'NEUMOCÓCICA',
        doses: [
          { key: 'm1_neumo_1', label: '1' },
          { key: 'm1_neumo_2', label: '2' },
          { key: 'm1_neumo_3', label: '3' },
        ],
      },
    ],
  },
  {
    id: '1_ano',
    label: 'DE 1 AÑO (12 a 23 m)',
    shortLabel: '1 año',
    ageRule: { minMonthsInclusive: 12, maxMonthsExclusive: 24 },
    vaccines: [
      { name: 'SRP', color: '#F8CBAD', doses: [{ key: 'a1_srp_1', label: '1', color: '#F8CBAD' }] },
      { name: '2da SRP', color: '#F8CBAD', doses: [{ key: 'a1_srp_2', label: '2', color: '#F8CBAD' }] },
      { name: 'FA', color: '#FFF000', doses: [{ key: 'a1_fa_unica', label: 'única', excelLabel: 'unica', color: '#FFF000' }] },
      { name: 'INFL', color: '#99FF66', doses: [{ key: 'a1_infl_unica', label: 'única', excelLabel: 'unica', color: '#99FF66' }] },
      {
        name: 'PENTA VALENTE',
        doses: [
          { key: 'a1_penta_1', label: '1' },
          { key: 'a1_penta_2', label: '2' },
          { key: 'a1_penta_3', label: '3' },
          { key: 'a1_penta_4', label: '4' },
        ],
      },
      {
        name: 'OPV ANTI POLIO',
        doses: [
          { key: 'a1_opv_1', label: '1ra IPV' },
          { key: 'a1_opv_2', label: '2' },
          { key: 'a1_opv_3', label: '3ra IPV' },
          { key: 'a1_opv_4', label: '4' },
        ],
      },
    ],
  },
  {
    id: '2_anos',
    label: '2 AÑOS (24 A 35 m)',
    shortLabel: '2 años',
    ageRule: { minMonthsInclusive: 24, maxMonthsExclusive: 36 },
    vaccines: [
      { name: 'SRP', color: '#F8CBAD', doses: [{ key: 'a2_srp_1', label: '1', color: '#F8CBAD' }] },
      { name: '2da SRP', color: '#F8CBAD', doses: [{ key: 'a2_srp_2', label: '2', color: '#F8CBAD' }] },
      { name: 'FA', color: '#FFF000', doses: [{ key: 'a2_fa_unica', label: 'única', excelLabel: 'unica', color: '#FFF000' }] },
      { name: 'INFL', color: '#99FF66', doses: [{ key: 'a2_infl_unica', label: 'única', excelLabel: 'unica', color: '#99FF66' }] },
      {
        name: 'PENTAVALENTE',
        doses: [
          { key: 'a2_penta_1', label: '1' },
          { key: 'a2_penta_2', label: '2' },
          { key: 'a2_penta_3', label: '3' },
          { key: 'a2_penta_4', label: '4' },
        ],
      },
      {
        name: 'OPV ANTIPOLIO',
        doses: [
          { key: 'a2_opv_1', label: '1ra IPV' },
          { key: 'a2_opv_2', label: '2' },
          { key: 'a2_opv_3', label: '3ra IPV' },
          { key: 'a2_opv_4', label: '4' },
        ],
      },
    ],
  },
  {
    id: '3_anos',
    label: '3 AÑOS (36 A 47 m)',
    shortLabel: '3 años',
    ageRule: { minMonthsInclusive: 36, maxMonthsExclusive: 48 },
    vaccines: [
      { name: 'SRP', color: '#F8CBAD', doses: [{ key: 'a3_srp_1', label: '1', color: '#F8CBAD' }] },
      { name: '2da SRP', color: '#F8CBAD', doses: [{ key: 'a3_srp_2', label: '2', color: '#F8CBAD' }] },
      { name: 'FA', color: '#FFF000', doses: [{ key: 'a3_fa_unica', label: 'única', excelLabel: 'unica', color: '#FFF000' }] },
      { name: 'INFL', color: '#99FF66', doses: [{ key: 'a3_infl_unica', label: 'única', excelLabel: 'unica', color: '#99FF66' }] },
      {
        name: 'PENTAVALENTE',
        doses: [
          { key: 'a3_penta_1', label: '1' },
          { key: 'a3_penta_2', label: '2' },
          { key: 'a3_penta_3', label: '3' },
          { key: 'a3_penta_4', label: '4' },
        ],
      },
      {
        name: 'OPV ANTIPOLIO',
        doses: [
          { key: 'a3_opv_1', label: '1ra IPV' },
          { key: 'a3_opv_2', label: '2' },
          { key: 'a3_opv_3', label: '3ra IPV' },
          { key: 'a3_opv_4', label: '4' },
        ],
      },
    ],
  },
  {
    id: '4_anos',
    label: '4 AÑOS',
    shortLabel: '4 años',
    ageRule: { minMonthsInclusive: 48, maxMonthsExclusive: 60 },
    vaccines: [
      { name: 'PV', color: '#DEEBF7', doses: [{ key: 'a4_pv_5', label: '5', color: '#DEEBF7' }] },
      { name: 'OPV', color: '#DEEBF7', doses: [{ key: 'a4_opv_5', label: '5', color: '#DEEBF7' }] },
      { name: 'SRP', color: '#F8CBAD', doses: [{ key: 'a4_srp_2', label: '2', color: '#F8CBAD' }] },
      { name: 'FA', color: '#FFF000', doses: [{ key: 'a4_fa_unica', label: 'única', excelLabel: 'unica', color: '#FFF000' }] },
      { name: 'INFL', color: '#99FF66', doses: [{ key: 'a4_infl_unica', label: 'única', excelLabel: 'unica', color: '#99FF66' }] },
    ],
  },
  {
    id: '7_49',
    label: '7 A 49 AÑOS',
    shortLabel: '7–49a',
    ageRule: { minYearsInclusive: 7, maxYearsInclusive: 49 },
    vaccines: [
      {
        name: 'ANTI TETÁNICA',
        doses: [
          { key: 'a7_49_at_1', label: '1' },
          { key: 'a7_49_at_2', label: '2' },
          { key: 'a7_49_at_3', label: '3' },
          { key: 'a7_49_at_4', label: '4' },
          { key: 'a7_49_at_5', label: '5' },
        ],
      },
    ],
  },
  {
    id: '5_49',
    label: '5 a 49a',
    shortLabel: '5–49a SR',
    ageRule: { minYearsInclusive: 5, maxYearsInclusive: 49 },
    vaccines: [
      { name: 'SR', color: '#FBE5D6', doses: [{ key: 'a5_49_sr_unica', label: 'única', excelLabel: 'unica', color: '#FBE5D6' }] },
    ],
  },
  {
    id: '10_a',
    label: '10 a',
    shortLabel: '10a VPH',
    ageRule: { minYearsInclusive: 10, maxYearsInclusive: 10 },
    vaccines: [
      { name: 'VPH', color: '#FFC000', doses: [{ key: 'a10_vph_unica', label: 'única', excelLabel: 'unica', color: '#FFC000' }] },
    ],
  },
  {
    id: 'trab_salud',
    label: 'TRAB. SALUD. OTROS',
    shortLabel: 'Trab. Salud',
    vaccines: [
      {
        name: 'HEP B',
        doses: [
          { key: 'ts_hepb_1', label: '1', color: '#FFABD5' },
          { key: 'ts_hepb_2', label: '2', color: '#FFABD5' },
          { key: 'ts_hepb_3', label: '3', color: '#FFABD5' },
        ],
      },
    ],
  },
  {
    id: 'mayor_60',
    label: '> 60a',
    shortLabel: '> 60a',
    ageRule: { minYearsInclusive: 60 },
    vaccines: [
      { name: 'INFL', color: '#99FF66', doses: [{ key: 'm60_infl_unica', label: 'única', excelLabel: 'unica', color: '#99FF66' }] },
    ],
  },
  {
    id: 'pno',
    label: 'POBLACIÓN NO OBJETA',
    shortLabel: 'Pob. No Obj.',
    vaccines: [
      { name: 'FA', color: '#FFF000', doses: [{ key: 'pno_fa_unica', label: 'única', excelLabel: 'unica', color: '#FFF000' }] },
      { name: 'VPH', color: '#FFC000', doses: [{ key: 'pno_vph_unica', label: 'única', excelLabel: 'unica', color: '#FFC000' }] },
      {
        name: 'vit A',
        color: '#B4C7E7',
        doses: [
          { key: 'pno_vita_100', label: '100', color: '#B4C7E7' },
          { key: 'pno_vita_200_1', label: '200', color: '#B4C7E7' },
          { key: 'pno_vita_200_2', label: '200', color: '#B4C7E7' },
        ],
      },
      {
        name: 'PNO DT',
        doses: [
          { key: 'pno_dt_1', label: '1' },
          { key: 'pno_dt_2', label: '2' },
          { key: 'pno_dt_3', label: '3' },
          { key: 'pno_dt_4', label: '4' },
          { key: 'pno_dt_5', label: '5' },
        ],
      },
    ],
  },
  {
    id: 'covid',
    label: 'COVID',
    shortLabel: 'COVID',
    vaccines: [
      { name: 'COVID19', color: '#DAE3F3', doses: [{ key: 'covid_19_unica', label: 'única', excelLabel: 'unica', color: '#DAE3F3' }] },
    ],
  },
  {
    id: 'otros',
    label: 'OTROS',
    shortLabel: 'Otros',
    vaccines: [
      { name: 'INFL', color: '#99FF66', doses: [{ key: 'otros_infl_unica', label: 'única', excelLabel: 'unica', color: '#99FF66' }] },
    ],
  },
  {
    id: 'extra',
    label: 'VACUNACIÓN EXTRAORDINARIAS',
    shortLabel: 'Extraord.',
    singleRowHeader: true,
    vaccines: [
      { name: 'VAC. EXTRAORDINARIAS', doses: [{ key: 'extra_unica', label: 'Extra', excelLabel: 'VACUNACION EXTRAORDINARIAS' }] },
    ],
  },
];

export function normalizeSchemaGroups(rawGroups) {
  if (!Array.isArray(rawGroups)) return [];
  return rawGroups.map((g, gIdx) => {
    const gId = String(g.id || `grp_${gIdx + 1}`).trim();
    const vaccines = (Array.isArray(g.vaccines) ? g.vaccines : []).map((v, vIdx) => {
      const vId = String(v.id || `${gId}_sub_${vIdx + 1}`).trim();
      const doses = (Array.isArray(v.doses) ? v.doses : []).map((d, dIdx) => ({
        key: String(d.key || `${vId}_d_${dIdx + 1}`).trim(),
        label: String(d.label ?? '').trim() || 'única',
        excelLabel: d.excelLabel ? String(d.excelLabel).trim() : undefined,
        color: d.color || undefined,
        active: d.active !== false,
      }));
      return {
        id: vId,
        name: String(v.name ?? '').trim() || 'VACUNA',
        color: v.color || undefined,
        active: v.active !== false,
        doses,
      };
    });
    return {
      id: gId,
      label: String(g.label ?? '').trim() || 'GRUPO',
      shortLabel: String(g.shortLabel || g.label || 'Grupo').trim(),
      singleRowHeader: Boolean(g.singleRowHeader),
      active: g.active !== false,
      ageRule: g.ageRule && typeof g.ageRule === 'object' ? { ...g.ageRule } : undefined,
      vaccines,
    };
  });
}

export function getActiveSchemaGroups(groups) {
  return (groups || [])
    .filter((g) => g.active !== false)
    .map((g) => ({
      ...g,
      vaccines: (g.vaccines || [])
        .filter((v) => v.active !== false)
        .map((v) => ({
          ...v,
          doses: (v.doses || []).filter((d) => d.active !== false),
        }))
        .filter((v) => v.doses.length > 0),
    }))
    .filter((g) => g.vaccines.length > 0);
}

export function resolveReportGroups(groups, records = []) {
  const usedKeys = new Set();
  for (const r of records) {
    if (!r?.vaccines) continue;
    for (const [k, v] of Object.entries(r.vaccines)) {
      if (v === 1) usedKeys.add(k);
    }
  }
  return (groups || [])
    .map((g) => {
      const vaccines = (g.vaccines || [])
        .map((v) => {
          const doses = (v.doses || []).filter(
            (d) => (g.active !== false && v.active !== false && d.active !== false) || usedKeys.has(d.key)
          );
          return { ...v, doses };
        })
        .filter((v) => v.doses.length > 0);
      return { ...g, vaccines };
    })
    .filter((g) => g.vaccines.length > 0);
}

export function flattenVaccineColumns(groups) {
  return (groups || []).flatMap((group) =>
    (group.vaccines || []).flatMap((vaccine) =>
      (vaccine.doses || []).map((dose) => ({
        key: dose.key,
        groupId: group.id,
        groupLabel: group.label,
        vaccineId: vaccine.id || vaccine.name,
        vaccineName: vaccine.name,
        doseLabel: dose.label,
        excelDoseLabel: dose.excelLabel || dose.label,
        color: dose.color || vaccine.color || null,
      }))
    )
  );
}

/** Lista plana por defecto de las 79 columnas de vacunas (L..CL). */
export const VACCINE_COLUMNS = flattenVaccineColumns(VACCINE_GROUPS);

/**
 * Calcula años, meses y días calendario sin deriva por zona horaria (equivalente exacto a DATEDIF y/ym/md).
 * Acepta cadenas ISO YYYY-MM-DD.
 */
export function computeAgeParts(birthDateStr, refDateStr) {
  if (!birthDateStr || !/^\d{4}-\d{2}-\d{2}$/.test(birthDateStr)) return null;
  const refStr = refDateStr && /^\d{4}-\d{2}-\d{2}$/.test(refDateStr) ? refDateStr : getLocalTodayISO();

  const [by, bm, bd] = birthDateStr.split('-').map(Number);
  const [ry, rm, rd] = refStr.split('-').map(Number);

  if (by > ry || (by === ry && (bm > rm || (bm === rm && bd > rd)))) {
    return null;
  }

  let years = ry - by;
  let months = rm - bm;
  let days = rd - bd;

  if (days < 0) {
    // Días del mes anterior a rm en el año ry
    const prevMonthLastDay = new Date(Date.UTC(ry, rm - 1, 0)).getUTCDate();
    days += prevMonthLastDay;
    months -= 1;
  }
  if (months < 0) {
    months += 12;
    years -= 1;
  }

  const totalMonths = years * 12 + months;
  return { years, months, days, totalMonths };
}

/**
 * Formato exacto del Excel:
 * - Si years === 0: "4m,12d"
 * - Si years > 0: "2a5m"
 */
export function formatAge(parts) {
  if (!parts) return '';
  if (parts.years === 0) return `${parts.months}m,${parts.days}d`;
  return `${parts.years}a${parts.months}m`;
}

/**
 * Devuelve los IDs de grupo de edad sugeridos según la edad calculada.
 */
export function getSuggestedGroupIds(parts, groups = VACCINE_GROUPS) {
  if (!parts) return [];
  const matches = [];
  for (const g of groups) {
    const r = g.ageRule;
    if (!r) continue;
    if (r.maxMonthsExclusive !== undefined && parts.totalMonths >= r.maxMonthsExclusive) continue;
    if (r.minMonthsInclusive !== undefined && parts.totalMonths < r.minMonthsInclusive) continue;
    if (r.minYearsInclusive !== undefined && parts.years < r.minYearsInclusive) continue;
    if (r.maxYearsInclusive !== undefined && parts.years > r.maxYearsInclusive) continue;
    matches.push(g.id);
  }
  return matches;
}

export function getLocalTodayISO() {
  if (typeof Temporal !== 'undefined' && Temporal.Now?.plainDateISO) {
    return Temporal.Now.plainDateISO().toString();
  }
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}
