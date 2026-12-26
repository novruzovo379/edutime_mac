#!/usr/bin/env python3
# term.py <vendor dir> <ws port> <alma|ubuntu> : two terminal tabs at once, icons, nmtui, resize, exit and reconnect
import sys, asyncio, json, re, time
sys.path.insert(0, sys.argv[1]); import websockets
P, D = sys.argv[2:4]; bad = 0
def ok(n, c, x=''):
    global bad; print(('ok   ' if c else 'FAIL ') + n, x if not c else ''); bad += not c
async def tab(sid='sbx_test_1', lesson='rhcsa-1'):
    w = await websockets.connect(f'ws://127.0.0.1:{P}/?arg={lesson}&arg={sid}', max_size=None); await w.send(json.dumps({'type': 'resize', 'cols': 110, 'rows': 32})); return w
async def rd(w, s, until=None):
    o = ''; e = time.time() + s
    while time.time() < e:
        try: o += await asyncio.wait_for(w.recv(), max(.05, e - time.time()))
        except asyncio.TimeoutError: break
        except websockets.ConnectionClosed as c: return o + f'<closed {c.rcvd.code if c.rcvd else 0}>'
        if until and re.search(until, o): break
    return o
async def main():
    t = time.time(); a = await tab(); s = await rd(a, 25, '❯|#'); print('first prompt', round(time.time() - t, 1), 's'); ok('prompt has the icon and arrow', '❯' in s and re.search('[\uf300-\uf3ff]', s), repr(s[-300:]))
    t = time.time(); b = await tab(); s = await rd(b, 25, '❯'); print('second tab prompt', round(time.time() - t, 1), 's'); ok('second tab prompt', '❯' in s, repr(s[-300:]))
    async def run(w, c, s=15): await w.send(c + '; echo E""ND\r'); return await rd(w, s, r'\nEND|\rEND')
    x = await run(a, 'tty'); y = await run(b, 'tty'); g = lambda q: re.findall(r'/dev/pts/\d+', q); ok('two different terminals', g(x) and g(y) and g(x)[-1] != g(y)[-1], (g(x), g(y)))
    s = await run(a, 'stty size; . /etc/os-release; echo $ID; uname -r; whoami'); ok('size 32 110', '32 110' in s, s[-200:]); ok('real system', ('almalinux' if D == 'alma' else 'ubuntu') in s and ('.el9' in s or D != 'alma'), repr(s[-300:]))
    if D == 'alma': s = await run(a, 'id -Z; getenforce'); ok('SELinux session', 'unconfined_u:unconfined_r' in s and 'Enforcing' in s, repr(s[-300:]))
    await b.send('nmtui\r'); s = await rd(b, 12, 'Quit'); ok('nmtui opens', 'NetworkManager TUI' in s, repr(s[-300:])); await b.send('\r'); s = await rd(b, 12, '<Back>|Back'); ok('nmtui lists eth0', 'eth0' in s, repr(s[-400:])); await b.send('\x1b'); await rd(b, 2); await b.send('\x1b'); await rd(b, 2)
    s = await run(b, 'export X=1; vim --version | head -1'); ok('terminal fine after nmtui', 'VIM' in s, repr(s[-300:]))
    await b.send('exit\r'); s = await rd(b, 10, '<closed'); ok('exit closes with reconnect code', '4001' in s or '<closed' in s, repr(s[-200:])); b = await tab(); s = await rd(b, 20, '❯'); ok('connects again', '❯' in s); ok('first tab still works', 'END' in await run(a, 'true'))
    if D == 'alma':
        c = await tab('student1', 'rhcsa-5'); s = await rd(c, 60, '❯'); s += await run(c, 'cat /etc/redhat-release; hostname', 20); ok('lesson terminal is AlmaLinux 9', 'AlmaLinux release 9' in s and 'srv.tdac.local' in s, repr(s[-300:]))
    sys.exit(bad > 0)
asyncio.run(main())
