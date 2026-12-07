/* page-import.js - Import students from the school's own CSV / Excel file, as it is.
   1. Choose the file   (CSV, or Excel .xlsx; heading rows, title rows and odd headings are handled)
   2. Check the columns (matched for you; change any), choose ONE class or the WHOLE school
   3. Review            (every row checked: ready / already in school / needs fixing; fix whole groups at once)
   4. Import            (in batches, with progress; a bad row never stops the good ones)
   Add to index.html AFTER page-admit.js:  <script src="js/page-import.js"></script>
   Needs js/vendor/read-excel-file.min.js (loaded only when an Excel file is chosen). Admin only (the server checks too). */

const imp = {
  step: 1, file: null, sheets: null, sheetName: null, rows: null, headerRow: 0, headers: [], how: {}, mapping: {}, sample: [],
  classes: [], year: null, mode: 'class', classId: '', streamId: '', stripPrefix: true, valueMaps: { class: {}, stream: {} },
  check: null, filter: 'problems', page: 0, busy: false, err: null, progress: null, result: null, token: 0,
};
const IMP_FIELDS = [
  ['admission_no', 'Admission number', true], ['full_name', 'Full name', false], ['first_name', 'First name', false], ['middle_name', 'Middle / other names', false],
  ['last_name', 'Surname', false], ['class', 'Class', false], ['stream', 'Stream', false], ['guardian_name', 'Parent / guardian name', false],
  ['phone', 'Parent phone', false], ['phone2', 'Second phone', false], ['relationship', 'Relationship', false], ['balance', 'Balance brought forward', false],
];
const IMP_PAGE = 100, IMP_BATCH = 150;

(function () {
  if (document.getElementById('impStyle')) return;
  const css = document.createElement('style');
  css.id = 'impStyle';
  css.textContent = [
    '.imp-card{background:var(--surface);border:1px solid var(--line);border-radius:14px;padding:22px;margin-bottom:16px}',
    '.imp-h{font-family:"Fraunces",serif;font-size:16px;font-weight:600;margin:0 0 4px}',
    '.imp-help{font-size:12.5px;color:var(--muted);margin:0 0 14px;line-height:1.55}',
    '.imp-steps{display:flex;gap:8px;margin:0 0 18px;flex-wrap:wrap}',
    '.imp-st{font-size:12px;padding:6px 12px;border-radius:99px;border:1px solid var(--line);color:var(--muted)}',
    '.imp-st.on{border-color:var(--matched);color:var(--ink);background:rgba(47,111,98,.14);font-weight:600}',
    '.imp-st.done{color:var(--ink)}',
    '.imp-drop{border:2px dashed var(--line);border-radius:14px;padding:44px 20px;text-align:center;cursor:pointer;background:var(--bg)}',
    '.imp-drop:hover,.imp-drop.over{border-color:var(--matched)}',
    '.imp-drop b{display:block;font-size:15px;margin-bottom:6px}.imp-drop span{font-size:12.5px;color:var(--muted)}',
    '.imp-in{font:inherit;font-size:13.5px;color:var(--ink);background:var(--bg);border:1px solid var(--line);border-radius:9px;padding:8px 10px;min-width:0;max-width:100%;box-sizing:border-box}',
    '.imp-btn{font:inherit;font-size:13.5px;border:1px solid var(--line);background:var(--bg);color:var(--ink);border-radius:10px;padding:9px 16px;cursor:pointer}',
    '.imp-btn:hover{border-color:var(--muted)}.imp-btn.go{background:var(--matched);border-color:var(--matched);color:#fff;font-weight:600}.imp-btn:disabled{opacity:.5;cursor:default}',
    '.imp-btn:focus-visible,.imp-in:focus-visible{outline:2px solid var(--matched);outline-offset:2px}',
    '.imp-seg{display:inline-flex;border:1px solid var(--line);border-radius:10px;overflow:hidden}',
    '.imp-seg button{font:inherit;font-size:13px;border:0;background:var(--bg);color:var(--ink);padding:9px 16px;cursor:pointer}',
    '.imp-seg button.on{background:rgba(47,111,98,.18);font-weight:600}',
    '.imp-row{display:flex;gap:14px;flex-wrap:wrap;align-items:flex-end;margin-bottom:14px}',
    '.imp-row label{display:block;font-size:12px;color:var(--muted);margin-bottom:5px}',
    '.imp-map{width:100%;border-collapse:collapse;font-size:13px}',
    '.imp-map th{text-align:left;font-size:11.5px;letter-spacing:.05em;text-transform:uppercase;color:var(--muted);padding:6px 8px;border-bottom:1px solid var(--line)}',
    '.imp-map td{padding:8px;border-bottom:1px solid var(--line);vertical-align:middle}',
    '.imp-eg{color:var(--muted);font-size:12px;max-width:260px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
    '.imp-auto{font-size:11px;color:var(--matched);margin-left:6px}',
    '.imp-cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px;margin-bottom:16px}',
    '.imp-k{border:1px solid var(--line);border-radius:12px;padding:14px;background:var(--bg)}.imp-k b{display:block;font-size:24px;font-family:"IBM Plex Mono",monospace}.imp-k span{font-size:12px;color:var(--muted)}',
    '.imp-k.good b{color:var(--matched)}.imp-k.bad b{color:var(--alert)}',
    '.imp-fix{border:1px solid var(--line);border-radius:12px;padding:14px;margin-bottom:12px;background:var(--bg)}',
    '.imp-fix p{margin:0 0 8px;font-size:13px}.imp-fixrow{display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin:6px 0;font-size:13px}',
    '.imp-tabs{display:flex;gap:6px;flex-wrap:wrap;margin:0 0 10px}',
    '.imp-tabs button{font:inherit;font-size:12.5px;border:1px solid var(--line);background:var(--bg);color:var(--ink);border-radius:99px;padding:6px 13px;cursor:pointer}',
    '.imp-tabs button.on{border-color:var(--matched);background:rgba(47,111,98,.14);font-weight:600}',
    '.imp-wrap{overflow-x:auto;border:1px solid var(--line);border-radius:12px}',
    '.imp-tb{width:100%;border-collapse:collapse;font-size:12.5px}',
    '.imp-tb th{position:sticky;top:0;text-align:left;font-size:11px;letter-spacing:.05em;text-transform:uppercase;color:var(--muted);padding:8px;background:var(--surface);border-bottom:1px solid var(--line);white-space:nowrap}',
    '.imp-tb td{padding:7px 8px;border-bottom:1px solid var(--line);vertical-align:top}',
    '.imp-tb tr.error td:first-child{box-shadow:inset 3px 0 var(--alert)}.imp-tb tr.skip td:first-child{box-shadow:inset 3px 0 var(--muted)}.imp-tb tr.ok td:first-child{box-shadow:inset 3px 0 var(--matched)}',
    '.imp-why{color:var(--alert);font-size:12px}.imp-warn{color:var(--muted);font-size:12px}',
    '.imp-bar{height:12px;border-radius:99px;background:var(--line);overflow:hidden;margin:12px 0}.imp-bar i{display:block;height:100%;background:var(--matched);transition:width .2s}',
    '.imp-msg{border-radius:10px;padding:11px 14px;font-size:13px;margin:12px 0;background:rgba(200,60,60,.1);border:1px solid var(--alert);color:var(--ink)}',
    '.imp-actions{display:flex;gap:10px;flex-wrap:wrap;margin-top:16px;align-items:center}',
    '@media(max-width:640px){.imp-card{padding:16px}}',
  ].join('\n');
  document.head.appendChild(css);
})();

const impEl = function (id) { return document.getElementById(id); };
const impBase = function () { return '/schools/' + live.staff.school_id; };
const impMoney = function (n) { return money(Number(n) || 0); };

/* ---------------- reading the file ---------------- */
function impParseCsv(text) {
  if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
  const firstLine = text.split(/\r?\n/, 1)[0] || '';
  const counts = { ',': 0, ';': 0, '\t': 0 };
  let inq = false;
  for (const ch of firstLine) { if (ch === '"') inq = !inq; else if (!inq && ch in counts) counts[ch]++; }
  const delim = Object.keys(counts).sort(function (a, b) { return counts[b] - counts[a]; })[0];
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c;
    } else if (c === '"') q = true;
    else if (c === delim) { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows;
}
function impCsvOut(rows) {
  return '﻿' + rows.map(function (r) { return r.map(function (v) { v = v == null ? '' : String(v); return /[",\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }).join(','); }).join('\r\n');
}
function impDownload(name, text) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  a.download = name; document.body.appendChild(a); a.click();
  setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}
function impLoadLib() {
  return new Promise(function (resolve, reject) {
    if (window.readXlsxFile) return resolve();
    const s = document.createElement('script');
    s.src = 'js/vendor/read-excel-file.min.js';
    s.onload = resolve; s.onerror = function () { reject(new Error('The Excel reader could not load. Save the sheet as CSV and upload that instead.')); };
    document.head.appendChild(s);
  });
}
function impCell(v) {
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (v === null || v === undefined) return '';
  return typeof v === 'number' ? v : String(v);
}
async function impReadSheet(file, sheetName) {
  if (/\.csv$|\.txt$|\.tsv$/i.test(file.name) || file.type === 'text/csv') return { rows: impParseCsv(await file.text()) };
  if (/\.xls$/i.test(file.name)) throw new Error('Old .xls files cannot be read. In Excel choose Save As, then "Excel Workbook (.xlsx)" or "CSV", and upload that.');
  if (!/\.xlsx$/i.test(file.name)) throw new Error('Upload a .csv or .xlsx file.');
  await impLoadLib();
  let sheets, name, rows;
  try {
    sheets = await window.readXlsxFile(file, { getSheets: true });
    name = sheetName || (sheets[0] && sheets[0].name);
    rows = await window.readXlsxFile(file, { sheet: name });
  } catch (e) {
    throw new Error('This Excel file could not be read (' + String(e && e.message || e).slice(0, 80) + '). Open it in Excel, choose Save As, then "CSV", and upload the CSV instead.');
  }
  return { rows: rows.map(function (r) { return r.map(impCell); }), sheets: sheets.map(function (s) { return s.name; }), sheetName: name };
}

window.impPick = async function (file) {
  if (!file) return;
  imp.err = null; imp.busy = true; impRender();
  try {
    if (file.size > 8 * 1024 * 1024) throw new Error('That file is too big (over 8 MB). Is it the right file?');
    const r = await impReadSheet(file);
    imp.file = file; imp.sheets = r.sheets || null; imp.sheetName = r.sheetName || null;
    await impUse(r.rows, null);
  } catch (e) { imp.err = e.message || String(e); imp.busy = false; imp.step = 1; impRender(); }
};
window.impSheet = async function (name) {
  imp.busy = true; impRender();
  try { const r = await impReadSheet(imp.file, name); imp.sheetName = r.sheetName; await impUse(r.rows, null); }
  catch (e) { imp.err = e.message; imp.busy = false; impRender(); }
};
async function impUse(rows, headerRow) {
  rows = rows.filter(function (r, i) { return i < 8000; });
  const a = await Api.post(impBase() + '/students/import/analyze', { rows: rows, header_row: headerRow });
  imp.rows = rows; imp.headerRow = a.header_row; imp.headers = a.headers; imp.mapping = a.mapping; imp.how = a.how; imp.sample = a.sample;
  imp.classes = a.classes; imp.year = a.year; imp.check = null; imp.valueMaps = { class: {}, stream: {} };
  if (imp.mode === 'class' && !imp.classId) imp.classId = '';
  imp.step = 2; imp.busy = false; imp.err = null; impRender();
}
window.impHeaderRow = async function (n) {
  imp.busy = true; impRender();
  try { await impUse(imp.rows, Math.max(0, Number(n) - 1)); } catch (e) { imp.err = e.message; imp.busy = false; impRender(); }
};
window.impTemplate = function () {
  impDownload('students-template.csv', impCsvOut([['Adm No', 'Student Name', 'Class', 'Stream', 'Parent Name', 'Parent Phone', 'Balance'], ['1001', 'Amina Wanjiru', 'Grade 12', 'East', 'Mary Wanjiru', '0712345678', '0']]));
};

/* ---------------- the page ---------------- */
views.import = function () {
  Object.assign(imp, { step: 1, file: null, rows: null, check: null, err: null, busy: false, progress: null, result: null, valueMaps: { class: {}, stream: {} }, filter: 'problems', page: 0 });
  return '<div id="impRoot">' + impBody() + '</div>';
};
function impRender() { const r = impEl('impRoot'); if (r) r.innerHTML = impBody(); }
function impHead() {
  const names = ['Choose file', 'Check columns', 'Review', 'Import'];
  return '<div class="topbar"><div><h1>Import students</h1><p class="sub">Upload your own list as it is. No retyping, no rearranging. We match the columns for you.</p></div></div>' +
    '<div class="imp-steps">' + names.map(function (n, i) { return '<span class="imp-st ' + (imp.step === i + 1 ? 'on' : imp.step > i + 1 ? 'done' : '') + '">' + (i + 1) + '. ' + n + '</span>'; }).join('') + '</div>';
}
function impBody() {
  if (live.staff.role !== 'admin') return impHead() + '<div class="imp-card"><p class="imp-help">Only an admin can import students.</p></div>';
  const err = imp.err ? '<div class="imp-msg" role="alert">' + esc(imp.err) + '</div>' : '';
  if (imp.busy && imp.step < 4) return impHead() + '<div class="imp-card"><p class="imp-help">Reading the file&hellip;</p></div>' + err;
  if (imp.step === 1) return impHead() + impStep1() + err;
  if (imp.step === 2) return impHead() + impStep2() + err;
  if (imp.step === 3) return impHead() + impStep3() + err;
  return impHead() + impStep4();
}

function impStep1() {
  return '<div class="imp-card"><h2 class="imp-h">Choose your file</h2>' +
    '<p class="imp-help">Excel (.xlsx) or CSV, exactly as your school keeps it. Title rows above the headings are fine. Extra columns are ignored. Up to 5,000 students at a time.</p>' +
    '<div class="imp-drop" id="impDrop" tabindex="0" role="button" onclick="impEl(\'impFile\').click()" onkeydown="if(event.key===\'Enter\'||event.key===\' \'){event.preventDefault();impEl(\'impFile\').click()}" ' +
    'ondragover="event.preventDefault();this.classList.add(\'over\')" ondragleave="this.classList.remove(\'over\')" ondrop="event.preventDefault();this.classList.remove(\'over\');impPick(event.dataTransfer.files[0])">' +
    '<b>Drop the file here, or click to choose</b><span>.xlsx or .csv</span></div>' +
    '<input type="file" id="impFile" accept=".csv,.xlsx,.txt,.tsv,text/csv" style="display:none" onchange="impPick(this.files[0])">' +
    '<div class="imp-actions"><button type="button" class="imp-btn" onclick="impTemplate()">Download a sample file</button>' +
    '<span class="imp-help" style="margin:0">Not needed. Your own file works. The sample only shows the idea.</span></div></div>' +
    '<div class="imp-card"><h2 class="imp-h">What we check for you</h2><p class="imp-help" style="margin:0">' +
    'Headings in any wording (Adm No, Names of Learner, Parent Contact&hellip;) &middot; phone numbers that lost their leading 0 &middot; ALL CAPS names &middot; ' +
    'classes written as G12, Grade12 or 12 &middot; streams that do not exist &middot; students of another class &middot; repeated or confusable admission numbers &middot; ' +
    'students already in the school (skipped, never duplicated) &middot; balances like 1,500.00 or (500).</p></div>';
}

function impCls() { return imp.classes.find(function (c) { return String(c.id) === String(imp.classId); }) || null; }
function impStep2() {
  const opts = function (sel) {
    return '<option value="">Not in my file</option>' + IMP_FIELDS.map(function (f) { return '<option value="' + f[0] + '"' + (sel === f[0] ? ' selected' : '') + '>' + f[1] + '</option>'; }).join('');
  };
  const fieldOf = function (i) { for (const k in imp.mapping) if (imp.mapping[k] === i) return k; return ''; };
  const rowsHtml = imp.headers.map(function (h, i) {
    const eg = imp.sample.map(function (r) { return r[i]; }).filter(Boolean).slice(0, 3).join('  ·  ');
    const f = fieldOf(i);
    return '<tr><td><b>' + esc(h) + '</b></td><td class="imp-eg" title="' + esc(eg) + '">' + esc(eg) + '</td><td><select class="imp-in" onchange="impMap(' + i + ',this.value)" aria-label="What is ' + esc(h) + '?">' + opts(f) + '</select>' +
      (f && imp.how[f] === 'values' ? '<span class="imp-auto">found by its contents</span>' : f ? '<span class="imp-auto">matched</span>' : '') + '</td></tr>';
  }).join('');
  const cls = impCls();
  const classOpts = '<option value="">Choose the class&hellip;</option>' + imp.classes.map(function (c) { return '<option value="' + c.id + '"' + (String(c.id) === String(imp.classId) ? ' selected' : '') + '>' + esc(c.name) + '</option>'; }).join('');
  const streamBox = imp.mode === 'class' && cls && cls.streams.length
    ? '<div><label for="impStream">Put everyone with no stream into</label><select id="impStream" class="imp-in" onchange="imp.streamId=this.value"><option value="">Nobody: use the stream column</option>' +
      cls.streams.map(function (s) { return '<option value="' + s.id + '"' + (String(s.id) === String(imp.streamId) ? ' selected' : '') + '>' + esc(s.name) + '</option>'; }).join('') + '</select></div>' : '';
  const sheetBox = imp.sheets && imp.sheets.length > 1
    ? '<div><label for="impSheet">Sheet</label><select id="impSheet" class="imp-in" onchange="impSheet(this.value)">' + imp.sheets.map(function (s) { return '<option' + (s === imp.sheetName ? ' selected' : '') + '>' + esc(s) + '</option>'; }).join('') + '</select></div>' : '';
  return '<div class="imp-card"><h2 class="imp-h">What is this file for?</h2><p class="imp-help">' + esc(imp.file ? imp.file.name : '') + ' &middot; ' + imp.rows.length + ' rows &middot; students join the ' + esc(imp.year) + ' year.</p>' +
    '<div class="imp-row"><div class="imp-seg" role="group" aria-label="File type">' +
    '<button type="button" class="' + (imp.mode === 'class' ? 'on' : '') + '" onclick="impMode(\'class\')">One class</button>' +
    '<button type="button" class="' + (imp.mode === 'school' ? 'on' : '') + '" onclick="impMode(\'school\')">Whole school</button></div></div>' +
    '<div class="imp-row">' +
    (imp.mode === 'class' ? '<div><label for="impClass">Class</label><select id="impClass" class="imp-in" onchange="impClassPick(this.value)">' + classOpts + '</select></div>' + streamBox : '') +
    sheetBox + '<div><label for="impHr">Headings are on row</label><input id="impHr" class="imp-in" type="number" min="1" max="30" style="width:80px" value="' + (imp.headerRow + 1) + '" onchange="impHeaderRow(this.value)"></div></div>' +
    '<p class="imp-help" style="margin:0">' + (imp.mode === 'class'
      ? 'Every student goes into the class you chose. If your file has a class column, a student of a different class is rejected. A blank class is trusted to be this class.'
      : 'Your file must have a class on every row. A blank or unknown class is rejected.') + ' Streams are never created for you: they must already exist under Classes &amp; streams.</p></div>' +
    '<div class="imp-card"><h2 class="imp-h">Match your columns</h2><p class="imp-help">We matched these from your headings and what is inside each column. Change anything that is wrong. Columns you do not need can stay as "Not in my file".</p>' +
    '<div class="imp-wrap"><table class="imp-map"><thead><tr><th>Your column</th><th>Examples</th><th>It holds</th></tr></thead><tbody>' + rowsHtml + '</tbody></table></div>' +
    '<label style="display:flex;gap:8px;align-items:center;margin-top:14px;font-size:13px"><input type="checkbox" ' + (imp.stripPrefix ? 'checked' : '') + ' onchange="imp.stripPrefix=this.checked"> Turn numbers like ADM343 into 343 (admission numbers allow digits, / and - only)</label>' +
    '<div class="imp-actions"><button type="button" class="imp-btn go" onclick="impRunCheck()">Check the file</button><button type="button" class="imp-btn" onclick="impReset()">Choose another file</button></div></div>';
}
window.imp = imp; window.impEl = impEl;
window.impMap = function (col, field) {
  for (const k in imp.mapping) if (imp.mapping[k] === col) delete imp.mapping[k];
  if (field) { delete imp.mapping[field]; imp.mapping[field] = col; }
  imp.how = {}; impRender();
};
window.impMode = function (m) { imp.mode = m; imp.streamId = ''; impRender(); };
window.impClassPick = function (v) { imp.classId = v; imp.streamId = ''; impRender(); };
window.impReset = function () { imp.step = 1; imp.rows = null; imp.check = null; imp.err = null; impRender(); };

function impPayload(extra) {
  return Object.assign({
    rows: imp.rows, header_row: imp.headerRow, mapping: imp.mapping, mode: imp.mode,
    class_id: imp.mode === 'class' ? Number(imp.classId) : null, default_stream_id: imp.streamId ? Number(imp.streamId) : null,
    value_maps: imp.valueMaps, strip_prefix: imp.stripPrefix,
  }, extra || {});
}
window.impRunCheck = async function () {
  imp.err = null;
  if (imp.mode === 'class' && !imp.classId) { imp.err = 'Choose the class this file is for.'; impRender(); window.scrollTo(0, 0); return; }
  if (imp.mapping.admission_no == null) { imp.err = 'Say which column holds the admission number.'; impRender(); window.scrollTo(0, 0); return; }
  if (imp.mapping.full_name == null && imp.mapping.first_name == null && imp.mapping.last_name == null) { imp.err = 'Say which column holds the student name.'; impRender(); window.scrollTo(0, 0); return; }
  if (imp.mode === 'school' && imp.mapping.class == null) { imp.err = 'A whole-school file needs a class column. Say which column holds the class, or import one class at a time.'; impRender(); window.scrollTo(0, 0); return; }
  imp.busy = true; impRender();
  try {
    imp.check = await Api.post(impBase() + '/students/import/check', impPayload());
    imp.step = 3; imp.page = 0; imp.filter = imp.check.summary.errors ? 'problems' : 'ready';
  } catch (e) { imp.err = e.message; imp.step = 2; }
  imp.busy = false; impRender(); window.scrollTo(0, 0);
};

/* ---------------- review ---------------- */
function impStep3() {
  const s = imp.check.summary, rows = imp.check.rows;
  const k = function (cls, n, label) { return '<div class="imp-k ' + cls + '"><b>' + n + '</b><span>' + label + '</span></div>'; };
  let fixes = '';
  if (s.unknown_streams.length) {
    fixes += '<div class="imp-fix"><p><b>Streams in your file that do not exist.</b> Match each one to a real stream, or fix it under Classes &amp; streams and check again.</p>' + s.unknown_streams.map(function (u) {
      const cls = imp.classes.find(function (c) { return c.id === u.class_id; });
      const kk = String(u.value).toLowerCase().replace(/[^a-z0-9]/g, '');
      return '<div class="imp-fixrow"><span>&ldquo;' + esc(u.value) + '&rdquo; in ' + esc(u.class_name) + ' (' + u.count + ')</span><select class="imp-in" onchange="impValueMap(\'stream\',\'' + esc(kk) + '\',this.value)"><option value="">Leave rejected</option>' +
        (cls ? cls.streams.map(function (st) { return '<option value="' + st.id + '"' + (String(imp.valueMaps.stream[kk]) === String(st.id) ? ' selected' : '') + '>' + esc(st.name) + '</option>'; }).join('') : '') + '</select></div>';
    }).join('') + '</div>';
  }
  if (s.unknown_classes.length) {
    fixes += '<div class="imp-fix"><p><b>Classes in your file that this school does not have.</b></p>' + s.unknown_classes.map(function (u) {
      const kk = String(u.value).toLowerCase().replace(/[^a-z0-9]/g, '');
      return '<div class="imp-fixrow"><span>&ldquo;' + esc(u.value) + '&rdquo; (' + u.count + ')</span><select class="imp-in" onchange="impValueMap(\'class\',\'' + esc(kk) + '\',this.value)"><option value="">Leave rejected</option>' +
        imp.classes.map(function (c) { return '<option value="' + c.id + '"' + (String(imp.valueMaps.class[kk]) === String(c.id) ? ' selected' : '') + '>' + esc(c.name) + '</option>'; }).join('') + '</select></div>';
    }).join('') + '</div>';
  }
  const by = s.by_class.length ? '<p class="imp-help">Ready to join: ' + s.by_class.map(function (c) { return '<b>' + esc(c.name) + '</b> ' + c.n; }).join(' &middot; ') + '</p>' : '';
  const money = (s.owed || s.credit) ? '<p class="imp-help">Balances brought forward in this file: <b>' + impMoney(s.owed) + '</b> owed' + (s.credit ? ' and <b>' + impMoney(s.credit) + '</b> paid ahead' : '') + '. Check this against your books before importing.</p>' : '';
  const f = imp.filter;
  const shown = rows.filter(function (r) { return f === 'all' ? true : f === 'problems' ? r.status === 'error' : f === 'skip' ? r.status === 'skip' : f === 'warn' ? r.warnings.length : r.status === 'ok'; });
  const pages = Math.max(1, Math.ceil(shown.length / IMP_PAGE)); if (imp.page >= pages) imp.page = pages - 1;
  const slice = shown.slice(imp.page * IMP_PAGE, (imp.page + 1) * IMP_PAGE);
  const tab = function (key, label, n) { return '<button type="button" class="' + (f === key ? 'on' : '') + '" onclick="impFilter(\'' + key + '\')">' + label + ' (' + n + ')</button>'; };
  const table = '<div class="imp-wrap" style="max-height:520px;overflow:auto"><table class="imp-tb"><thead><tr><th>Row</th><th>Adm no</th><th>Name</th><th>Class</th><th>Stream</th><th>Phones</th><th>Balance</th><th>Result</th></tr></thead><tbody>' +
    (slice.length ? slice.map(function (r) {
      return '<tr class="' + r.status + '"><td>' + r.row + '</td><td>' + esc(r.admission_no) + '</td><td>' + esc(r.full_name) + '</td><td>' + esc(r.class_name) + '</td><td>' + esc(r.stream_name) + '</td>' +
        '<td>' + esc(r.contacts.map(function (c) { return c.phone; }).filter(Boolean).join(', ')) + '</td><td>' + (r.starting_balance != null ? impMoney(r.starting_balance) : '') + '</td><td>' +
        (r.errors.map(function (e) { return '<div class="imp-why">' + esc(e) + '</div>'; }).join('')) + (r.note ? '<div class="imp-warn">' + esc(r.note) + '</div>' : '') +
        (r.warnings.map(function (e) { return '<div class="imp-warn">' + esc(e) + '</div>'; }).join('')) + (r.status === 'ok' && !r.warnings.length ? 'Ready' : '') + '</td></tr>';
    }).join('') : '<tr><td colspan="8" style="padding:18px;color:var(--muted)">Nothing here.</td></tr>') + '</tbody></table></div>';
  const pager = pages > 1 ? '<div class="imp-actions"><button type="button" class="imp-btn" ' + (imp.page ? '' : 'disabled') + ' onclick="imp.page--;impRender()">Previous</button><span class="imp-help" style="margin:0">Page ' + (imp.page + 1) + ' of ' + pages + '</span><button type="button" class="imp-btn" ' + (imp.page < pages - 1 ? '' : 'disabled') + ' onclick="imp.page++;impRender()">Next</button></div>' : '';
  return '<div class="imp-card"><h2 class="imp-h">Review</h2><p class="imp-help">Nothing has been saved yet. Rows with a problem are left out, and the rest can still be imported.</p>' +
    '<div class="imp-cards">' + k('good', s.ok, 'ready to import') + k('', s.skipped, 'already in the school (skipped)') + k(s.errors ? 'bad' : '', s.errors, 'need fixing') + k('', s.with_warnings, 'with a warning') + '</div>' + by + money + fixes +
    '<div class="imp-tabs">' + tab('problems', 'Problems', s.errors) + tab('warn', 'Warnings', s.with_warnings) + tab('skip', 'Already in school', s.skipped) + tab('ready', 'Ready', s.ok) + tab('all', 'All', rows.length) + '</div>' + table + pager +
    '<div class="imp-actions"><button type="button" class="imp-btn go" ' + (s.ok ? '' : 'disabled') + ' onclick="impStart()">Import ' + s.ok + ' student' + (s.ok === 1 ? '' : 's') + '</button>' +
    '<button type="button" class="imp-btn" onclick="impBack()">Back to columns</button>' +
    (s.errors ? '<button type="button" class="imp-btn" onclick="impProblemsCsv()">Download the problem rows</button>' : '') + '</div></div>';
}
window.impFilter = function (f) { imp.filter = f; imp.page = 0; impRender(); };
window.impBack = function () { imp.step = 2; impRender(); };
window.impValueMap = async function (kind, kk, v) {
  if (v) imp.valueMaps[kind][kk] = Number(v); else delete imp.valueMaps[kind][kk];
  imp.busy = true; impRender();
  try { imp.check = await Api.post(impBase() + '/students/import/check', impPayload()); } catch (e) { imp.err = e.message; }
  imp.busy = false; impRender();
};
function impProblemsCsv() {
  const head = imp.rows[imp.headerRow].slice();
  const out = [['Row in your file', 'Why it was left out'].concat(head)];
  imp.check.rows.filter(function (r) { return r.status === 'error'; }).forEach(function (r) { out.push([r.row, r.errors.join(' | ')].concat(imp.rows[r.row - 1] || [])); });
  impDownload('students-to-fix.csv', impCsvOut(out));
}
window.impProblemsCsv = impProblemsCsv;

/* ---------------- importing ---------------- */
window.impStart = async function () {
  if (imp.busy) return;
  imp.step = 4; imp.busy = true; imp.err = null;
  imp.result = { added: 0, skipped: 0, failed: 0, failedRows: [] };
  const total = imp.rows.length;
  imp.progress = { done: 0, total: total - imp.headerRow - 1 };
  impRender();
  const header = imp.rows[imp.headerRow];
  try {
    for (let start = imp.headerRow + 1; start < total; start += IMP_BATCH) {
      const chunk = imp.rows.slice(start, start + IMP_BATCH);
      const body = impPayload({ rows: [header].concat(chunk), header_row: 0, from: 1, to: chunk.length + 1 });
      const r = await Api.post(impBase() + '/students/import/commit', body);
      imp.result.added += r.added; imp.result.skipped += r.skipped; imp.result.failed += r.failed;
      r.results.forEach(function (x) {
        if (x.status === 'error') { const orig = start + (x.row - 2); imp.result.failedRows.push({ row: orig + 1, why: (x.errors || []).join(' | '), cells: imp.rows[orig] || [] }); }
      });
      imp.progress.done = Math.min(imp.progress.total, start - imp.headerRow - 1 + chunk.length);
      impRender();
    }
    const cls = impCls();
    try { await Api.post(impBase() + '/students/import/finish', { added: imp.result.added, skipped: imp.result.skipped, failed: imp.result.failed, file_name: imp.file && imp.file.name, class_name: imp.mode === 'class' && cls ? cls.name : null }); } catch (e) { /* the log line is a courtesy */ }
  } catch (e) { imp.err = 'The import stopped part-way: ' + e.message + ' Students already imported are saved. Choose the same file again: those will be skipped and the rest imported.'; }
  imp.busy = false; imp.progress = null; impRender(); window.scrollTo(0, 0);
};
function impStep4() {
  const r = imp.result, err = imp.err ? '<div class="imp-msg" role="alert">' + esc(imp.err) + '</div>' : '';
  if (imp.busy && imp.progress) {
    const pct = imp.progress.total ? Math.round(imp.progress.done / imp.progress.total * 100) : 0;
    return impHead() + '<div class="imp-card"><h2 class="imp-h">Importing&hellip;</h2><p class="imp-help">Please keep this page open. ' + imp.progress.done + ' of ' + imp.progress.total + ' rows done.</p><div class="imp-bar"><i style="width:' + pct + '%"></i></div><p class="imp-help" style="margin:0">' + r.added + ' students added so far.</p></div>';
  }
  return impHead() + err + '<div class="imp-card"><h2 class="imp-h">' + r.added + ' student' + (r.added === 1 ? '' : 's') + ' imported</h2>' +
    '<p class="imp-help">' + (r.skipped ? r.skipped + ' were already in the school and were skipped. ' : '') + (r.failed ? r.failed + ' could not be added. ' : 'Everything that was ready is in. ') + 'Students are billed straight away if their term has begun; otherwise on its first day.</p>' +
    '<div class="imp-actions">' + (r.failed ? '<button type="button" class="imp-btn" onclick="impFailedCsv()">Download the rows that failed</button>' : '') +
    '<button type="button" class="imp-btn go" onclick="showView(\'roster\')">See the students</button><button type="button" class="imp-btn" onclick="showView(\'import\')">Import another file</button></div></div>';
}
window.impFailedCsv = function () {
  const out = [['Row in your file', 'Why it was left out'].concat(imp.rows[imp.headerRow])];
  imp.result.failedRows.forEach(function (f) { out.push([f.row, f.why].concat(f.cells)); });
  impDownload('students-to-fix.csv', impCsvOut(out));
};
