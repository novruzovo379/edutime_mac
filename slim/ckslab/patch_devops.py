#!/usr/bin/env python3
# patch_devops.py <service.py> : after patch.py; lessons of the DevOps machine are opened by devops_lab.py
import sys
p = sys.argv[1]; t = open(p).read()
def r(a, b, n=1):
    global t
    assert t.count(a) == n, (a[:80], t.count(a)); t = t.replace(a, b)
r('def ensure_container(token, lesson_id=None):\n', '''def ensure_container(token, lesson_id=None):
    if devops_lab.owns(lesson_id):
        c = devops_lab.ensure(get_container_name(sanitize_token(token)), lesson_id)
        with SESSIONS_LOCK:
            s = SESSIONS.setdefault(c, {"cwd": "/root", "last_active": 0, "lesson_id": lesson_id})
            if s.get("lesson_id") != lesson_id:
                s.update(cwd="/root", lesson_id=lesson_id)
            s["last_active"] = time.time()
        return c
''')
r('    if EDU_LOCAL_K3S or HOST_ONLY:\n        return\n', '    if EDU_LOCAL_K3S or HOST_ONLY or devops_lab.HERE:\n        return\n')
r('def reset_environment(token, lesson_id=None):\n', 'def reset_environment(token, lesson_id=None):\n    if devops_lab.HERE:\n        devops_lab.remove()\n')
r('def stop_environment(token):\n', 'def stop_environment(token):\n    if devops_lab.HERE:\n        devops_lab.remove()\n')
r('timeout=18)', 'timeout=60 if devops_lab.owns(lesson_id) else 18)')
r('bash_script, env_list=env_list, timeout=25)', 'bash_script, env_list=env_list, timeout=170 if devops_lab.owns(lesson_id) else 25)')
r('    try:\n        # Run container provisioning on worker thread', '''    if devops_lab.owns(lesson_id):
        try:
            await websocket.send("\\x1b[36mLab hazırlanır, bir az gözləyin...\\x1b[0m\\r\\n")
        except Exception:
            pass
    try:
        # Run container provisioning on worker thread''')
# these checks are plain shell: no unescaping
r('def build_verify_command(lesson_id, step_id, target):\n', 'def build_verify_command(lesson_id, step_id, target):\n    if devops_lab.owns(lesson_id):\n        return target\n')
r('def get_hostname(lesson_id):\n', 'def get_hostname(lesson_id):\n    if devops_lab.owns(lesson_id):\n        return {"a": "control", "i": "istio"}.get(str(lesson_id).lower()[0], "terraform")\n')
i = t.index('import websockets'); t = t[:i] + 'import devops_lab\n' + t[i:]
open(p, 'w').write(t)
