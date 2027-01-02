# keep.sh <name> <result file> : the result and the locked record go to the branch x86-slim-<name>
d=$(mktemp -d); cp $2 $d/result.txt; cp /work/out.enc /work/key.enc $d/ 2>/dev/null || true; cd $d; git init -q; git add .
git -c user.name=ci -c user.email=ci@localhost commit -qm "$1 ${GITHUB_SHA::7}"; git push -qf "$PUSH_URL" HEAD:refs/heads/x86-slim-$1
