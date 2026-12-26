#!/usr/bin/env python3
# quiz.py <questions.json> <port> <out> : every practical task: check before, do the documented solution, check after (only pass/fail is written)
import sys, json, urllib.request, time
from concurrent.futures import ThreadPoolExecutor
qs = json.load(open(sys.argv[1]))['rhcsa']; port = sys.argv[2]
def call(path, **b):
    try:
        r = urllib.request.Request(f'http://127.0.0.1:{port}{path}', json.dumps(b).encode(), {'Content-Type': 'application/json'}); return json.loads(urllib.request.urlopen(r, timeout=90).read())
    except Exception as e: return {'error': type(e).__name__}
def lesson(l):
    o = {}
    for q in qs[l]:
        if q['type'] == 'choice': continue
        lid = l + ('-' + q['vm'] if q.get('vm') else ''); tok = 'quiz' + l.replace('-', '')
        a = call('/tasks/verify', token=tok, lessonId=lid, stepId=q['id'], target=q['target'])
        e = call('/tasks/exec', token=tok, lessonId=lid, command=q['solution'] or q['command'])
        b = call('/tasks/verify', token=tok, lessonId=lid, stepId=q['id'], target=q['target'])
        o[f"{l}/{q['id']}"] = [bool(a.get('passed')), e.get('exitCode'), bool(b.get('passed'))]
    call('/tasks/stop', token=tok); return o
t = time.time(); res = {}
with ThreadPoolExecutor(4) as x:
    for o in x.map(lesson, list(qs)): res.update(o)
json.dump(res, open(sys.argv[3], 'w')); print(len(res), 'practical tasks,', sum(v[2] for v in res.values()), 'accepted after the solution,', sum(v[0] for v in res.values()), 'accepted before it,', round(time.time() - t), 's')
