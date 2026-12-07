// Tests the student bulk import (services/studentImport.js) and promotion's "next year + Term 1 are made if missing".
// REAL Postgres, WIPES the database; it must end in _test.
//   Windows CMD:   set TEST_DATABASE_URL=postgres://user:password@localhost:5432/karo_test
//                  node src/scripts/test-student-import.js
const crypto = require('crypto');
const url = process.env.TEST_DATABASE_URL || '';
if (!/\/[^/]*_test(\?.*)?$/.test(url)) { console.error('Set TEST_DATABASE_URL to a database whose name ends with _test (it is WIPED).'); process.exit(1); }
process.env.DATABASE_URL = url;
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';
process.env.ENCRYPTION_KEY = process.env.ENCRYPTION_KEY || crypto.randomBytes(32).toString('hex');
process.env.NODE_ENV = 'test';
const { pool, initSchema } = require('../db/db');
const imp = require('../services/studentImport');
const promo = require('../services/promotion');

let failed = 0;
const ok = (name, c, extra) => { if (!c) failed++; console.log((c ? 'PASS' : 'FAIL') + ' | ' + name + (!c && extra !== undefined ? '  -> ' + JSON.stringify(extra) : '')); };
const q = async (s, p) => (await pool.query(s, p)).rows;

(async () => {
  await initSchema();
  await q('TRUNCATE schools, academic_years, students RESTART IDENTITY CASCADE');
  const C = Object.fromEntries((await q('SELECT id, name FROM classes')).map((r) => [r.name, r.id]));
  await q(`INSERT INTO schools (name) VALUES ('Import High')`);
  for (const n of ['Grade 11', 'Grade 12']) await q('INSERT INTO school_classes (school_id, class_id, enabled) VALUES (1,$1,TRUE)', [C[n]]);
  const yr = (await q(`INSERT INTO academic_years (year, is_current) VALUES (EXTRACT(YEAR FROM CURRENT_DATE), TRUE) RETURNING id, year`))[0];
  await q(`INSERT INTO terms (academic_year_id, term_number) VALUES ($1,1),($1,2),($1,3)`, [yr.id]);
  const T = Object.fromEntries((await q('SELECT id, term_number FROM terms')).map((r) => [r.term_number, r.id]));
  await q(`INSERT INTO school_term_dates (school_id, term_id, start_date, end_date) VALUES (1,$1,CURRENT_DATE-150,CURRENT_DATE-70),(1,$2,CURRENT_DATE-20,CURRENT_DATE+60)`, [T[1], T[2]]);
  const S = {};
  for (const n of ['East', 'West']) S[n] = (await q(`INSERT INTO streams (school_id, class_id, academic_year_id, name) VALUES (1,$1,$2,$3) RETURNING id`, [C['Grade 12'], yr.id, n]))[0].id;

  // ---------- analyze: title rows above the headings, odd heading names ----------
  const sheet = [
    ['ST. IMPORT HIGH SCHOOL'], ['GRADE 12 LIST 2026'], [],
    ['S/NO', 'ADM NO.', 'NAMES OF LEARNER', 'GRADE', 'STREAM', 'PARENT NAME', 'PARENT PHONE NO', 'ALT CONTACT', 'ARREARS', 'GENDER'],
    [1, 101, 'JOHN KAMAU', 'Grade 12', 'East', 'Mary Kamau', 712345678, '0722 111 222 / 0733111222', '1,500.00', 'M'],
    [2, '102', 'Amina Wanjiru', 'G12', 'west', 'Peter', '+254711222333', '', '(500)', 'F'],
    [3, 103, 'Brian Otieno', 'Grade 11', 'East', 'x', '0700000001', '', '', 'M'],
    [4, 104, 'No Stream Kid', 'Grade 12', '', 'x', '0700000002', '', '', 'M'],
    [5, 105, 'Bad Stream Kid', 'Grade 12', 'North', 'x', '0700000003', '', '', 'M'],
    [6, 'ADM106', 'Prefix Kid', '12', 'East', 'x', '0700000004', '', '', 'M'],
    [7, 101, 'Dup Of First', 'Grade 12', 'East', 'x', '0700000005', '', '', 'M'],
    [8, 'ADM101', 'Confusable Kid', 'Grade 12', 'East', 'x', '0700000006', '', '', 'M'],
    [9, 108, 'Letters Phone', 'Grade 12', 'East', 'x', 'call me', '', 'abc', 'M'],
    [],
    [10, 109, 'Blank Class Kid', '', 'East', 'x', '7.00000007E8', '', '', 'M'],
    ['', 'TOTAL', '', '', '', '', '', '', '', ''],
  ];
  const a = await imp.analyze(1, { rows: sheet });
  ok('heading row found under the title rows (row 4 = index 3)', a.header_row === 3, a.header_row);
  const m = a.mapping;
  ok('columns matched by heading', m.admission_no === 1 && m.full_name === 2 && m.class === 3 && m.stream === 4 && m.guardian_name === 5 && m.phone === 6 && m.phone2 === 7 && m.balance === 8, m);
  ok('gender/serial columns are left unmapped', !Object.values(m).includes(9) && !Object.values(m).includes(0), m);
  ok('classes and streams listed', a.classes.find((c) => c.name === 'Grade 12').streams.length === 2);

  // ---------- check: one class ----------
  const base = { rows: sheet, header_row: a.header_row, mapping: m, mode: 'class', class_id: C['Grade 12'] };
  const r = await imp.check(1, base);
  const by = (n) => r.rows.find((x) => x.row === n);
  ok('good row ok, name title-cased', by(5).status === 'ok' && by(5).full_name === 'John Kamau', by(5));
  ok('phone with eaten zero repaired, two alt phones split', JSON.stringify(by(5).contacts.map((c) => c.phone)) === JSON.stringify(['0712345678', '0722111222', '0733111222']), by(5).contacts);
  ok('balance 1,500.00 owed / (500) credit', by(5).starting_balance === 1500 && by(6).starting_balance === -500);
  ok('G12 alias and lowercase stream accepted, +254 phone normalised', by(6).status === 'ok' && by(6).stream_name === 'West' && by(6).contacts[0].phone === '0711222333', by(6));
  ok('student of ANOTHER class rejected', by(7).status === 'error' && /Grade 11/.test(by(7).errors[0]), by(7));
  ok('missing stream rejected, lists the streams', by(8).status === 'error' && /East, West/.test(by(8).errors[0]), by(8));
  ok('unknown stream rejected, reported for mapping', by(9).status === 'error' && r.summary.unknown_streams.some((u) => u.value === 'North'), r.summary.unknown_streams);
  ok('ADM106 -> 106 with a warning', by(10).status === 'ok' && by(10).admission_no === '106' && by(10).warnings.length, by(10));
  ok('repeat of 101 in the file rejected', by(11).status === 'error' && /repeated/.test(by(11).errors.join()), by(11));
  ok('ADM101 confusable with 101 rejected', by(12).status === 'error', by(12));
  ok('bad phone is a warning, bad balance an error', by(13).status === 'error' && by(13).errors.some((e) => /balance/.test(e)), by(13));
  ok('blank class cell trusts the chosen class; sci-notation phone repaired', by(15).status === 'ok' && by(15).class_name === 'Grade 12' && by(15).contacts[0].phone === '0700000007', by(15));
  ok('TOTAL line ignored', !by(16));
  ok('summary counts', r.summary.ok === 4 && r.summary.errors === 6 && r.summary.owed === 1500 && r.summary.credit === 500, r.summary);

  // ---------- bulk-assign a stream; value mapping fixes "North" ----------
  const r2 = await imp.check(1, { ...base, default_stream_id: S.West, value_maps: { stream: { north: S.East } } });
  const by2 = (n) => r2.rows.find((x) => x.row === n);
  ok('default stream fills the empty cell', by2(8).status === 'ok' && by2(8).stream_name === 'West', by2(8));
  ok('value map sends North to East', by2(9).status === 'ok' && by2(9).stream_name === 'East', by2(9));
  ok('default stream never overrides a stream that is written', by2(5).stream_name === 'East');

  // ---------- commit in batches ----------
  const c1 = await imp.commit(1, { ...base, default_stream_id: S.West, value_maps: { stream: { north: S.East } }, from: 4, to: 10 }, { staffId: null });
  const c2 = await imp.commit(1, { ...base, default_stream_id: S.West, value_maps: { stream: { north: S.East } }, from: 10, to: sheet.length }, { staffId: null });
  ok('batches admitted the good rows', c1.added + c2.added === 6 && c1.failed + c2.failed === 4, [c1.added, c2.added, c1.failed, c2.failed]);
  const st = await q(`SELECT s.admission_no, s.full_name, s.stream_id, s.class_id, s.guardian_phone FROM students s ORDER BY id`);
  ok('students saved in the right class and stream', st.length === 6 && st.every((s) => s.class_id === C['Grade 12'] && s.stream_id), st);
  ok('contacts saved (3 for John)', (await q(`SELECT COUNT(*)::int n FROM student_contacts WHERE student_id = (SELECT id FROM students WHERE admission_no='101')`))[0].n === 3);
  const bal = await q(`SELECT s.admission_no, b.amount FROM student_starting_balance b JOIN students s ON s.id=b.student_id ORDER BY 1`);
  ok('starting balances saved', bal.length === 2 && Number(bal.find((x) => x.admission_no === '101').amount) === 1500, bal);
  ok('ledger charged because the term is running', (await q(`SELECT COUNT(*)::int n FROM student_term_ledger`))[0].n >= 2);
  ok('no per-student audit lines, only what finish() writes', (await q(`SELECT COUNT(*)::int n FROM audit_log WHERE action='student_admitted'`))[0].n === 0);
  await imp.finish(1, { added: 6, skipped: 0, failed: 4, file_name: 'g12.xlsx', class_name: 'Grade 12' });
  ok('one summary line in the audit log', (await q(`SELECT COUNT(*)::int n FROM audit_log WHERE action='students_imported'`))[0].n === 1);

  // ---------- upload again: existing students are skipped, not duplicated ----------
  const again = await imp.check(1, { ...base, default_stream_id: S.West, value_maps: { stream: { north: S.East } } });
  ok('second upload skips students already in school', again.rows.find((x) => x.row === 5).status === 'skip' && again.summary.skipped >= 4, again.summary);
  const clash = await imp.check(1, { ...base, header_row: 0, rows: [sheet[3], [1, 101, 'SOMEONE ELSE', 'Grade 12', 'East', '', '', '', '', '']] });
  ok('same number, different name is an error', clash.rows[0].status === 'error' && /already belongs/.test(clash.rows[0].errors[0]), clash.rows);

  // ---------- whole-school mode ----------
  const school = [
    ['Adm', 'Name', 'Class', 'Stream'],
    ['201', 'Whole One', 'Grade 11', ''],
    ['202', 'Whole Two', 'Grade 12', 'West'],
    ['203', 'No Class', '', ''],
    ['204', 'Unknown Class', 'Grade 4', ''],
    ['205', 'Grade 11 With Stream', 'Grade 11', 'East'],
  ];
  const sm = (await imp.analyze(1, { rows: school })).mapping;
  const rs = await imp.check(1, { rows: school, header_row: 0, mapping: sm, mode: 'school' });
  const b3 = (n) => rs.rows.find((x) => x.row === n);
  ok('school mode: each row goes to its own class', b3(2).status === 'ok' && b3(2).class_name === 'Grade 11' && b3(3).class_name === 'Grade 12' && b3(3).stream_name === 'West', rs.rows);
  ok('school mode: blank class rejected', b3(4).status === 'error' && /No class/.test(b3(4).errors[0]));
  ok('school mode: unknown class rejected', b3(5).status === 'error' && rs.summary.unknown_classes.length === 1);
  ok('class without streams rejects a stream value', b3(6).status === 'error' && /no streams/.test(b3(6).errors[0]), b3(6));
  let e = null; try { await imp.check(1, { rows: [['Adm', 'Name'], ['1', 'A']], header_row: 0, mapping: { admission_no: 0, full_name: 1 }, mode: 'school' }); } catch (x) { e = x; }
  ok('school mode without a class column is refused', e && /class column/.test(e.message));

  // ---------- promotion: next year and Term 1 are made when missing ----------
  ok('before: 2027 does not exist', (await q(`SELECT 1 FROM academic_years WHERE year = $1`, [yr.year + 1])).length === 0);
  const nx = await promo.ensureAcademicYear(yr.year + 1);
  const tn = await q(`SELECT term_number FROM terms WHERE academic_year_id = $1 ORDER BY 1`, [nx.id]);
  ok('next year created with Terms 1-3', tn.length === 3 && tn[0].term_number === 1, tn);
  ok('it does not steal "current year"', (await q(`SELECT is_current FROM academic_years WHERE id = $1`, [nx.id]))[0].is_current === false);
  await q('DELETE FROM terms WHERE academic_year_id = $1 AND term_number = 1', [nx.id]);
  await promo.ensureAcademicYear(yr.year + 1);
  ok('a missing Term 1 is put back; running twice makes no duplicates', (await q(`SELECT COUNT(*)::int n FROM terms WHERE academic_year_id = $1`, [nx.id]))[0].n === 3);
  // finish the school year so promotion is allowed, then really promote
  await q(`UPDATE school_term_dates SET end_date = CURRENT_DATE - 1 WHERE school_id = 1 AND term_id = $1`, [T[2]]);
  await q(`INSERT INTO school_term_dates (school_id, term_id, start_date, end_date) VALUES (1,$1,CURRENT_DATE-30,CURRENT_DATE-1)`, [T[3]]);
  await q(`DELETE FROM terms WHERE academic_year_id = $1`, [nx.id]);
  await q(`DELETE FROM academic_years WHERE year = $1`, [yr.year + 1]);               // the year is missing again
  const ay = await promo.getSchoolActiveYear(1);
  const next = await promo.ensureAcademicYear(ay.year + 1);
  const run = await promo.promoteSchool({ outgoingAcademicYearId: ay.id, incomingAcademicYearId: next.id, schoolId: 1 });
  ok('promotion runs into the auto-created year', run.promoted.length + run.graduated.length + run.repeating.length > 0, run);
  const moved = await q(`SELECT admission_no, status FROM students WHERE admission_no = '101'`);
  ok('Grade 12 student (last class) graduated', moved[0].status !== 'active', moved);

  console.log(failed ? `\n${failed} FAILED` : '\nALL PASSED');
  await pool.end();
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
