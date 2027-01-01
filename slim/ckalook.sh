#!/bin/bash
# ckalook.sh <cka|cks> : opens the published exam disk like the Windows app and records what a student sees (locked result)
T=$1; . $(dirname $(readlink -f $0))/lib.sh; HERE=$(dirname $(readlink -f $0)); O=$W/o; mkdir -p $O; prepare_host
S=$W/$T-exam.qcow2; v=slim-v1; [ $T = cks ] && v=slim-v3
log "download"; curl -sf --retry 3 https://cdn.edutime.az/labs/$T-exam-$v.qcow2.zst | zstd -dcq --long=31 > $S & 
[ $T = cka ] && { OV=cka-net-v1.qcow2; OV_SHA=ab59bfc3ef85b83433166e09af28c1778e92b847870650f36fc40de24f3ba93b; fetch_overlay || exit 1; }; wait
B=$S; [ $T = cka ] && B=$W/$OV; mk_vm $B; start_vm; until_ok ssh 200 vm true; until_ok "web page" 600 web; until_ok "boot service done" 900 bootdone; el > $O/open.txt
P=$(vm "docker ps --format '{{.Names}}'" | grep desktop-1 | sed 's/desktop-1$//'); echo "containers start with $P"
d() { vm "docker exec $*"; }
{ echo "== containers"; vm "docker ps -a --format '{{.Names}} | {{.Image}} | {{.Status}}'"; echo "== disk of the machine"; vm "df -h /; free -m"
  for c in desktop-1 instance-1-1 k8s-env-1 docs-proxy-1; do echo "== net $c"; vm "docker exec $P$c sh -c 'ip route 2>/dev/null; cat /etc/resolv.conf; cat /etc/hosts'"
    for u in https://kubernetes.io/docs/home/ https://www.google.com https://github.com https://argoproj.github.io/argo-helm/index.yaml https://raw.githubusercontent.com; do echo "$c direct $u: $(vm "docker exec $P$c curl -s -o /dev/null -m 8 -w '%{http_code} %{errormsg}' $u 2>&1")"; echo "$c proxy  $u: $(vm "docker exec $P$c curl -s -o /dev/null -m 8 -x http://docs-proxy:3128 -w '%{http_code} %{errormsg}' $u 2>&1")"; done; done
  echo "== proxy"; vm "docker logs --tail 40 ${P}docs-proxy-1 2>&1; docker exec ${P}docs-proxy-1 sh -c 'ps; for f in /etc/squid/* /etc/tinyproxy/* /etc/nginx/nginx.conf /docker-entrypoint.sh /entrypoint.sh; do [ -f \$f ] && { echo \"--- \$f\"; grep -vE \"^#|^\$\" \$f | head -60; }; done'"
  echo "== desktop"; vm "docker exec ${P}desktop-1 bash -c 'ps aux; ls -la /home/candidate /home/candidate/Desktop /home/candidate/.config/xfce4 /home/candidate/.config/xfce4/xfconf/xfce-perchannel-xml; for f in /home/candidate/Desktop/*.desktop /home/candidate/.config/xfce4/xfconf/xfce-perchannel-xml/*.xml /etc/firefox*/policies/policies.json /opt/firefox/distribution/policies.json /usr/share/firefox-esr/distribution/policies.json; do [ -f \$f ] && { echo \"--- \$f\"; cat \$f; }; done; which firefox firefox-esr; ls -la /opt/firefox 2>/dev/null | head -5; export DISPLAY=:1; xrandr 2>&1 | head -5; xwininfo -root -tree 2>&1 | head -60'"
} > $O/look.txt 2>&1
# the page like a student's window
mkdir -p $W/pp; cd $W/pp; npm init -y >/dev/null; PUPPETEER_SKIP_DOWNLOAD=1 npm i puppeteer-core@23 >/dev/null 2>&1; cp $HERE/ckalook.js .; node ckalook.js $O 1920 1080 a 2>&1 | tee $O/page.txt
echo "== firefox by its icon command"; vm "docker exec -u candidate -e DISPLAY=:1 -e HOME=/home/candidate ${P}desktop-1 bash -c 'cd; f=\$(ls ~/Desktop/*irefox*.desktop | head -1); c=\$(sed -n \"s/^Exec=//p\" \$f | sed \"s/ %[uU]//\"); echo \"command: \$c\"; (timeout 75 \$c > /tmp/ff.log 2>&1; echo \"ended \$?\" >> /tmp/ff.log) & sleep 30; ps aux | grep -i [f]irefox | head -5; cat /tmp/ff.log | tail -20'" > $O/firefox.txt 2>&1
node ckalook.js $O 1920 1080 b >> $O/page.txt 2>&1; node ckalook.js $O 1366 700 c >> $O/page.txt 2>&1
vm "docker exec ${P}desktop-1 bash -c 'export DISPLAY=:1; xrandr | head -3; xwininfo -root -tree | head -50; cat /tmp/ff.log | tail -30'" > $O/after.txt 2>&1
echo "== files"; D=$(vm "ls -d /opt/$T-simulator"); vm "cd $D && du -sm . * | sort -rn | head -20; tar -czf - --exclude='*.tar' --exclude=golden_master --exclude='*.tgz' --exclude='*.deb' . 2>/dev/null" > /dev/null; vm "cd $D && ls -la && du -sm * | sort -rn | head; cat /etc/systemd/system/$T-sim*.service" > $O/files.txt 2>&1
vm "cd $D && tar -czf - --exclude='*.tar' --exclude=golden_master --exclude='*.deb' ." > $O/sim.tgz; ls -l $O/sim.tgz
vm "docker exec ${P}facilitator-1 sh -c 'ls -la / /app /usr/share/nginx/html 2>/dev/null; cat /etc/passwd | tail -2'" > $O/fac.txt 2>&1
# every question: untouched, then a second look at the exam list
if [ $T = cka ]; then vm "cat $D/banks/cka-mock-01/exam.yaml" > $O/exam.yaml; for q in $(seq -w 1 17); do echo "q$q untouched: $(vm "docker exec ${P}instance-1-1 timeout 60 bash /banks/cka-mock-01/q$q/validate.d/\$(docker exec ${P}instance-1-1 ls /banks/cka-mock-01/q$q/validate.d | head -1) 2>&1 | tail -1")"; done > $O/untouched.txt 2>&1
 vm "docker exec ${P}k8s-env-1 kubectl --kubeconfig=/shared/kubeconfig get nodes,pods,deploy,ing,gateway,pvc,pv,priorityclass -A -o wide" > $O/state.txt 2>&1; fi
stop_vm; cd $W; tar -czf out.tgz o; openssl rand -hex 32 > k; openssl enc -aes-256-cbc -pbkdf2 -pass file:k -in out.tgz -out out.enc; openssl pkeyutl -encrypt -pubin -inkey $HERE/result-key.pub -in k -out key.enc; rm k; chmod a+r *.enc; ls -l out.enc; log done
