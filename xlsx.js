import zlib from 'node:zlib';
import { VACCINE_GROUPS, flattenVaccineColumns, computeAgeParts, formatAge } from './shared/schema.js';

function xmlEsc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function colLetter(idx1Based) {
  let n = idx1Based;
  let s = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    s = String.fromCharCode(65 + rem) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

/* ---------------- Escritor ZIP mínimo (Deflate puro con node:zlib) ---------------- */

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function createZipBuffer(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8');
    const rawBuf = Buffer.isBuffer(entry.content) ? entry.content : Buffer.from(entry.content, 'utf8');
    const compBuf = zlib.deflateRawSync(rawBuf);
    const crc = crc32(rawBuf);

    const local = Buffer.alloc(30 + nameBuf.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4); // version needed
    local.writeUInt16LE(0x0800, 6); // UTF-8
    local.writeUInt16LE(8, 8); // deflate
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compBuf.length, 18);
    local.writeUInt32LE(rawBuf.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    nameBuf.copy(local, 30);

    localParts.push(local, compBuf);

    const central = Buffer.alloc(46 + nameBuf.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(compBuf.length, 20);
    central.writeUInt32LE(rawBuf.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    nameBuf.copy(central, 46);

    centralParts.push(central);
    offset += local.length + compBuf.length;
  }

  const centralSize = centralParts.reduce((acc, b) => acc + b.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralSize, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, ...centralParts, eocd]);
}

/* ---------------- Constructor XLSX nativo ---------------- */

export function buildXlsxBuffer(records, config, subtitleLabel, groups = VACCINE_GROUPS) {
  const vaccineColumns = flattenVaccineColumns(groups);
  const uniqueColors = [];
  for (const col of vaccineColumns) {
    if (col.color) {
      const argb = `FF${col.color.replace('#', '').toUpperCase()}`;
      if (!uniqueColors.includes(argb)) uniqueColors.push(argb);
    }
  }

  // Fills: 0=none, 1=gray125, 2=EEF2F6, 3=FFFFFF, 4=E2E8F0, 5..=colores
  const fillXmls = [
    '<fill><patternFill patternType="none"/></fill>',
    '<fill><patternFill patternType="gray125"/></fill>',
    '<fill><patternFill patternType="solid"><fgColor rgb="FFEEF2F6"/></patternFill></fill>',
    '<fill><patternFill patternType="solid"><fgColor rgb="FFFFFFFF"/></patternFill></fill>',
    '<fill><patternFill patternType="solid"><fgColor rgb="FFE2E8F0"/></patternFill></fill>',
    ...uniqueColors.map((argb) => `<fill><patternFill patternType="solid"><fgColor rgb="${argb}"/></patternFill></fill>`),
  ];

  const colorToFillId = new Map(uniqueColors.map((argb, i) => [argb, 5 + i]));

  // CellXfs base:
  // 0: default
  // 1: titleMain
  // 2: titleSub
  // 3: hdrGroup
  // 4: hdrBase
  // 5: hdrVertical
  // 6: cellCenter
  // 7: cellLeft
  // 8: totalLabel
  // 9: totalNum
  const xfXmls = [
    '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>',
    '<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>',
    '<xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>',
    '<xf numFmtId="0" fontId="4" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>',
    '<xf numFmtId="0" fontId="4" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>',
    '<xf numFmtId="0" fontId="4" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" textRotation="90" wrapText="1"/></xf>',
    '<xf numFmtId="0" fontId="0" fillId="0" borderId="2" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>',
    '<xf numFmtId="0" fontId="0" fillId="0" borderId="2" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>',
    '<xf numFmtId="0" fontId="1" fillId="4" borderId="3" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>',
    '<xf numFmtId="0" fontId="1" fillId="4" borderId="3" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>',
  ];

  const colorStyleMap = new Map();
  for (const hex of uniqueColors) {
    const fid = colorToFillId.get(hex);
    const hdrIdx = xfXmls.length;
    xfXmls.push(
      `<xf numFmtId="0" fontId="4" fillId="${fid}" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>`
    );
    const vertIdx = xfXmls.length;
    xfXmls.push(
      `<xf numFmtId="0" fontId="4" fillId="${fid}" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" textRotation="90" wrapText="1"/></xf>`
    );
    const totIdx = xfXmls.length;
    xfXmls.push(
      `<xf numFmtId="0" fontId="1" fillId="${fid}" borderId="3" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>`
    );
    colorStyleMap.set(hex, { hdrIdx, vertIdx, totIdx });
  }

  const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
 <fonts count="5">
  <font><sz val="9"/><name val="Calibri"/></font>
  <font><b/><sz val="9"/><name val="Calibri"/></font>
  <font><b/><sz val="13"/><color rgb="FF0F4C81"/><name val="Calibri"/></font>
  <font><b/><sz val="9"/><color rgb="FF0B5D4C"/><name val="Calibri"/></font>
  <font><b/><sz val="8"/><name val="Calibri"/></font>
 </fonts>
 <fills count="${fillXmls.length}">${fillXmls.join('')}</fills>
 <borders count="4">
  <border><left/><right/><top/><bottom/><diagonal/></border>
  <border><left style="thin"><color rgb="FF334155"/></left><right style="thin"><color rgb="FF334155"/></right><top style="thin"><color rgb="FF334155"/></top><bottom style="thin"><color rgb="FF334155"/></bottom><diagonal/></border>
  <border><left style="thin"><color rgb="FF94A3B8"/></left><right style="thin"><color rgb="FF94A3B8"/></right><top style="thin"><color rgb="FF94A3B8"/></top><bottom style="thin"><color rgb="FF94A3B8"/></bottom><diagonal/></border>
  <border><left style="thin"><color rgb="FF334155"/></left><right style="thin"><color rgb="FF334155"/></right><top style="medium"><color rgb="FF334155"/></top><bottom style="medium"><color rgb="FF334155"/></bottom><diagonal/></border>
 </borders>
 <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
 <cellXfs count="${xfXmls.length}">${xfXmls.join('')}</cellXfs>
</styleSheet>`;

  const strCell = (r, c, val, styleId) =>
    `<c r="${colLetter(c)}${r}" s="${styleId}" t="inlineStr"><is><t>${xmlEsc(val)}</t></is></c>`;
  const numCell = (r, c, val, styleId) =>
    `<c r="${colLetter(c)}${r}" s="${styleId}"><v>${val}</v></c>`;
  const emptyCell = (r, c, styleId) => `<c r="${colLetter(c)}${r}" s="${styleId}"/>`;

  const merges = [];
  const totalCols = Math.max(10, 8 + vaccineColumns.length);
  const titleEndCol = Math.max(8, Math.floor(totalCols * 0.62));
  const metaStartCol = titleEndCol + 1;

  // Fila 1: Banner institucional
  const lic = [config.licenciada1, config.licenciada2].filter(Boolean).join(' / ');
  const row1Cells = [
    strCell(1, 1, `${config.institucion} — ${config.departamental}`, 2),
    strCell(1, 7, config.titulo, 1),
    strCell(1, metaStartCol, `REGIONAL: ${config.regional} | LIC.: ${lic} | HORARIO: ${config.horario} | ${subtitleLabel}`, 2),
  ];
  merges.push('A1:F1', `G1:${colLetter(titleEndCol)}1`, `${colLetter(metaStartCol)}1:${colLetter(totalCols)}1`);

  // Filas 2..4: Encabezados de 3 niveles
  const row2Map = new Map();
  const row3Map = new Map();
  const row4Map = new Map();

  const fixedCols = [
    { col: 1, label: 'N°', style: 4 },
    { col: 2, label: 'FECHA', style: 5 },
    { col: 3, label: 'C.I. O CELULAR', style: 5 },
    { col: 4, label: 'NOMBRE Y APELLIDO', style: 4 },
    { col: 5, label: 'FECHA DE NACIMIENTO', style: 5 },
    { col: 6, label: 'EDAD', style: 5 },
  ];

  for (const fc of fixedCols) {
    const L = colLetter(fc.col);
    row2Map.set(fc.col, strCell(2, fc.col, fc.label, fc.style));
    row3Map.set(fc.col, emptyCell(3, fc.col, fc.style));
    row4Map.set(fc.col, emptyCell(4, fc.col, fc.style));
    merges.push(`${L}2:${L}4`);
  }

  // SEXO (cols 7..8)
  row2Map.set(7, strCell(2, 7, 'SEXO', 4));
  row2Map.set(8, emptyCell(2, 8, 4));
  row3Map.set(7, emptyCell(3, 7, 4));
  row3Map.set(8, emptyCell(3, 8, 4));
  merges.push('G2:H3');
  row4Map.set(7, strCell(4, 7, 'F', 4));
  row4Map.set(8, strCell(4, 8, 'M', 4));

  let curCol = 9;
  for (const g of groups) {
    const span = g.vaccines.reduce((acc, v) => acc + v.doses.length, 0);
    const startL = colLetter(curCol);
    const endL = colLetter(curCol + span - 1);

    if (g.singleRowHeader) {
      row2Map.set(curCol, strCell(2, curCol, g.label, 5));
      row3Map.set(curCol, emptyCell(3, curCol, 5));
      row4Map.set(curCol, emptyCell(4, curCol, 5));
      merges.push(`${startL}2:${startL}4`);
      curCol += span;
      continue;
    }

    const grpStyle = span === 1 ? 5 : 3;
    row2Map.set(curCol, strCell(2, curCol, g.label, grpStyle));
    for (let k = 1; k < span; k++) {
      row2Map.set(curCol + k, emptyCell(2, curCol + k, grpStyle));
    }
    if (span > 1) merges.push(`${startL}2:${endL}2`);

    let vCol = curCol;
    for (const v of g.vaccines) {
      const vSpan = v.doses.length;
      const vHex = v.color ? `FF${v.color.replace('#', '').toUpperCase()}` : null;
      const vStyles = vHex ? colorStyleMap.get(vHex) : null;
      const vStyleId = vSpan === 1 ? (vStyles ? vStyles.vertIdx : 5) : (vStyles ? vStyles.hdrIdx : 4);

      row3Map.set(vCol, strCell(3, vCol, v.name, vStyleId));
      for (let k = 1; k < vSpan; k++) {
        row3Map.set(vCol + k, emptyCell(3, vCol + k, vStyleId));
      }
      if (vSpan > 1) merges.push(`${colLetter(vCol)}3:${colLetter(vCol + vSpan - 1)}3`);

      v.doses.forEach((d, dIdx) => {
        const dCol = vCol + dIdx;
        const dColor = d.color || v.color;
        const dHex = dColor ? `FF${dColor.replace('#', '').toUpperCase()}` : null;
        const dStyles = dHex ? colorStyleMap.get(dHex) : null;
        const doseTxt = d.excelLabel || d.label;
        const useVert = doseTxt.length > 2;
        const dStyleId = useVert ? (dStyles ? dStyles.vertIdx : 5) : (dStyles ? dStyles.hdrIdx : 4);
        row4Map.set(dCol, strCell(4, dCol, doseTxt, dStyleId));
      });

      vCol += vSpan;
    }

    curCol += span;
  }

  const orderedCells = (map) => {
    const out = [];
    for (let c = 1; c <= totalCols; c++) {
      out.push(map.get(c) || emptyCell(1, c, 0));
    }
    return out.join('');
  };

  const rowsXml = [
    `<row r="1" ht="22" customHeight="1">${row1Cells.join('')}</row>`,
    `<row r="2" ht="32" customHeight="1">${orderedCells(row2Map)}</row>`,
    `<row r="3" ht="46" customHeight="1">${orderedCells(row3Map)}</row>`,
    `<row r="4" ht="34" customHeight="1">${orderedCells(row4Map)}</row>`,
  ];

  // Filas de datos (fila 5 en adelante)
  records.forEach((r, idx) => {
    const rowNum = 5 + idx;
    const age = formatAge(computeAgeParts(r.fechaNacimiento, r.fecha));
    const cells = [
      numCell(rowNum, 1, idx + 1, 6),
      strCell(rowNum, 2, r.fecha || '', 6),
      strCell(rowNum, 3, r.ciCelular || '', 6),
      strCell(rowNum, 4, r.nombre || '', 7),
      strCell(rowNum, 5, r.fechaNacimiento || '', 6),
      strCell(rowNum, 6, age, 6),
      r.sex === 'F' ? numCell(rowNum, 7, 1, 6) : emptyCell(rowNum, 7, 6),
      r.sex === 'M' ? numCell(rowNum, 8, 1, 6) : emptyCell(rowNum, 8, 6),
    ];
    vaccineColumns.forEach((col, vIdx) => {
      const cIdx = 9 + vIdx;
      cells.push(r.vaccines?.[col.key] === 1 ? numCell(rowNum, cIdx, 1, 6) : emptyCell(rowNum, cIdx, 6));
    });
    rowsXml.push(`<row r="${rowNum}" ht="18" customHeight="1">${cells.join('')}</row>`);
  });

  // Fila de totales con =SUM(...)
  const totalRowNum = 5 + records.length;
  const totalCells = [
    strCell(totalRowNum, 1, `TOTALES (${records.length} pacientes)`, 8),
    emptyCell(totalRowNum, 2, 8),
    emptyCell(totalRowNum, 3, 8),
    emptyCell(totalRowNum, 4, 8),
    emptyCell(totalRowNum, 5, 8),
    emptyCell(totalRowNum, 6, 8),
  ];
  merges.push(`A${totalRowNum}:F${totalRowNum}`);

  for (let c = 7; c <= totalCols; c++) {
    let styleId = 9;
    if (c >= 9) {
      const colSpec = vaccineColumns[c - 9];
      if (colSpec?.color) {
        const hex = `FF${colSpec.color.replace('#', '').toUpperCase()}`;
        styleId = colorStyleMap.get(hex)?.totIdx ?? 9;
      }
    }
    if (records.length > 0) {
      const L = colLetter(c);
      totalCells.push(`<c r="${L}${totalRowNum}" s="${styleId}"><f>SUM(${L}5:${L}${totalRowNum - 1})</f></c>`);
    } else {
      totalCells.push(numCell(totalRowNum, c, 0, styleId));
    }
  }
  rowsXml.push(`<row r="${totalRowNum}" ht="20" customHeight="1">${totalCells.join('')}</row>`);

  const sheetXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
 <sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>
 <sheetViews><sheetView workbookViewId="0"><pane xSplit="8" ySplit="4" topLeftCell="I5" activePane="bottomRight" state="frozen"/></sheetView></sheetViews>
 <sheetFormatPr defaultRowHeight="16"/>
 <cols>
  <col min="1" max="1" width="3.5" customWidth="1"/>
  <col min="2" max="2" width="11.5" customWidth="1"/>
  <col min="3" max="3" width="12.5" customWidth="1"/>
  <col min="4" max="4" width="27" customWidth="1"/>
  <col min="5" max="5" width="11.5" customWidth="1"/>
  <col min="6" max="6" width="8" customWidth="1"/>
  <col min="7" max="8" width="3.2" customWidth="1"/>
  <col min="9" max="${totalCols - 1}" width="2.3" customWidth="1"/>
  <col min="${totalCols}" max="${totalCols}" width="3.6" customWidth="1"/>
 </cols>
 <sheetData>${rowsXml.join('')}</sheetData>
 <mergeCells count="${merges.length}">${merges.map((m) => `<mergeCell ref="${m}"/>`).join('')}</mergeCells>
 <pageMargins left="0.12" right="0.12" top="0.18" bottom="0.18" header="0" footer="0"/>
 <pageSetup paperSize="14" orientation="landscape" fitToWidth="1" fitToHeight="0"/>
</worksheet>`;

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
 <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
 <Default Extension="xml" ContentType="application/xml"/>
 <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
 <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
 <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
</Types>`;

  const rootRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
 <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`;

  const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
 <sheets>
  <sheet name="Registro" sheetId="1" r:id="rId1"/>
 </sheets>
 <definedNames>
  <definedName name="_xlnm.Print_Titles" localSheetId="0">Registro!$1:$4</definedName>
 </definedNames>
</workbook>`;

  const workbookRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
 <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
 <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;

  return createZipBuffer([
    { name: '[Content_Types].xml', content: contentTypesXml },
    { name: '_rels/.rels', content: rootRelsXml },
    { name: 'xl/workbook.xml', content: workbookXml },
    { name: 'xl/_rels/workbook.xml.rels', content: workbookRelsXml },
    { name: 'xl/styles.xml', content: stylesXml },
    { name: 'xl/worksheets/sheet1.xml', content: sheetXml },
  ]);
}
