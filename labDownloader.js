const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');
const { URL } = require('url');

let CLIENT_VERSION = '3.3.2';
try {
  CLIENT_VERSION = require('./package.json').version || CLIENT_VERSION;
} catch (_) {}

class MultiThreadDownloader {
  constructor() {
    this.active = false;
    this.aborted = false;
    this.paused = false;
    this.controllers = [];
    this.state = {
      status: 'idle', // idle | probing | downloading | paused | unpacking | completed | error | cancelled
      examId: '',
      url: '',
      destPath: '',
      totalBytes: 0,
      downloadedBytes: 0,
      percent: 0,
      speedMbps: 0,
      speedMBps: 0,
      etaSeconds: null,
      threads: 16,
      activeThreads: 0,
      supportsRanges: false,
      error: ''
    };
    this._onProgress = null;
    this._speedTimer = null;
    this._lastBytes = 0;
    this._lastTick = Date.now();
  }

  getState() {
    return Object.assign({}, this.state);
  }

  _emit() {
    if (typeof this._onProgress === 'function') {
      try {
        this._onProgress(this.getState());
      } catch (e) {}
    }
  }

  _checkDiskSpace(targetDir, neededBytes, headroomBytes = 2 * 1024 * 1024 * 1024) {
    try {
      if (typeof fs.statfsSync === 'function') {
        const st = fs.statfsSync(targetDir);
        const freeBytes = Number(st.bavail) * Number(st.bsize);
        if (Number.isFinite(freeBytes) && freeBytes > 0 && neededBytes > 0) {
          // Need space for downloaded .zst + extracted .qcow2 headroom
          const minRequired = neededBytes + headroomBytes;
          if (freeBytes < minRequired) {
            const freeGB = (freeBytes / (1024 ** 3)).toFixed(1);
            const reqGB = (minRequired / (1024 ** 3)).toFixed(1);
            return `Diskdə boş yer kifayət deyil (${freeGB} GB var, ən azı ${reqGB} GB lazımdır).`;
          }
        }
      }
    } catch (_) {}
    return '';
  }

  _probeUrl(targetUrl, redirectCount = 0) {
    return new Promise((resolve, reject) => {
      if (redirectCount > 5) return reject(new Error('Too many redirects'));
      const parsed = new URL(targetUrl);
      const client = parsed.protocol === 'https:' ? https : http;
      const req = client.request(
        parsed,
        { method: 'HEAD', timeout: 15000, headers: { 'User-Agent': `EduTimeDesktop/${CLIENT_VERSION}` } },
        (res) => {
          res.resume();
          if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
            const nextUrl = new URL(res.headers.location, parsed).toString();
            return resolve(this._probeUrl(nextUrl, redirectCount + 1));
          }
          if (res.statusCode >= 400) {
            return reject(new Error(`HTTP ${res.statusCode}`));
          }
          const totalBytes = Number(res.headers['content-length'] || 0);
          const acceptRanges = String(res.headers['accept-ranges'] || '').toLowerCase() === 'bytes';
          resolve({
            finalUrl: targetUrl,
            totalBytes,
            supportsRanges: acceptRanges && totalBytes > 1024 * 1024,
            etag: res.headers.etag || ''
          });
        }
      );
      req.on('timeout', () => {
        req.destroy(new Error('Server cavab vermədi (HEAD timeout)'));
      });
      req.on('error', reject);
      req.end();
    });
  }

  _downloadRange(url, fd, start, end, chunkState, onBytes, redirectCount = 0) {
    return new Promise((resolve, reject) => {
      if (this.aborted || this.paused) return resolve();
      if (redirectCount > 5) return reject(new Error('Too many redirects'));

      const parsed = new URL(url);
      const client = parsed.protocol === 'https:' ? https : http;
      const currentStart = start + chunkState.written;
      if (end !== null && currentStart > end) return resolve();

      const headers = { 'User-Agent': `EduTimeDesktop/${CLIENT_VERSION}` };
      if (end !== null) {
        headers.Range = `bytes=${currentStart}-${end}`;
      }

      let settled = false;
      const doneOk = () => {
        if (settled) return;
        settled = true;
        resolve();
      };
      const doneErr = (err) => {
        if (settled) return;
        settled = true;
        reject(err);
      };

      const req = client.get(parsed, { headers, timeout: 30000 }, (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          res.resume();
          const nextUrl = new URL(res.headers.location, parsed).toString();
          this._downloadRange(nextUrl, fd, start, end, chunkState, onBytes, redirectCount + 1)
            .then(doneOk)
            .catch(doneErr);
          return;
        }
        if (res.statusCode >= 400) {
          res.resume();
          return doneErr(new Error(`HTTP ${res.statusCode} (range ${currentStart}-${end})`));
        }
        if (end !== null && res.statusCode !== 206) {
          doneErr(new Error(`Server HTTP ${res.statusCode} qaytardı (206 əvəzinə)`));
          req.destroy();
          return;
        }

        let offset = currentStart;
        let writeChain = Promise.resolve();

        res.on('data', (buf) => {
          if (this.aborted || this.paused) {
            doneOk();
            req.destroy();
            return;
          }
          let slice = buf;
          if (end !== null) {
            const remaining = end - offset + 1;
            if (remaining <= 0) {
              writeChain.then(doneOk).catch(doneErr);
              req.destroy();
              return;
            }
            if (buf.length > remaining) slice = buf.subarray(0, remaining);
          }
          const writeAt = offset;
          offset += slice.length;
          chunkState.written += slice.length;
          onBytes(slice.length);

          writeChain = writeChain.then(
            () =>
              new Promise((resW, rejW) => {
                fs.write(fd, slice, 0, slice.length, writeAt, (wErr) => {
                  if (wErr) rejW(wErr);
                  else resW();
                });
              })
          );

          if (end !== null && offset > end) {
            writeChain.then(doneOk).catch(doneErr);
            req.destroy();
          }
        });

        res.on('end', () => {
          writeChain.then(doneOk).catch(doneErr);
        });
        res.on('error', doneErr);
      });

      this.controllers.push(req);
      req.on('timeout', () => {
        doneErr(new Error('Bağlantı zaman aşımı'));
        req.destroy();
      });
      req.on('error', (err) => {
        if (this.aborted || this.paused) return doneOk();
        doneErr(err);
      });
    });
  }

  async start(options, onProgress) {
    if (this.active) {
      throw new Error('Artıq aktiv yükləmə gedir. Əvvəlcə onu dayandırın və ya bitməsini gözləyin.');
    }

    const url = String(options?.url || '').trim();
    const destPath = String(options?.destPath || '').trim();
    const examId = String(options?.examId || '').trim();
    const threads = Math.max(1, Math.min(16, Number(options?.threads || 12)));
    if (!url || !destPath) throw new Error('url və destPath tələb olunur');

    this._onProgress = onProgress;
    this.active = true;
    this.aborted = false;
    this.paused = false;
    this.controllers = [];

    fs.mkdirSync(path.dirname(destPath), { recursive: true });
    const partPath = `${destPath}.part`;
    const metaPath = `${destPath}.meta.json`;

    this.state = {
      status: 'probing',
      examId,
      url,
      destPath,
      totalBytes: 0,
      downloadedBytes: 0,
      percent: 0,
      speedMbps: 0,
      speedMBps: 0,
      etaSeconds: null,
      threads,
      activeThreads: 0,
      supportsRanges: false,
      error: ''
    };
    this._emit();

    let fd = null;
    try {
      const probe = await this._probeUrl(url);
      const totalBytes = probe.totalBytes;

      const diskHeadroom = typeof options?.diskHeadroomBytes === 'number' ? options.diskHeadroomBytes : 2 * 1024 * 1024 * 1024;
      const diskErr = this._checkDiskSpace(path.dirname(destPath), totalBytes, diskHeadroom);
      if (diskErr) {
        throw new Error(diskErr);
      }

      const workerCount = probe.supportsRanges ? threads : 1;

      this.state.totalBytes = totalBytes;
      this.state.supportsRanges = probe.supportsRanges;
      this.state.threads = workerCount;
      this.state.status = 'downloading';

      let chunks = [];
      if (probe.supportsRanges && fs.existsSync(metaPath) && fs.existsSync(partPath)) {
        try {
          const saved = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
          if (saved.totalBytes === totalBytes && saved.url === probe.finalUrl && Array.isArray(saved.chunks)) {
            chunks = saved.chunks;
          }
        } catch (e) {}
      }

      const resumed = chunks.length > 0;
      if (chunks.length === 0) {
        if (probe.supportsRanges) {
          const chunkSize = Math.ceil(totalBytes / workerCount);
          for (let i = 0; i < workerCount; i++) {
            const start = i * chunkSize;
            const end = Math.min(totalBytes - 1, (i + 1) * chunkSize - 1);
            if (start <= end) chunks.push({ start, end, written: 0 });
          }
        } else {
          chunks = [{ start: 0, end: totalBytes > 0 ? totalBytes - 1 : null, written: 0 }];
        }
      }

      this.state.downloadedBytes = chunks.reduce((sum, c) => sum + c.written, 0);
      this._lastBytes = this.state.downloadedBytes;
      this._lastTick = Date.now();

      fd = fs.openSync(partPath, resumed ? 'r+' : 'w+'); // başqa faylın yarımçıq qalığı üstünə yazılmır

      const saveMeta = () => {
        try {
          fs.writeFileSync(metaPath, JSON.stringify({ url: probe.finalUrl, totalBytes, chunks }));
        } catch (e) {}
      };

      this._speedTimer = setInterval(() => {
        const now = Date.now();
        const dt = Math.max(0.2, (now - this._lastTick) / 1000);
        const delta = Math.max(0, this.state.downloadedBytes - this._lastBytes);
        const bps = delta / dt;
        this.state.speedMBps = Math.round((bps / (1024 * 1024)) * 100) / 100;
        this.state.speedMbps = Math.round(((bps * 8) / (1000 * 1000)) * 10) / 10;
        if (totalBytes > 0) {
          this.state.percent = Math.min(100, Math.round((this.state.downloadedBytes / totalBytes) * 1000) / 10);
          const rem = Math.max(0, totalBytes - this.state.downloadedBytes);
          this.state.etaSeconds = bps > 1024 ? Math.ceil(rem / bps) : null;
        }
        this._lastBytes = this.state.downloadedBytes;
        this._lastTick = now;
        saveMeta();
        this._emit();
      }, 600);

      this.state.activeThreads = chunks.length;
      this._emit();

      await Promise.all(
        chunks.map(async (c) => {
          let attempts = 0;
          while (!this.aborted && !this.paused) {
            try {
              await this._downloadRange(probe.finalUrl, fd, c.start, c.end, c, (bytes) => {
                this.state.downloadedBytes += bytes;
              });
              break;
            } catch (err) {
              attempts++;
              if (attempts >= 5 || this.aborted || this.paused) throw err;
              await new Promise((r) => setTimeout(r, 900 * attempts));
            }
          }
          this.state.activeThreads = Math.max(0, this.state.activeThreads - 1);
        })
      );

      clearInterval(this._speedTimer);
      this._speedTimer = null;
      fs.closeSync(fd);
      fd = null;

      if (this.aborted) {
        this.cleanupFiles(destPath);
        this.state.status = 'cancelled';
        this.state.speedMbps = 0;
        this.state.speedMBps = 0;
        this._emit();
        return this.getState();
      }

      if (this.paused) {
        saveMeta();
        this.state.status = 'paused';
        this.state.speedMbps = 0;
        this.state.speedMBps = 0;
        this._emit();
        return this.getState();
      }

      if (fs.existsSync(destPath)) fs.unlinkSync(destPath);
      fs.renameSync(partPath, destPath);
      if (fs.existsSync(metaPath)) fs.unlinkSync(metaPath);

      this.state.status = 'completed';
      this.state.percent = 100;
      this.state.etaSeconds = 0;
      this.state.activeThreads = 0;
      this._emit();
      return this.getState();
    } catch (err) {
      if (this._speedTimer) {
        clearInterval(this._speedTimer);
        this._speedTimer = null;
      }
      if (fd !== null) {
        try { fs.closeSync(fd); } catch (e) {}
      }
      this.state.status = 'error';
      this.state.error = err.message || 'Yükləmə xətası';
      this.state.activeThreads = 0;
      this._emit();
      return this.getState();
    } finally {
      this.active = false;
      this.controllers = [];
    }
  }

  pause() {
    if (!this.active) return this.getState();
    this.paused = true;
    for (const req of this.controllers) {
      try { req.destroy(); } catch (e) {}
    }
    return this.getState();
  }

  cancelAndWipe(destPath) {
    this.aborted = true;
    this.active = false;
    for (const req of this.controllers) {
      try { req.destroy(); } catch (e) {}
    }
    if (destPath || this.state.destPath) {
      this.cleanupFiles(destPath || this.state.destPath);
    }
    this.state.status = 'cancelled';
    this.state.examId = '';
    this.state.downloadedBytes = 0;
    this.state.percent = 0;
    this._emit();
    return this.getState();
  }

  cleanupFiles(destPath) {
    for (const p of [destPath, `${destPath}.part`, `${destPath}.meta.json`]) {
      try {
        if (p && fs.existsSync(p)) fs.unlinkSync(p);
      } catch (e) {}
    }
  }
}

module.exports = new MultiThreadDownloader();
