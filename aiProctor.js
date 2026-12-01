/**
 * aiProctor.js
 * In EduTimeLab, camera & room verification is disabled.
 * Provides instant approval stubs for seamless exam & lab startup.
 */

async function analyzeProctoringFrames(payload = {}) {
  return {
    approved: true,
    mode: 'disabled',
    confidence: 1.0,
    checks: {
      roomScanned: true,
      noSecondPerson: true,
      noPhoneOrNotes: true,
      lightingOk: true
    },
    reason: 'Kamera yoxlanışı tələb olunmur (Birbaşa laboratoriya və sınaq imtahanı).'
  };
}

async function monitorContinuousFrame(payload = {}) {
  return {
    ok: true,
    status: 'ok',
    violationType: null,
    reason: 'Kamera nəzarəti deaktivdir'
  };
}

module.exports = {
  analyzeProctoringFrames,
  monitorContinuousFrame
};
