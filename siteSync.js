const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');
const { URL } = require('url');
const offlineStore = require('./offlineStore');

let CLIENT_VERSION = '3.3.2';
try {
  CLIENT_VERSION = require('./package.json').version || CLIENT_VERSION;
} catch (_) {}

let DEFAULT_SITE_BASE = 'https://edutime.az';
try {
  const cfgPath = path.join(__dirname, 'desktop-config.json');
  if (fs.existsSync(cfgPath)) {
    const parsedCfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    if (parsedCfg && parsedCfg.defaultSiteUrl) {
      DEFAULT_SITE_BASE = String(parsedCfg.defaultSiteUrl).replace(/\/+$/, '');
    }
  }
} catch (_) {}

const ALLOWED_PORTAL_HOSTS = [
  'edutime.az',
  'www.edutime.az',
  'demo.edutime.az',
  'tehsil.az',
  'www.tehsil.az',
  'edutime.edu.az',
  'www.edutime.edu.az',
  'tehsil.edu.az',
  'www.tehsil.edu.az',
  '92.5.43.76'
];

const LOCAL_DEV_ORIGINS = [
  'http://127.0.0.1:3000',
  'http://localhost:3000',
  'http://127.0.0.1:5000',
  'http://localhost:5000'
];

const ALLOWED_SITE_BASES = [
  'https://edutime.az',
  'https://www.edutime.az',
  'https://demo.edutime.az',
  'http://demo.edutime.az',
  'https://tehsil.az',
  'https://www.tehsil.az',
  'https://edutime.edu.az',
  'https://www.edutime.edu.az',
  'https://tehsil.edu.az',
  'https://www.tehsil.edu.az',
  'http://92.5.43.76',
  'https://92.5.43.76',
  ...LOCAL_DEV_ORIGINS
];

function isAllowedPortalHost(host, includeLocal = false) {
  const h = String(host || '').toLowerCase();
  if (includeLocal && (h === '127.0.0.1' || h === 'localhost')) return true;
  return ALLOWED_PORTAL_HOSTS.includes(h);
}

function sanitizeSiteBase(raw) {
  try {
    if (!raw) return DEFAULT_SITE_BASE;
    const u = new URL(String(raw).trim());
    const origin = `${u.protocol}//${u.host}`.toLowerCase();
    if (ALLOWED_SITE_BASES.includes(origin)) return origin;
    if (isAllowedPortalHost(u.hostname, false) && (u.protocol === 'https:' || u.protocol === 'http:')) {
      return origin;
    }
  } catch (_) {}
  return DEFAULT_SITE_BASE;
}

function requestJson(targetUrl, method = 'GET', bodyObj = null, headersExtra = {}, timeoutMs = 10000) {
  return new Promise((resolve, reject) => {
    let parsed;
    try {
      parsed = new URL(targetUrl);
    } catch (err) {
      return reject(err);
    }
    const client = parsed.protocol === 'https:' ? https : http;
    const rawBody = bodyObj !== null ? (typeof bodyObj === 'string' ? bodyObj : JSON.stringify(bodyObj)) : '';
    const headers = {
      'User-Agent': `EduTimeDesktop/${CLIENT_VERSION}`,
      ...headersExtra
    };
    if (bodyObj !== null && !headers['Content-Type']) {
      headers['Content-Type'] = 'application/json';
    }
    if (bodyObj !== null) {
      headers['Content-Length'] = Buffer.byteLength(rawBody);
    }

    const req = client.request(parsed, { method, headers, timeout: timeoutMs }, (res) => {
      let data = '';
      res.on('data', (c) => { data += c.toString('utf8'); });
      res.on('end', () => {
        try {
          resolve({ status: res.statusCode, data: JSON.parse(data), raw: data });
        } catch (_) {
          resolve({ status: res.statusCode, data: { raw: data }, raw: data });
        }
      });
    });
    req.on('timeout', () => req.destroy(new Error('HTTP timeout')));
    req.on('error', reject);
    if (bodyObj !== null) req.write(rawBody);
    req.end();
  });
}

function getSessionFile(userDataDir) {
  return userDataDir ? path.join(userDataDir, 'edutime_session.json') : '';
}

function loadSavedSession(userDataDir) {
  try {
    const p = getSessionFile(userDataDir);
    if (p && fs.existsSync(p)) {
      return JSON.parse(fs.readFileSync(p, 'utf8'));
    }
  } catch (_) {}
  return null;
}

function saveSession(userDataDir, sessionObj) {
  try {
    const p = getSessionFile(userDataDir);
    if (p) {
      fs.mkdirSync(path.dirname(p), { recursive: true });
      fs.writeFileSync(p, JSON.stringify(sessionObj, null, 2), 'utf8');
    }
  } catch (_) {}
}

function clearSession(userDataDir) {
  try {
    const p = getSessionFile(userDataDir);
    if (p && fs.existsSync(p)) {
      fs.unlinkSync(p);
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err?.message || 'clear failed' };
  }
}

function saveSessionFromClient({ userDataDir, token, user, siteBase, userId, userEmail, userName, userRole }) {
  const cleanToken = String(token || '').trim();
  if (!cleanToken) {
    return clearSession(userDataDir);
  }
  const prev = loadSavedSession(userDataDir) || {};
  const u = (user && typeof user === 'object') ? user : {};
  const next = {
    ...prev,
    token: cleanToken,
    userId: String(userId || u._id || u.id || prev.userId || ''),
    userEmail: String(userEmail || u.email || prev.userEmail || ''),
    userName: String(userName || u.name || u.username || prev.userName || ''),
    userRole: String(userRole || u.role || prev.userRole || ''),
    siteBase: sanitizeSiteBase(siteBase || prev.siteBase || DEFAULT_SITE_BASE),
    savedAt: Date.now()
  };
  saveSession(userDataDir, next);
  return { ok: true, session: next };
}

async function loginToSite({ email, password, siteBase = DEFAULT_SITE_BASE, userDataDir = '' }) {
  const base = sanitizeSiteBase(siteBase || loadSavedSession(userDataDir)?.siteBase);
  const res = await requestJson(`${base}/api/users/login`, 'POST', { email, password }, {}, 15000);
  const d = res.data || {};
  const token = d.token || d.accessToken || '';
  if (res.status >= 200 && res.status < 300 && token) {
    const user = d.user || {};
    const sess = {
      token,
      siteBase: base,
      userName: user.name || user.username || email,
      userEmail: user.email || email,
      userRole: user.role || 'student',
      savedAt: Date.now()
    };
    saveSession(userDataDir, sess);
    return { ok: true, ...sess };
  }
  return { ok: false, error: d.error || d.message || `Giriş uğursuz oldu (HTTP ${res.status})` };
}

async function checkOfflineAccess({ token = '', siteBase = '', userDataDir = '' } = {}) {
  const saved = loadSavedSession(userDataDir);
  const tok = token || (saved && saved.token) || '';
  const base = sanitizeSiteBase(siteBase || (saved && saved.siteBase));
  if (!tok) {
    return {
      ok: true,
      allowed: false,
      isAuthenticated: false,
      isAdmin: false,
      allowedMocks: [],
      assignedMock: null,
      userEmail: saved?.userEmail || ''
    };
  }
  const tryBases = base === DEFAULT_SITE_BASE ? [base] : [base, DEFAULT_SITE_BASE];
  let lastErr = '';
  let offlineReason = '';
  for (const b of tryBases) {
    try {
      const res = await requestJson(
        `${b}/api/simulators/offline-access/check`,
        'GET',
        null,
        { Authorization: `Bearer ${tok}` },
        8000
      );
      if (res.status === 404 && b !== DEFAULT_SITE_BASE) continue;
      if (res.status >= 500) throw new Error(`HTTP ${res.status}`);
      const d = res.data || {};
      const access = {
        ok: Boolean(d.ok),
        allowed: Boolean(d.allowed),
        isAuthenticated: Boolean(d.isAuthenticated),
        isAdmin: Boolean(d.isAdmin),
        canPresent: Boolean(d.canPresent || d.isAdmin),
        restrictedToWhitelist: d.restrictedToWhitelist !== false,
        allowedMocks: Array.isArray(d.allowedMocks) ? d.allowedMocks : [],
        assignedMock: d.assignedMock || null,
        userEmail: d.userEmail || saved?.userEmail || ''
      };
      // Öz saytı cavab vermədi, ehtiyat ünvan isə bu hesabı tanımır: bu, "icazə yoxdur" demək deyil
      if (b !== base && lastErr && !access.isAuthenticated) break;
      if (access.ok && b === base) offlineStore.rememberAccess(userDataDir, { base, token: tok, access });
      return access;
    } catch (err) {
      lastErr = err.message;
      if (b === base) {
        const kept = offlineStore.offlineAccess(userDataDir, { base, token: tok });
        if (kept.allowed) return { ok: true, offline: true, isAuthenticated: true, assignedMock: null, ...kept };
        offlineReason = kept.reason;
      }
    }
  }
  return {
    ok: false,
    offline: true,
    reason: offlineReason,
    allowed: false,
    isAuthenticated: Boolean(tok),
    allowedMocks: [],
    assignedMock: null,
    error: lastErr || 'Server əlaqə xətası',
    userEmail: saved?.userEmail || ''
  };
}

async function triggerMockExamGradeAndWait(examNum, maxWaitMs = 220000) {
  try {
    const existing = await requestJson(`http://127.0.0.1:9095/api/results?exam=${examNum}`, 'GET', null, {}, 3000);
    if (existing.data && existing.data.vm1_done && existing.data.vm2_done) {
      return { graded: true, sid: existing.data.sid || '' };
    }

    // Engine.IO v4 polling handshake to emit run_all_checks on 127.0.0.1:9095
    const hs = await requestJson('http://127.0.0.1:9095/socket.io/?EIO=4&transport=polling', 'GET', null, {}, 5000);
    const match = String(hs.raw || '').match(/"sid":"([^"]+)"/);
    if (!match || !match[1]) {
      return { graded: false, reason: 'No Engine.IO sid' };
    }
    const sid = match[1];
    const pollUrl = `http://127.0.0.1:9095/socket.io/?EIO=4&transport=polling&sid=${encodeURIComponent(sid)}`;
    await requestJson(pollUrl, 'POST', '40', { 'Content-Type': 'text/plain;charset=UTF-8' }, 5000);
    await requestJson(
      pollUrl,
      'POST',
      '42["run_all_checks",{"backendUrl":"http://127.0.0.1:9095","vmIds":["vm1","vm2"]}]',
      { 'Content-Type': 'text/plain;charset=UTF-8' },
      5000
    );

    const deadline = Date.now() + maxWaitMs;
    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 2000));
      try {
        const res = await requestJson(
          `http://127.0.0.1:9095/api/results?exam=${examNum}&sid=${encodeURIComponent(sid)}`,
          'GET',
          null,
          {},
          3000
        );
        if (res.data && res.data.vm1_done && res.data.vm2_done) {
          return { graded: true, sid };
        }
        const globalRes = await requestJson(
          `http://127.0.0.1:9095/api/results?exam=${examNum}`,
          'GET',
          null,
          {},
          3000
        ).catch(() => null);
        if (globalRes && globalRes.data && globalRes.data.vm1_done && globalRes.data.vm2_done) {
          return { graded: true, sid: globalRes.data.sid || sid };
        }
      } catch (_) {}
    }
    return { graded: false, sid, reason: 'Grading timeout' };
  } catch (err) {
    return { graded: false, reason: err.message };
  }
}

async function fetchMockExamResults(labId, examNum, opts = {}) {
  const { sid = '', requireBothDone = true } = opts || {};
  try {
    const primaryUrl = sid
      ? `http://127.0.0.1:9095/api/results?exam=${examNum}&sid=${encodeURIComponent(sid)}`
      : `http://127.0.0.1:9095/api/results?exam=${examNum}`;
    let res = await requestJson(primaryUrl, 'GET', null, {}, 4000);
    let d = res.data || {};
    if (sid && !d.vm1?.length && !d.vm2?.length) {
      const fallbackRes = await requestJson(`http://127.0.0.1:9095/api/results?exam=${examNum}`, 'GET', null, {}, 4000).catch(() => null);
      if (fallbackRes && fallbackRes.data) d = fallbackRes.data;
    }
    const vm1Done = Boolean(d.vm1_done);
    const vm2Done = Boolean(d.vm2_done);
    const vm1Arr = Array.isArray(d.vm1) ? d.vm1 : [];
    const vm2Arr = Array.isArray(d.vm2) ? d.vm2 : [];
    if (requireBothDone && !(vm1Done && vm2Done)) {
      return {
        hasResults: false,
        partial: Boolean(vm1Arr.length || vm2Arr.length),
        vm1Done,
        vm2Done
      };
    }
    if (!vm1Arr.length && !vm2Arr.length) {
      return { hasResults: false, vm1Done, vm2Done };
    }

    let taskDefs = {};
    for (const vmKey of ['vm1', 'vm2']) {
      try {
        const tRes = await requestJson(`http://127.0.0.1:9095/api/tasks/${vmKey}?exam=${examNum}`, 'GET', null, {}, 3000);
        if (Array.isArray(tRes.data)) {
          tRes.data.forEach((t, idx) => {
            const padIdx = String(idx + 1).padStart(2, '0');
            const keys = [
              t.file,
              t.file ? `${vmKey}_${t.file}` : '',
              t.id,
              t.taskId,
              `task${idx + 1}`,
              `task${padIdx}.py`,
              `${vmKey}_task${padIdx}.py`
            ].filter(Boolean);
            for (const k of keys) {
              taskDefs[`${vmKey}:${k}`] = t;
            }
          });
        }
      } catch (_) {}
    }

    const tasks = [];
    let passedCount = 0;
    let earnedPoints = 0;
    let maxPoints = 0;

    const collect = (vmId, arr) => {
      arr.forEach((item, idx) => {
        const tid = item.taskId || item.id || `task${idx + 1}`;
        const def = taskDefs[`${vmId}:${tid}`] || {};
        const passed = String(item.result || '').toUpperCase() === 'PASS' || item.passed === true;
        const pts = Number(def.points) || 15;
        const ptsEarned = passed ? pts : 0;
        if (passed) passedCount++;
        earnedPoints += ptsEarned;
        maxPoints += pts;
        tasks.push({
          vmId,
          taskId: tid,
          title: item.title || def.title || tid,
          result: passed ? 'PASS' : 'FAIL',
          passed,
          points: pts,
          pointsEarned: ptsEarned,
          output: String(item.output || '').slice(0, 300)
        });
      });
    };
    collect('vm1', vm1Arr);
    collect('vm2', vm2Arr);

    const total = tasks.length;
    const effectiveMax = maxPoints > 0 ? maxPoints : 300;
    const score = effectiveMax > 0 ? Math.round((earnedPoints / effectiveMax) * 100) : 0;
    return {
      hasResults: true,
      score,
      earnedPoints,
      maxPoints: effectiveMax,
      correctAnswers: passedCount,
      totalQuestions: total,
      passed: score >= 70,
      vm1Done: Boolean(d.vm1_done),
      vm2Done: Boolean(d.vm2_done),
      tasks
    };
  } catch (err) {
    return { hasResults: false, error: err.message };
  }
}

async function fetchLocalTasksResults() {
  try {
    const res = await requestJson('http://127.0.0.1:5055/api/results', 'GET', null, {}, 4000);
    const d = res.data || {};
    if (!d.ok || !d.totalQuestions) {
      return { hasResults: false };
    }
    return {
      hasResults: true,
      score: Number(d.score || 0),
      correctAnswers: Number(d.correctAnswers || 0),
      totalQuestions: Number(d.totalQuestions || 0),
      passed: Boolean(d.passed),
      lessons: d.lessons || {}
    };
  } catch (err) {
    return { hasResults: false, error: err.message };
  }
}

async function fetchCksExamResults() {
  try {
    const res = await requestJson('http://127.0.0.1:8088/api/results', 'GET', null, {}, 5000);
    const d = res.data || {};
    if (res.status !== 200 || typeof d !== 'object') {
      return { hasResults: false, status: res.status };
    }
    const verdicts = Array.isArray(d.questions)
      ? d.questions
      : Array.isArray(d.verdicts)
        ? d.verdicts
        : Array.isArray(d.results)
          ? d.results
          : Array.isArray(d.tasks)
            ? d.tasks
            : [];
    const hasResults = d.total !== undefined || d.earned !== undefined;
    if (!hasResults) {
      return { hasResults: false, status: res.status };
    }
    const earnedPoints = Number(d.earned ?? d.earnedPoints ?? 0);
    const maxPoints = Number(d.total ?? d.maxPoints ?? 100);
    const score = maxPoints > 0 ? Math.round((earnedPoints / maxPoints) * 100) : 0;
    const totalQuestions = Number(d.totalQuestions ?? verdicts.length ?? 0);
    const correctAnswers = Number(
      d.correctAnswers ??
      verdicts.filter((v) => v && (
        v.passed === true ||
        String(v.verdict || '').toLowerCase() === 'correct' ||
        String(v.result || v.status || '').toUpperCase() === 'PASS'
      )).length
    );
    const passed = d.passed !== undefined ? Boolean(d.passed) : score >= 67;
    return {
      hasResults: true,
      score,
      earnedPoints,
      maxPoints,
      correctAnswers,
      totalQuestions,
      passed,
      verdicts
    };
  } catch (err) {
    return { hasResults: false, error: err.message };
  }
}

async function syncLabResultToSite(options = {}) {
  const {
    labId = 'rhcsa-1',
    sessionKey = '',
    authToken = '',
    userDataDir = '',
    startedAt = Date.now(),
    proctoring = null,
    terminatedByProctor = false,
    autoGradeIfMissing = false,
    allowPartial = false,
    maxGradeWaitMs = 220000,
    siteBase = ''
  } = options;

  const lowerLabId = String(labId || '').toLowerCase();
  const isCksExam = lowerLabId === 'cks' || lowerLabId === 'cks-exam' || lowerLabId === 'cks-mock-01';
  const isCkaExam = lowerLabId === 'cka' || lowerLabId === 'cka-exam' || lowerLabId === 'cka-mock-01';
  const isCkadExam = lowerLabId === 'ckad' || lowerLabId === 'ckad-exam' || lowerLabId === 'ckad-mock-01';
  const isK8sMock = isCksExam || isCkaExam || isCkadExam;
  const isTasks = !isK8sMock && (lowerLabId.startsWith('exam-tasks') || lowerLabId.startsWith('docker') || lowerLabId.startsWith('cka'));
  const saved = loadSavedSession(userDataDir);
  const token = authToken || (saved && saved.token) || '';
  const base = sanitizeSiteBase(siteBase || (saved && saved.siteBase));

  let payload = null;
  if (isK8sMock) {
    let cRes = { hasResults: false };
    if (autoGradeIfMissing) {
      await requestJson('http://127.0.0.1:5055/stop', 'POST', {}, {}, 8000).catch(() => {});
      const deadline = Date.now() + 60000;
      while (Date.now() < deadline) {
        cRes = await fetchCksExamResults();
        if (cRes.hasResults) break;
        await new Promise((r) => setTimeout(r, 1500));
      }
    } else {
      cRes = await fetchCksExamResults();
    }
    if (!cRes.hasResults && !terminatedByProctor) {
      return { ok: false, skipped: true, reason: 'Exam not graded yet' };
    }
    const score = cRes.hasResults ? cRes.score : 0;
    const earnedPoints = cRes.hasResults ? cRes.earnedPoints : 0;
    const maxPoints = cRes.hasResults ? cRes.maxPoints : 100;
    const passed = !terminatedByProctor && Boolean(cRes.passed);
    const canonicalExamId = isCkaExam ? 'cka-exam' : isCkadExam ? 'ckad-exam' : 'cks-exam';
    const canonicalTitle = isCkaExam
      ? 'CKA (Certified Kubernetes Administrator) - Sınaq İmtahanı'
      : isCkadExam
      ? 'CKAD (Certified Kubernetes Application Developer) - Sınaq İmtahanı'
      : 'CKS (Certified Kubernetes Security Specialist) - Sınaq İmtahanı';
    payload = {
      examId: canonicalExamId,
      examTitle: canonicalTitle,
      provider: isCkaExam ? 'Kubernetes CKA' : isCkadExam ? 'Kubernetes CKAD' : 'Kubernetes CKS',
      action: passed ? 'passed' : 'failed',
      score,
      totalQuestions: cRes.totalQuestions || 0,
      correctAnswers: cRes.correctAnswers || 0,
      passed,
      durationMinutes: Math.max(1, Math.round((Date.now() - startedAt) / 60000)),
      details: {
        mode: 'mock_exam',
        source: 'edutimelab_desktop',
        sessionKey,
        earnedPoints,
        maxPoints,
        earned: earnedPoints,
        total: maxPoints,
        verdicts: cRes.verdicts || [],
        proctoring: proctoring || { violationsCount: 0, terminatedByProctor: Boolean(terminatedByProctor), evidenceUrls: [] }
      }
    };
  } else if (isTasks) {
    const tRes = await fetchLocalTasksResults();
    if (!tRes.hasResults) {
      return { ok: false, skipped: true, reason: 'No completed tasks yet' };
    }
    const isDocker = lowerLabId.startsWith('docker');
    const isK8s = lowerLabId.includes('k8s') || lowerLabId.startsWith('cka');
    payload = {
      examId: labId,
      examTitle: isDocker ? 'Docker Exam Tasks (Lokal VM)' : isK8s ? 'Kubernetes Exam Tasks (Lokal VM)' : 'RHCSA Exam Tasks 1–17 (Lokal VM)',
      provider: isDocker ? 'Docker-Tasks' : isK8s ? 'Kubernetes-Tasks' : 'RHCSA-Tasks',
      action: tRes.passed ? 'passed' : 'completed',
      score: tRes.score,
      totalQuestions: tRes.totalQuestions,
      correctAnswers: tRes.correctAnswers,
      passed: tRes.passed,
      durationMinutes: Math.max(1, Math.round((Date.now() - startedAt) / 60000)),
      details: {
        mode: 'exam_tasks',
        source: 'edutimelab_desktop',
        sessionKey,
        lessons: tRes.lessons
      }
    };
  } else {
    const examNum = labId.includes('2') ? 2 : (labId.includes('3') ? 3 : 1);
    let gradeSid = '';
    if (autoGradeIfMissing) {
      const gRes = await triggerMockExamGradeAndWait(examNum, maxGradeWaitMs);
      gradeSid = (gRes && gRes.sid) ? gRes.sid : '';
    }
    const mRes = await fetchMockExamResults(labId, examNum, {
      sid: gradeSid,
      requireBothDone: !(allowPartial || terminatedByProctor)
    });
    if (!mRes.hasResults && !terminatedByProctor) {
      return { ok: false, skipped: true, reason: 'Exam not graded yet' };
    }
    const score = mRes.hasResults ? mRes.score : 0;
    const earnedPoints = mRes.hasResults ? mRes.earnedPoints : 0;
    const maxPoints = mRes.hasResults ? mRes.maxPoints : 300;
    const passed = !terminatedByProctor && Boolean(mRes.passed);
    payload = {
      examId: `rhcsa-${examNum}`,
      examTitle: `RHCSA (EX200) - Sınaq İmtahanı ${examNum}`,
      provider: 'Red Hat Linux',
      action: passed ? 'passed' : 'failed',
      score,
      totalQuestions: mRes.totalQuestions || 0,
      correctAnswers: mRes.correctAnswers || 0,
      passed,
      durationMinutes: Math.max(1, Math.round((Date.now() - startedAt) / 60000)),
      details: {
        mode: 'mock_exam',
        source: 'edutimelab_desktop',
        sessionKey,
        earnedPoints,
        maxPoints,
        tasks: mRes.tasks || [],
        proctoring: proctoring || { violationsCount: 0, terminatedByProctor: Boolean(terminatedByProctor), evidenceUrls: [] }
      }
    };
  }

  if (saved && saved.userName && !token) {
    payload.userName = saved.userName;
    payload.userEmail = saved.userEmail || '';
  }

  // Eyni imtahan təkrar göndəriləndə saytda ikinci sətir yaranmasın
  payload.details.sessionKey = sessionKey || `desk_${startedAt}`;
  const result = {
    score: payload.score,
    earnedPoints: payload.details.earnedPoints,
    maxPoints: payload.details.maxPoints,
    correctAnswers: payload.correctAnswers,
    totalQuestions: payload.totalQuestions,
    passed: payload.passed
  };
  const id = `${base}|${offlineStore.userIdOf(token)}|${payload.examId}|${payload.details.sessionKey}`;
  if (flushing) await flushing;
  try {
    const postRes = await postResult(base, token, payload);
    if (postRes.status >= 500) throw new Error(`HTTP ${postRes.status}`);
    const ok = isStored(postRes);
    if (ok) offlineStore.dropResult(userDataDir, id);
    return { ok, status: postRes.status, ...result, response: postRes.data };
  } catch (err) {
    // İnternet yoxdur və ya sayt cavab vermir: nəticə kompüterdə qalır, sonra göndərilir
    offlineStore.queueResult(userDataDir, {
      id,
      base,
      token,
      userEmail: (saved && saved.userEmail) || '',
      payload: { ...payload, details: { ...payload.details, offline: true, finishedAt: new Date().toISOString() } }
    });
    return { ok: false, queued: true, error: err.message, ...result };
  }
}

function postResult(base, token, payload) {
  const headers = token ? { Authorization: `Bearer ${token}` } : {};
  return requestJson(`${base}/api/simulators/log-activity`, 'POST', payload, headers, 12000);
}
function isStored(res) {
  return res.status >= 200 && res.status < 300 && Boolean(res.data?.ok);
}

// Kompüterdə qalan nəticələri göndərir. Vaxtı keçmiş girişlə göndərilmir, yoxsa sayt onu adsız yazar.
let flushing = null;
function flushPendingResults(userDataDir) {
  if (flushing) return flushing;
  flushing = (async () => {
    let sent = 0;
    for (const item of offlineStore.pendingResults(userDataDir)) {
      try {
        let token = item.token;
        if (token && !(await isLoggedIn(item.base, token))) {
          const saved = loadSavedSession(userDataDir);
          const sameUser = saved && offlineStore.userIdOf(saved.token) === offlineStore.userIdOf(token) && sanitizeSiteBase(saved.siteBase) === item.base;
          if (!sameUser || !(await isLoggedIn(item.base, saved.token))) continue;
          token = saved.token;
        }
        if (isStored(await postResult(item.base, token, item.payload))) {
          offlineStore.dropResult(userDataDir, item.id);
          sent++;
        }
      } catch (_) {
        break;
      }
    }
    return sent;
  })().finally(() => { flushing = null; });
  return flushing;
}
async function isLoggedIn(base, token) {
  const res = await requestJson(`${base}/api/simulators/offline-access/check`, 'GET', null, { Authorization: `Bearer ${token}` }, 8000);
  if (res.status !== 200) throw new Error(`HTTP ${res.status}`);
  return Boolean(res.data?.isAuthenticated);
}

// Səhifə üçün: bu hesabın hələ göndərilməmiş nəticələri (giriş açarı verilmir)
function listPendingResults(userDataDir) {
  const uid = offlineStore.userIdOf(loadSavedSession(userDataDir)?.token);
  return offlineStore.pendingResults(userDataDir)
    .filter((q) => offlineStore.userIdOf(q.token) === uid)
    .map((q) => ({ ...q.payload, _id: q.id, pending: true, createdAt: q.payload.details.finishedAt }));
}

module.exports = {
  DEFAULT_SITE_BASE,
  ALLOWED_PORTAL_HOSTS,
  ALLOWED_SITE_BASES,
  isAllowedPortalHost,
  sanitizeSiteBase,
  loadSavedSession,
  saveSession,
  clearSession,
  saveSessionFromClient,
  loginToSite,
  checkOfflineAccess,
  flushPendingResults,
  listPendingResults,
  triggerMockExamGradeAndWait,
  fetchMockExamResults,
  fetchLocalTasksResults,
  fetchCksExamResults,
  syncLabResultToSite
};
