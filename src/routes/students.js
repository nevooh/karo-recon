// src/routes/students.js - admitting a student.
//
// Mounted in src/app.js with:   app.use('/api', studentRoutes);
// Both routes need a login for the SAME school. Admitting is admin-only because it can create money owed
// (fees and a starting balance).
//
//   GET  /api/schools/:schoolId/admission-options?class_id=7
//        -> does this class need a stream (and which), and which optional fees does it offer
//   POST /api/schools/:schoolId/students
//        body: { admission_no, full_name, class_id, stream_id?, contacts?: [{name, phone, relationship}],
//                optional_fees?: ["Lunch","Bus"], starting_balance?, dry? }
//        dry: true checks everything and saves nothing.
const express = require('express');
const { requireAuth, requireSameSchool, requireAdmin } = require('../middleware/auth');
const { admitStudent, getAdmissionOptions } = require('../services/studentAdmission');
const importer = require('../services/studentImport');

const router = express.Router();
router.use('/schools/:schoolId', requireAuth, requireSameSchool);

router.get('/schools/:schoolId/admission-options', async (req, res) => {
  const classId = Number(req.query.class_id);
  const options = await getAdmissionOptions(Number(req.params.schoolId), Number.isInteger(classId) ? classId : NaN);
  res.json(options);
});

router.post('/schools/:schoolId/students', requireAdmin, async (req, res) => {
  const b = req.body || {};
  const result = await admitStudent(Number(req.params.schoolId), {
    admissionNo: b.admission_no,
    fullName: b.full_name,
    classId: b.class_id,
    streamId: b.stream_id,
    contacts: b.contacts,
    optionalFees: b.optional_fees,
    startingBalance: b.starting_balance,
  }, { dry: b.dry === true, staffId: req.staff.staffId });
  res.json(result);
});

// Bulk import (admin only). The browser reads the file and sends its rows; see services/studentImport.js.
//   POST .../students/import/analyze  {rows}                 -> heading row, column mapping, classes and streams
//   POST .../students/import/check    {rows, mapping, ...}   -> what would happen to every row (saves nothing)
//   POST .../students/import/commit   {rows, mapping, from, to, ...} -> admits the good rows of one batch
//   POST .../students/import/finish   {added, skipped, failed}  -> one line in the activity log
router.post('/schools/:schoolId/students/import/analyze', requireAdmin, async (req, res) => res.json(await importer.analyze(Number(req.params.schoolId), req.body || {})));
router.post('/schools/:schoolId/students/import/check', requireAdmin, async (req, res) => res.json(await importer.check(Number(req.params.schoolId), req.body || {})));
router.post('/schools/:schoolId/students/import/commit', requireAdmin, async (req, res) => res.json(await importer.commit(Number(req.params.schoolId), req.body || {}, { staffId: req.staff.staffId })));
router.post('/schools/:schoolId/students/import/finish', requireAdmin, async (req, res) => res.json(await importer.finish(Number(req.params.schoolId), req.body || {}, { staffId: req.staff.staffId })));

module.exports = router;