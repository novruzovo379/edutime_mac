// RHCSA mock 2: the disk of node1 ships with a half-finished autofs entry ("/- /etc/auto.rhome", no such map).
// autofs then refuses every direct map, so a correct answer to the autofs task does not open the folder.
// The backend removes that one line once, on the first start of a fresh disk, before the student gets to the task.
const fs = require('fs');
const path = require('path');

const MARK = 'EDUTIME_FIRST_START';
const ANCHOR = 'for _vm_id in ("vm1", "vm2"):\n    eventlet.spawn(_background_readiness_loop, _vm_id)\n';
const CODE = `

# EDUTIME_FIRST_START: remove the unfinished autofs entry of the exam 2 disk, once per fresh disk.
_FIRST_START_SCRIPT = r"""
if [ ! -e /var/lib/edutime-first-start ]; then
  if [ ! -e /etc/auto.rhome ] && grep -qE '^/-[[:space:]]+/etc/auto\\.rhome[[:space:]]*$' /etc/auto.master 2>/dev/null; then
    sed -i -E '\\#^/-[[:space:]]+/etc/auto\\.rhome[[:space:]]*$#d' /etc/auto.master
    systemctl is-active --quiet autofs && systemctl restart autofs
  fi
  touch /var/lib/edutime-first-start; sync
fi
[ -e /var/lib/edutime-first-start ] && echo EDUTIME_START_OK
"""


def _first_start_loop():
    pid, tries = None, 0
    while True:
        try:
            st = _readiness_state["vm1"]
            if st["pid"] != pid:
                pid, tries = st["pid"], 5
            if tries and pid and st["serial_ok"] and str(EXAM_ID) == "2":
                tries -= 1
                out = _serial_run_and_read("debug", "vm1", _FIRST_START_SCRIPT, marker_end="__EDUTIME_START_END__", timeout=60)
                if "EDUTIME_START_OK" in (out or ""):
                    tries = 0
                else:
                    eventlet.sleep(8)
        except Exception:
            pass
        eventlet.sleep(1.5)


eventlet.spawn(_first_start_loop)
`;

function applyRhcsaFirstStart(appDir) {
  const file = path.join(appDir, 'backend.py');
  if (!fs.existsSync(file)) return false;
  const source = fs.readFileSync(file, 'utf8');
  if (source.includes(MARK)) return true;
  const nl = source.includes('\r\n') ? '\r\n' : '\n';
  const s = source.replace(/\r\n/g, '\n');
  if (s.split(ANCHOR).length !== 2) return false; // unknown pack version
  fs.writeFileSync(`${file}.edutime-new`, s.replace(ANCHOR, () => ANCHOR + CODE).replace(/\n/g, nl));
  fs.renameSync(`${file}.edutime-new`, file);
  return true;
}

module.exports = { applyRhcsaFirstStart };
