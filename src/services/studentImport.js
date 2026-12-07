/**
 * Student bulk import: the school uploads its OWN list (CSV or Excel) as it is. Nothing to retype or rearrange.
 *
 * The browser reads the file (rows of cells). This file does the thinking:
 *
 *   analyze   finds the heading row (title rows above it are skipped), matches every column to what it holds
 *             (by heading, then by what is inside the column), and lists the school's classes and streams.
 *   check     applies the mapping and the rules to EVERY row and says, row by row, what would happen. Saves nothing.
 *   commit    does the same check on a batch of rows and admits the good ones, one student at a time through
 *             admitStudent() (so every rule of the normal Admit page applies: stream, clashes, billing, audit).
 *             A bad row never stops the good ones.
 *
 * Rules:
 *   - "class" mode: the admin picks ONE class. A class column is optional: if it is there, a row of ANOTHER class is
 *     rejected; a blank cell trusts the chosen class. If the class has streams, every row needs a stream that matches
 *     one of them (a stream column, or one stream chosen for the whole file). Streams are never made up.
 *   - "school" mode: a class column is a must. A blank or unknown class rejects that row.
 *   - A student already in the school (same admission number) is skipped, not duplicated. If the NAME differs it is an error.
 *   - Numbers that would be confused by the payment matcher (343 and ADM343) are never both admitted.
 *   - Excel damage is repaired: 0712.. losing its zero, 3.0 for 3, 7.12E+08 phone numbers, ALL CAPS names, "1,500.00" balances.
 */
const { pool } = require('../db/db');
const { getSchoolActiveYear } = require('./promotion');
const { admitStudent, checkAdmissionFormat, cleanText } = require('./studentAdmission');
const { splitAdmission } = require('../matching/matcher');
const { logAudit } = require('./audit');

const MAX_ROWS = 5000;
const MAX_COLS = 60;
const FIELDS = ['admission_no', 'full_name', 'first_name', 'middle_name', 'last_name', 'class', 'stream', 'guardian_name', 'phone', 'phone2', 'relationship', 'balance'];

function refuse(message, status = 400) { const e = new Error(message); e.status = status; return e; }
const key = (s) => String(s == null ? '' : s).toLowerCase().replace(/[^a-z0-9]/g, '');
const txt = (v) => (v == null ? '' : typeof v === 'number' ? numText(v) : cleanText(v));
function numText(n) { return Number.isInteger(n) ? String(n) : String(n); }

/* ---------------- headings ---------------- */
const ALIASES = {
  admission_no: ['admno', 'admissionno', 'admissionnumber', 'admission', 'adm', 'admn', 'admnumber', 'regno', 'registrationno', 'registrationnumber', 'reg', 'studentno', 'studentnumber', 'studentid', 'pupilno', 'learnerno', 'rollno', 'roll', 'no', 'number', 'admno.', 'adm.no', 'admissionnos'],
  full_name: ['name', 'names', 'fullname', 'fullnames', 'studentname', 'studentsname', 'nameofstudent', 'learnername', 'nameoflearner', 'pupilname', 'nameofpupil', 'learner', 'student', 'pupil', 'studentfullname', 'allnames'],
  first_name: ['firstname', 'fname', 'givenname', 'forename', 'first', 'firstnames'],
  middle_name: ['middlename', 'othername', 'othernames', 'middle', 'mname', 'secondname'],
  last_name: ['lastname', 'surname', 'lname', 'familyname', 'sname', 'last'],
  class: ['class', 'grade', 'form', 'level', 'classname', 'currentclass', 'std', 'standard', 'gradelevel', 'classgrade', 'year', 'classform'],
  stream: ['stream', 'streamname', 'section', 'classstream', 'streams', 'div', 'division'],
  guardian_name: ['parent', 'parentname', 'guardian', 'guardianname', 'nameofparent', 'nameofguardian', 'nextofkin', 'nok', 'parentguardian', 'parentsname', 'fathersname', 'mothersname', 'parentorguardian', 'guardiansname', 'parents', 'father', 'mother'],
  phone: ['phone', 'phoneno', 'phonenumber', 'mobile', 'mobileno', 'contact', 'contacts', 'tel', 'telephone', 'telno', 'parentphone', 'parentcontact', 'parentmobile', 'parentphoneno', 'guardianphone', 'guardiancontact', 'guardianmobile', 'parentphonenumber', 'guardianphoneno', 'parentstel', 'parentscontact', 'phone1', 'contact1', 'tel1', 'mobile1', 'cell', 'cellphone', 'whatsapp'],
  phone2: ['phone2', 'phoneno2', 'alternativephone', 'alternatephone', 'altphone', 'secondphone', 'otherphone', 'secondarycontact', 'alternativecontact', 'alternatecontact', 'contact2', 'tel2', 'mobile2', 'altcontact', 'secondcontact', 'phonenumber2'],
  relationship: ['relationship', 'relation', 'parentrelationship', 'relationtostudent', 'relationtolearner'],
  balance: ['balance', 'openingbalance', 'startingbalance', 'arrears', 'feebalance', 'feesbalance', 'balbf', 'balancebf', 'balancebroughtforward', 'bf', 'broughtforward', 'outstanding', 'feearrears', 'amountdue', 'balcf', 'balancecf', 'opening', 'feesarrears', 'outstandingbalance', 'totalbalance'],
};
const ALIAS_OF = new Map();
for (const f of FIELDS) for (const a of ALIASES[f]) if (!ALIAS_OF.has(a)) ALIAS_OF.set(a, f);

function headingField(h) {
  const k = key(h);
  if (!k) return null;
  if (ALIAS_OF.has(k)) return ALIAS_OF.get(k);
  if (/phone|mobile|tel(?!l)|cell|whatsapp/.test(k)) return /2|alt|second|other/.test(k) ? 'phone2' : 'phone';
  if (/admission|admno|regno|registration/.test(k)) return 'admission_no';
  if (/stream/.test(k)) return 'stream';
  if (/balance|arrear|brought|outstanding/.test(k)) return 'balance';
  if (/guardian|parent|nextofkin/.test(k)) return 'guardian_name';
  if (/surname|lastname/.test(k)) return 'last_name';
  if (/firstname/.test(k)) return 'first_name';
  if (/student|learner|pupil|fullname/.test(k)) return 'full_name';
  if (/^(grade|class|form)/.test(k)) return 'class';
  return null;
}

/* ---------------- classes ---------------- */
function classKeys(name) {
  const k = key(name), out = new Set([k]);
  const g = /^grade(\d+)$/.exec(k);
  if (g) { const n = g[1]; ['g' + n, 'gr' + n, 'grade' + n, 'class' + n, 'std' + n, 'standard' + n, 'form' + n, n, 'g.' + n].forEach((x) => out.add(key(x) === x ? x : key(x))); out.add(n); }
  const p = /^pp(\d)$/.exec(k);
  if (p) { out.add('preprimary' + p[1]); out.add('pp' + p[1]); out.add('preprimaryone'.replace('one', p[1] === '1' ? 'one' : 'two')); }
  if (k === 'playgroup') { out.add('pg'); out.add('playgroup'); }
  return out;
}

async function loadContext(schoolId, db = pool) {
  const year = await getSchoolActiveYear(schoolId, db);
  if (!year) throw refuse('There is no academic year yet. Set the terms first (Academic years & terms).', 409);
  const classes = (await db.query(
    `SELECT c.id, c.name, c.sort_order FROM classes c JOIN school_classes sc ON sc.class_id = c.id
     WHERE sc.school_id = $1 AND sc.enabled = TRUE ORDER BY c.sort_order`, [schoolId])).rows;
  const streams = (await db.query(
    `SELECT id, class_id, name FROM streams WHERE school_id = $1 AND academic_year_id = $2 ORDER BY class_id, name`, [schoolId, year.id])).rows;
  const byClass = new Map(classes.map((c) => [c.id, { ...c, streams: streams.filter((s) => s.class_id === c.id) }]));
  const lookup = new Map();                                  // class key -> class id
  for (const c of classes) for (const k of classKeys(c.name)) if (!lookup.has(k)) lookup.set(k, c.id);
  return { year, classes: Array.from(byClass.values()), byClass, lookup };
}

function findClass(ctx, raw, maps) {
  const k = key(raw);
  if (!k) return null;
  if (maps && maps[k] && ctx.byClass.has(Number(maps[k]))) return ctx.byClass.get(Number(maps[k]));
  const id = ctx.lookup.get(k);
  return id ? ctx.byClass.get(id) : null;
}

function findStream(cls, raw, maps) {
  const k = key(raw);
  if (!k || !cls) return null;
  if (maps && maps[k]) { const s = cls.streams.find((x) => x.id === Number(maps[k])); if (s) return s; }
  const direct = cls.streams.find((s) => key(s.name) === k);
  if (direct) return direct;
  // "Grade 12 East", "12E", "East 12": take the class words off the front or back
  const prefixes = Array.from(classKeys(cls.name)).sort((a, b) => b.length - a.length);
  for (const p of prefixes) {
    for (const rest of [k.startsWith(p) ? k.slice(p.length) : null, k.endsWith(p) ? k.slice(0, k.length - p.length) : null]) {
      if (!rest) continue;
      const s = cls.streams.find((x) => key(x.name) === rest);
      if (s) return s;
    }
  }
  return null;
}

/* ---------------- cell cleaning ---------------- */
function cleanAdmission(v) {
  if (typeof v === 'number') return Number.isInteger(v) ? String(v) : String(v);
  let s = txt(v);
  if (/^\d+\.0+$/.test(s)) s = s.replace(/\.0+$/, '');         // Excel: 343.0
  return s.replace(/\s*([/-])\s*/g, '$1');                     // "2024 / 015" -> "2024/015"
}
function stripPrefix(no) {                                     // ADM343, ADM/343, Adm.343 -> 343 (only if what is left is valid)
  const m = /^[A-Za-z][A-Za-z .]*?[\s./:#-]*(\d[\d/-]*)$/.exec(no);
  return m ? m[1] : null;
}
function titleCase(name) {
  const hasLower = /[a-z]/.test(name), hasUpper = /[A-Z]/.test(name);
  if (hasLower && hasUpper) return name;                       // already mixed: the school's own spelling stays
  return name.toLowerCase().replace(/(^|[\s\-'’.])([a-z])/g, (m, a, b) => a + b.toUpperCase()).replace(/\bMc([a-z])/g, (m, c) => 'Mc' + c.toUpperCase());
}
function buildName(r) {
  if (r.full_name) return cleanText(r.full_name);
  return cleanText([r.first_name, r.middle_name, r.last_name].filter(Boolean).join(' '));
}

// one phone from Excel's many shapes -> 07XXXXXXXX (Kenya) or +digits (abroad). null when it is not a phone.
function normPhone(raw) {
  let s = typeof raw === 'number' ? (Number.isInteger(raw) ? String(raw) : String(raw)) : cleanText(raw);
  if (!s) return null;
  if (/^\d(\.\d+)?e\+?\d+$/i.test(s)) { const n = Number(s); if (Number.isFinite(n)) s = String(Math.round(n)); }
  if (/^\d+\.0+$/.test(s)) s = s.replace(/\.0+$/, '');
  const plus = s.trim().startsWith('+');
  const d = s.replace(/\D/g, '');
  if (/^254[17]\d{8}$/.test(d)) return '0' + d.slice(3);
  if (/^0[17]\d{8}$/.test(d)) return d;
  if (/^[17]\d{8}$/.test(d)) return '0' + d;                  // the leading 0 was eaten
  if (/^00254[17]\d{8}$/.test(d)) return '0' + d.slice(5);
  if (plus && /^\d{9,15}$/.test(d)) return '+' + d;
  return null;
}
function splitPhones(raw) {
  if (raw == null || raw === '') return [];
  const s = typeof raw === 'number' ? String(raw) : String(raw);
  return s.split(/[/,;&|\n]|\s+(?:and|na|or)\s+/i).map((x) => x.trim()).filter(Boolean);
}
function parseMoney(raw) {
  if (raw == null || raw === '') return { value: null };
  if (typeof raw === 'number') return Number.isFinite(raw) ? { value: raw } : { error: 'not a number' };
  let s = cleanText(raw);
  if (!s || /^(-|–|—|nil|n\/a|na|none|0)$/i.test(s)) return { value: null };
  let neg = false;
  if (/^\(.*\)$/.test(s)) { neg = true; s = s.slice(1, -1); }
  if (/\bcr\b/i.test(s)) neg = !neg;
  s = s.replace(/kes|ksh?s?|\/=|=|cr|dr/gi, '').replace(/[,\s]/g, '');
  if (s.startsWith('-')) { neg = !neg; s = s.slice(1); }
  if (!/^\d+(\.\d+)?$/.test(s)) return { error: 'not a number' };
  const n = Number(s) * (neg ? -1 : 1);
  return { value: Math.abs(n * 100 - Math.round(n * 100)) > 1e-6 ? Math.round(n * 100) / 100 : n };
}

/* ---------------- analyze ---------------- */
function guessHeaderRow(rows) {
  let best = 0, bestScore = -1;
  for (let i = 0; i < Math.min(rows.length, 15); i++) {
    const cells = (rows[i] || []).map(txt);
    const filled = cells.filter(Boolean).length;
    if (filled < 2) continue;
    const hits = new Set(cells.map(headingField).filter(Boolean)).size;
    const score = hits * 10 + Math.min(filled, 8) - (cells.some((c) => /^\d+(\.\d+)?$/.test(c)) ? 6 : 0);
    if (score > bestScore) { bestScore = score; best = i; }
  }
  return best;
}

function suggestMapping(headers, dataRows, ctx) {
  const mapping = {}, used = new Set(), how = {};
  headers.forEach((h, i) => {
    const f = headingField(h);
    if (!f || f in mapping) return;
    mapping[f] = i; used.add(i); how[f] = 'heading';
  });
  const col = (i) => dataRows.slice(0, 300).map((r) => (r || [])[i]).filter((v) => v != null && String(v).trim() !== '');
  headers.forEach((h, i) => {
    if (used.has(i)) return;
    const vals = col(i);
    if (vals.length < 3) return;
    const share = (fn) => vals.filter(fn).length / vals.length;
    if (!('class' in mapping) && share((v) => !!findClass(ctx, v)) >= 0.8) { mapping.class = i; used.add(i); how.class = 'values'; return; }
    if (!('phone' in mapping) && share((v) => splitPhones(v).some((p) => normPhone(p))) >= 0.8) { mapping.phone = i; used.add(i); how.phone = 'values'; return; }
    if (!('admission_no' in mapping) && share((v) => /^\d[\d/-]*$/.test(cleanAdmission(v))) >= 0.95 && new Set(vals.map(cleanAdmission)).size >= vals.length * 0.97) { mapping.admission_no = i; used.add(i); how.admission_no = 'values'; return; }
    if (!('full_name' in mapping) && !('first_name' in mapping) && share((v) => /^[A-Za-z][A-Za-z'’.\- ]+\s+[A-Za-z]/.test(String(v))) >= 0.9) { mapping.full_name = i; used.add(i); how.full_name = 'values'; }
  });
  return { mapping, how };
}

async function analyze(schoolId, { rows, header_row } = {}, deps = {}) {
  const db = deps.pool || pool;
  const sheet = checkSheet(rows);
  const ctx = await loadContext(schoolId, db);
  const hr = Number.isInteger(header_row) && header_row >= 0 && header_row < sheet.length ? header_row : guessHeaderRow(sheet);
  const headers = (sheet[hr] || []).map((h, i) => txt(h) || `Column ${i + 1}`);
  const data = sheet.slice(hr + 1);
  const { mapping, how } = suggestMapping(headers, data, ctx);
  const sample = data.filter((r) => (r || []).some((c) => txt(c))).slice(0, 5).map((r) => headers.map((_, i) => txt((r || [])[i])));
  return {
    header_row: hr, headers, mapping, how, sample,
    rows_found: data.filter((r) => (r || []).some((c) => txt(c))).length,
    year: ctx.year.year,
    classes: ctx.classes.map((c) => ({ id: c.id, name: c.name, streams: c.streams.map((s) => ({ id: s.id, name: s.name })) })),
  };
}

function checkSheet(rows) {
  if (!Array.isArray(rows) || !rows.length) throw refuse('The file is empty.');
  if (rows.length > MAX_ROWS + 20) throw refuse(`This file has more than ${MAX_ROWS} rows. Split it by class and upload each part.`);
  if (rows.some((r) => !Array.isArray(r))) throw refuse('The file could not be read as a table.');
  if (rows.some((r) => r.length > MAX_COLS)) throw refuse(`A row has more than ${MAX_COLS} columns. Is this the right sheet?`);
  return rows;
}

/* ---------------- evaluate ---------------- */
/**
 * body: { rows (all rows of the sheet), header_row, mapping {field: columnIndex}, mode: 'class'|'school', class_id,
 *         default_stream_id, value_maps: {class:{key:id}, stream:{key:id}}, strip_prefix (default true), from, to (row batch for commit) }
 */
async function evaluate(schoolId, body, db = pool) {
  const b = body || {};
  const sheet = checkSheet(b.rows);
  const mode = b.mode === 'school' ? 'school' : 'class';
  const hr = Number.isInteger(b.header_row) ? b.header_row : 0;
  const mapping = {};
  for (const f of FIELDS) if (b.mapping && Number.isInteger(b.mapping[f]) && b.mapping[f] >= 0) mapping[f] = b.mapping[f];
  const nameOk = 'full_name' in mapping || ('first_name' in mapping || 'last_name' in mapping);
  if (!('admission_no' in mapping)) throw refuse('Tell us which column holds the admission number.');
  if (!nameOk) throw refuse('Tell us which column holds the student name (or first and last names).');
  const ctx = await loadContext(schoolId, db);
  const classMaps = (b.value_maps && b.value_maps.class) || {}, streamMaps = (b.value_maps && b.value_maps.stream) || {};
  const doStrip = b.strip_prefix !== false;

  let chosen = null, defaultStream = null;
  if (mode === 'class') {
    chosen = ctx.byClass.get(Number(b.class_id));
    if (!chosen) throw refuse('Choose the class this file is for.');
    if (b.default_stream_id != null && b.default_stream_id !== '') {
      defaultStream = chosen.streams.find((s) => s.id === Number(b.default_stream_id));
      if (!defaultStream) throw refuse(`That stream is not part of ${chosen.name} for ${ctx.year.year}.`);
    }
  } else if (!('class' in mapping)) {
    throw refuse('A whole-school file needs a class column. Tell us which column holds the class, or import one class at a time.');
  }

  // what is already in the school
  const existing = (await db.query('SELECT id, admission_no, full_name FROM students WHERE school_id = $1', [schoolId])).rows;
  const sameKey = new Map(), splitKey = new Map();
  for (const s of existing) {
    sameKey.set(String(s.admission_no).replace(/\s+/g, ' ').trim().toLowerCase(), s);
    const sk = splitAdmission(s.admission_no).key.join('/');
    if (!splitKey.has(sk)) splitKey.set(sk, s);
  }
  const fileSame = new Map(), fileSplit = new Map();

  const get = (r, f) => (f in mapping ? r[mapping[f]] : undefined);
  const out = [], unknownClass = new Map(), unknownStream = new Map();
  const totals = { ok: 0, skip: 0, error: 0, warnings: 0, owed: 0, credit: 0 };
  const per = new Map();
  let blank = 0;
  const from = Number.isInteger(b.from) ? b.from : 0, to = Number.isInteger(b.to) ? b.to : sheet.length;

  for (let i = hr + 1; i < sheet.length; i++) {
    const r = sheet[i] || [];
    if (!r.some((c) => txt(c))) { blank++; continue; }
    const rowNo = i + 1;
    const errs = [], warns = [];
    const adm0 = cleanAdmission(get(r, 'admission_no'));
    // repeated headings in the middle of the sheet, "TOTAL" lines
    if (key(adm0) === key(sheet[hr][mapping.admission_no]) || r.some((c) => /^(grand\s*total|sub\s*total|total)s?\b/i.test(txt(c)))) continue;

    let adm = adm0;
    if (!adm) errs.push('No admission number.');
    else {
      if (adm.length > 40) errs.push('The admission number is too long (40 characters at most).');
      else {
        try { checkAdmissionFormat(adm); } catch (e) {
          const stripped = doStrip ? stripPrefix(adm) : null;
          if (stripped) { warns.push(`Admission number "${adm}" has letters, saved as "${stripped}".`); adm = stripped; }
          else errs.push(`Admission number "${adm}" is not allowed: digits, / and - only, no letters.`);
        }
      }
    }

    let name = buildName({ full_name: txt(get(r, 'full_name')), first_name: txt(get(r, 'first_name')), middle_name: txt(get(r, 'middle_name')), last_name: txt(get(r, 'last_name')) });
    if (name.length < 2) errs.push('No student name.');
    else if (name.length > 100) errs.push('The name is longer than 100 characters.');
    else name = titleCase(name);

    // class
    let cls = null;
    const rawClass = txt(get(r, 'class'));
    if (mode === 'class') {
      cls = chosen;
      if (rawClass) {
        const found = findClass(ctx, rawClass, classMaps);
        if (!found) { errs.push(`Class "${rawClass}" is not a class in this school. This file is for ${chosen.name}.`); bump(unknownClass, rawClass); }
        else if (found.id !== chosen.id) errs.push(`This student is in ${found.name}, but you are importing ${chosen.name}.`);
      }
    } else if (!rawClass) errs.push('No class. A whole-school file needs a class on every row.');
    else {
      cls = findClass(ctx, rawClass, classMaps);
      if (!cls) { errs.push(`Class "${rawClass}" is not a class this school has switched on.`); bump(unknownClass, rawClass); }
    }

    // stream
    let stream = null;
    const rawStream = txt(get(r, 'stream'));
    if (cls) {
      if (cls.streams.length) {
        if (rawStream) {
          stream = findStream(cls, rawStream, streamMaps);
          if (!stream) { errs.push(`Stream "${rawStream}" does not exist in ${cls.name}. Streams here: ${cls.streams.map((s) => s.name).join(', ')}.`); bump(unknownStream, cls.id + '|' + rawStream, { class_id: cls.id, class_name: cls.name, value: rawStream }); }
        } else if (mode === 'class' && defaultStream) { stream = defaultStream; }
        else errs.push(`No stream. ${cls.name} has streams (${cls.streams.map((s) => s.name).join(', ')}), so every student needs one.`);
      } else if (rawStream) {
        errs.push(`"${rawStream}" is a stream, but ${cls.name} has no streams set up for ${ctx.year.year}. Add the streams first (Classes), or clear the column.`);
      }
    }

    // parents and phones
    const contacts = [];
    const seenPhones = new Set();
    const gname = cleanText(txt(get(r, 'guardian_name'))).slice(0, 100) || null;
    const rel = cleanText(txt(get(r, 'relationship'))).slice(0, 30) || null;
    for (const f of ['phone', 'phone2']) {
      if (!(f in mapping)) continue;
      for (const piece of splitPhones(get(r, f))) {
        const p = normPhone(piece);
        if (!p) { warns.push(`"${piece}" is not a phone number, so it was left out.`); continue; }
        if (seenPhones.has(p)) continue;
        seenPhones.add(p);
        contacts.push({ name: gname, phone: p, relationship: rel });
      }
    }
    if (!contacts.length && gname) contacts.push({ name: gname, phone: null, relationship: rel });
    if (!seenPhones.size) warns.push('No parent phone: the parent cannot sign in to the portal until one is added.');
    if (contacts.length > 10) { contacts.length = 10; warns.push('More than 10 contacts: the first 10 were kept.'); }

    // money
    let balance = null;
    if ('balance' in mapping) {
      const m = parseMoney(get(r, 'balance'));
      if (m.error) errs.push(`The balance "${txt(get(r, 'balance'))}" is not a number.`);
      else if (m.value != null) {
        if (Math.abs(m.value) > 100000000) errs.push('That balance looks like a typing mistake.');
        else balance = m.value === 0 ? null : m.value;
      }
    }

    // admission number against the school and the rest of the file
    let status = errs.length ? 'error' : 'ok';
    let note = null;
    if (adm && !errs.length) {
      const sk = adm.replace(/\s+/g, ' ').trim().toLowerCase();
      const spk = splitAdmission(adm).key.join('/');
      const inDb = sameKey.get(sk);
      const confusable = splitKey.get(spk);
      if (inDb) {
        if (key(inDb.full_name) === key(name)) { status = 'skip'; note = `Already in the school (${inDb.admission_no}).`; }
        else { status = 'error'; errs.push(`Admission number ${inDb.admission_no} already belongs to ${inDb.full_name}.`); }
      } else if (confusable) {
        status = 'error'; errs.push(`"${adm}" would be confused with "${confusable.admission_no}" (${confusable.full_name}) when a payment arrives.`);
      } else if (fileSame.has(sk)) {
        status = 'error'; errs.push(`Admission number ${adm} is repeated in this file (row ${fileSame.get(sk)}).`);
      } else if (fileSplit.has(spk)) {
        status = 'error'; errs.push(`"${adm}" would be confused with the number on row ${fileSplit.get(spk)}.`);
      }
      if (status === 'ok') { fileSame.set(sk, rowNo); fileSplit.set(spk, rowNo); }
    }

    if (status === 'ok') {
      totals.ok++;
      if (balance != null) { if (balance > 0) totals.owed += balance; else totals.credit += -balance; }
      const pk = cls.name + (stream ? ' ' + stream.name : '');
      per.set(pk, (per.get(pk) || 0) + 1);
    } else if (status === 'skip') totals.skip++; else totals.error++;
    if (warns.length) totals.warnings++;

    out.push({
      row: rowNo, status, errors: errs, warnings: warns, note,
      admission_no: adm || adm0 || '', full_name: name, class_id: cls ? cls.id : null, class_name: cls ? cls.name : (rawClass || ''),
      stream_id: stream ? stream.id : null, stream_name: stream ? stream.name : (rawStream || ''), contacts, starting_balance: balance,
    });
  }

  return {
    ctx, mode, rows: out, from, to,
    summary: {
      total: out.length, ok: totals.ok, skipped: totals.skip, errors: totals.error, with_warnings: totals.warnings, blank_rows: blank,
      owed: Math.round(totals.owed * 100) / 100, credit: Math.round(totals.credit * 100) / 100,
      by_class: Array.from(per, ([name, n]) => ({ name, n })).sort((a, c) => a.name.localeCompare(c.name, undefined, { numeric: true })),
      unknown_classes: Array.from(unknownClass.values()),
      unknown_streams: Array.from(unknownStream.values()),
    },
  };
  function bump(map, k, extra) { const e = map.get(k) || { value: typeof k === 'string' && k.includes('|') ? k.split('|').slice(1).join('|') : k, count: 0, ...(extra || {}) }; e.count++; map.set(k, e); }
}

async function check(schoolId, body, deps = {}) {
  const r = await evaluate(schoolId, body, deps.pool || pool);
  return { mode: r.mode, year: r.ctx.year.year, summary: r.summary, rows: r.rows };
}

/* ---------------- commit ---------------- */
// Admits the good rows of ONE batch (the browser sends the sheet in pieces of ~150 rows so the page can show progress).
async function commit(schoolId, body, { staffId = null } = {}, deps = {}) {
  const db = deps.pool || pool;
  const b = body || {};
  const sheet = checkSheet(b.rows);
  const hr = Number.isInteger(b.header_row) ? b.header_row : 0;
  const lo = Math.max(hr + 1, Number.isInteger(b.from) ? b.from : hr + 1);
  const hi = Math.min(sheet.length, Number.isInteger(b.to) ? b.to : sheet.length);
  if (hi - lo > 400) throw refuse('Send at most 400 rows at a time.');
  // evaluate only this batch's rows (blank everywhere else) but keep the heading row so mapping works
  const slice = sheet.map((r, i) => (i === hr || (i >= lo && i < hi) ? r : []));
  const ev = await evaluate(schoolId, { ...b, rows: slice }, db);
  const results = [];
  for (const row of ev.rows) {
    if (row.status !== 'ok') { results.push({ row: row.row, status: row.status, errors: row.errors, note: row.note, admission_no: row.admission_no, full_name: row.full_name }); continue; }
    try {
      const made = await admitStudent(schoolId, {
        admissionNo: row.admission_no, fullName: row.full_name, classId: row.class_id, streamId: row.stream_id,
        contacts: row.contacts, startingBalance: row.starting_balance,
      }, { staffId, quiet: true }, deps);
      results.push({ row: row.row, status: 'added', admission_no: made.student.admission_no, full_name: made.student.full_name, class: made.student.class, stream: made.student.stream });
    } catch (e) {
      results.push({ row: row.row, status: 'error', errors: [e.message], admission_no: row.admission_no, full_name: row.full_name });
    }
  }
  return {
    added: results.filter((x) => x.status === 'added').length,
    skipped: results.filter((x) => x.status === 'skip').length,
    failed: results.filter((x) => x.status === 'error').length,
    results,
  };
}

async function finish(schoolId, { added = 0, skipped = 0, failed = 0, file_name = null, class_name = null } = {}, { staffId = null } = {}) {
  const n = (x) => Math.max(0, Math.min(100000, Number(x) || 0));
  await logAudit({ schoolId, staffId, action: 'students_imported', detail: { added: n(added), skipped: n(skipped), failed: n(failed), file_name: file_name ? String(file_name).slice(0, 120) : null, class: class_name ? String(class_name).slice(0, 60) : null } });
  return { ok: true };
}

module.exports = { analyze, check, commit, finish, evaluate, normPhone, parseMoney, headingField, guessHeaderRow, MAX_ROWS };
