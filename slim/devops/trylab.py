#!/usr/bin/env python3
# trylab.py <port> <lesson[:tasks]>... : like a student through the practice service: refused before, wrong answer refused, solution accepted. Prints no question text.
import json,os,sys,time,urllib.request as u
# DETAIL=file : what a failed task printed goes there, not to the (public) output
def more(k,i,t):
    if os.environ.get('DETAIL'): open(os.environ['DETAIL'],'a').write(f'== {k} {i}\n{t}\n'); return ''
    return '\n  '+t
# what the check of a failed task did, step by step (its last round)
def trace(k,q):
    if not os.environ.get('DETAIL'): return ''
    r,_=post('exec',200,lessonId=k,command="cat > /tmp/.chk <<'XEOF'\n"+q['target']+"\nXEOF\ntimeout 100 bash -x /tmp/.chk 2>&1 | tail -n 22 | cut -c1-600"); return '\n  TRACE '+str(r.get('output',''))[-5000:]
L=json.load(open(next((a for a in sys.argv[2:] if a.endswith('.json')),'lessons.json'))); P=sys.argv[1]; bad=0
def post(p,t,**b):
    t0=time.time()
    try: r=json.loads(u.urlopen(u.Request(f'http://127.0.0.1:{P}/tasks/{p}',json.dumps(dict(b,token='student')).encode()),timeout=t).read())
    except Exception as e: r={'exitCode':98,'passed':False,'output':type(e).__name__+' '+str(e)}
    return r,time.time()-t0
for a in sys.argv[2:]:
    if a.endswith('.json'): continue
    k,_,o=a.partition(':'); o=[int(z) for z in o.split(',') if z]
    r,s=post('exec',600,lessonId=k,command='true'); print(k,'lab open',r.get('exitCode'),f'{s:.0f}s',more(k,0,r.get('output','')[-900:]) if r.get('exitCode')!=0 else '',flush=True)
    if r.get('exitCode')!=0: bad+=1; continue
    ex=lambda c: post('exec',200,lessonId=k,command=c); ck=lambda q: post('verify',90,lessonId=k,stepId=q['id'],target=q['target'])
    m=0
    for q in L[k]['questions']:
        if q['type']=='choice': continue
        if o and q['id'] not in o: ex(q['solution']); continue
        b=ck(q)[0]; wa,_,un=q['_wrong'].partition('\n#UNDO\n'); w=ex(wa)[0]; c=ck(q)[0]; un and ex(un)
        if (k,q['id'])==('terraform-2',3): ex('aws s3 rb s3://tf-ders --force') # the wrong answer made the bucket by hand
        g,gs=ex(q['solution']); e,es=ck(q); m=max(m,es)
        ok=not b['passed'] and not c['passed'] and g.get('exitCode')==0 and e['passed']; bad+=not ok
        print(f"{k} {q['id']:>2} {'OK ' if ok else 'BAD'} before={b.get('exitCode')} wrong={c.get('exitCode')} solution={g.get('exitCode')} ({gs:.0f}s) after={e.get('exitCode')} ({es:.1f}s)"+('' if ok else more(k,q['id'],g.get('output','')[-900:]+'\n  CHECK '+str(e.get('output',''))[-500:]+trace(k,q))),flush=True)
    print(k,f'slowest check {m:.1f}s',flush=True)
print('END bad',bad); sys.exit(bad>0)
