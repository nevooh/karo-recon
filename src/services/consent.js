/**
 * Proof of what someone accepted: who (a phone number, or the school applying), which text (kind + version), when, and from where.
 * Bump TERMS_VERSION whenever frontend/terms or frontend/privacy change in a way people should accept again.
 */
const { pool } = require('../db/db');

const TERMS_VERSION = '2026-12-06';

// One row per person and version: signing in again does not add rows. Never throws: a failed log must not stop a parent signing in.
async function recordConsent({ kind, subject, version = TERMS_VERSION, ip, userAgent }, db = pool) {
  try {
    await db.query(
      `INSERT INTO consents (kind, subject, version, ip, user_agent)
       SELECT $1, $2, $3, $4, $5
       WHERE NOT EXISTS (SELECT 1 FROM consents WHERE kind = $1 AND subject = $2 AND version = $3)`,
      [kind, String(subject), version, ip ? String(ip).slice(0, 64) : null, userAgent ? String(userAgent).slice(0, 200) : null]);
  } catch (e) { console.error('could not save the acceptance record:', e.message); }
}

module.exports = { TERMS_VERSION, recordConsent };