#!/usr/bin/env python3
# patch.py <service.py> <zshrc> : practice shells of the free mode run on the machine itself; checked lessons keep their own container
import sys
p, z = sys.argv[1:3]
t = open(p).read()
def r(a, b):
    global t
    assert t.count(a) == 1, (a[:80], t.count(a)); t = t.replace(a, b)
r('def docker_is_running_fast(cname: str):\n', '''HOST = "@host"
HOST_ONLY = os.environ.get("EDU_HOST_ONLY", "0") == "1"


def is_host_session(token):
    return HOST_ONLY or str(token or "").startswith("sbx_")


def host_shell():
    # the service runs as a full administrator under SELinux, so this session is the same as a real root login
    if os.path.exists("/sys/fs/selinux/enforce"):
        return ["/usr/sbin/runuser", "-l", "root"]
    return ["/usr/bin/login", "-f", "root"]


def host_exec(script, env_list=None, timeout=25):
    env = dict(os.environ, HOME="/root", LANG="C.UTF-8")
    env.update(dict(x.split("=", 1) for x in (env_list or []) if "=" in x))
    try:
        p = subprocess.run(["/bin/bash", "-c", script], capture_output=True, text=True, errors="replace", timeout=timeout, env=env, cwd="/root", stdin=subprocess.DEVNULL)
        return p.returncode, p.stdout, p.stderr
    except subprocess.TimeoutExpired:
        return 124, "", "Timeout"


def docker_is_running_fast(cname: str):
    if cname == HOST:
        return True
''')
r('def docker_remove_fast(cname: str):\n', 'def docker_remove_fast(cname: str):\n    if cname == HOST:\n        return False\n')
i = t.index('def docker_exec_fast('); j = t.index('\n', i) + 1
t = t[:j] + '    if cname == HOST:\n        return host_exec(bash_script, env_list, timeout)\n' + t[j:]
r('def ensure_container(token, lesson_id=None):\n', '''def ensure_container(token, lesson_id=None):
    if is_host_session(token):
        with SESSIONS_LOCK:
            SESSIONS.setdefault(HOST, {"cwd": "/root", "last_active": time.time(), "lesson_id": ""})
        return HOST
''')
r('    if EDU_LOCAL_K3S:\n        return\n    # Wait up to 45s', '    if EDU_LOCAL_K3S or HOST_ONLY:\n        return\n    # Wait up to 45s')
r('    if lesson_id:\n        ensure_container(safe_token, lesson_id)\n    return {"ok": True, "token": safe_token, "reset": True}', '    if lesson_id and not is_host_session(safe_token):\n        ensure_container(safe_token, lesson_id)\n    return {"ok": True, "token": safe_token, "reset": True}')
# the lesson containers keep their own SELinux view, a lesson can not change the policy of the machine
r('        "--privileged",\n', '        "--privileged",\n        "--tmpfs", "/sys/fs/selinux",\n')
r('        proc = subprocess.Popen(\n            [\n                "docker", "exec", "-it",', '        proc = subprocess.Popen(\n            host_shell() if target_cname == HOST else [\n                "docker", "exec", "-it",')
r('            preexec_fn=_setup_tty, close_fds=True,\n', '            preexec_fn=_setup_tty, close_fds=True,\n            env=dict(os.environ, TERM="xterm-256color"),\n')
r('            if proc is None or proc.poll() is not None:\n                running =', '''            if cname == HOST and proc is not None and proc.poll() is not None:
                # login gives every shell a fresh terminal: the page connects again by itself
                try:
                    await websocket.close(4001, "shell ended")
                except Exception:
                    pass
                break
            if proc is None or proc.poll() is not None:
                running =''')
open(p, 'w').write(t)
t = open(z).read()
r('typeset -g POWERLEVEL9K_MODE=compatible', 'typeset -g POWERLEVEL9K_MODE=nerdfont-v3')
r('typeset -g POWERLEVEL9K_LEFT_PROMPT_ELEMENTS=(context dir prompt_char)', 'typeset -g POWERLEVEL9K_LEFT_PROMPT_ELEMENTS=(os_icon context dir prompt_char)\ntypeset -g POWERLEVEL9K_OS_ICON_FOREGROUND=117')
r('export TERM=xterm-256color', '[[ "$TERM" == linux ]] || export TERM=xterm-256color')
r('[ -f /usr/local/share/powerlevel10k/powerlevel10k.zsh-theme ] &&', '# the bare console has no icon font\nif [[ "$TERM" == linux ]]; then PROMPT="[%n@%m %1~]%# "; return 0; fi\n[ -f /usr/local/share/powerlevel10k/powerlevel10k.zsh-theme ] &&')
# this powerlevel10k does not know AlmaLinux yet
r('typeset -g POWERLEVEL9K_OS_ICON_FOREGROUND=117', r"""typeset -g POWERLEVEL9K_OS_ICON_FOREGROUND=117
if grep -q '^ID=.*almalinux' /etc/os-release 2>/dev/null; then typeset -g POWERLEVEL9K_OS_ICON_CONTENT_EXPANSION=$'\uf31d'; fi""")
open(z, 'w').write(t)
