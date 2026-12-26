#!/bin/bash
# rhprobe.sh : which way of opening a root session works from a service under SELinux, and why the first NFS access is slow
W=/work; mkdir -p $W; cd $W; apt-get update -qq >/dev/null; DEBIAN_FRONTEND=noninteractive apt-get install -y -qq qemu-system-x86 qemu-utils cloud-image-utils >/dev/null 2>&1
curl -sf -o a.qcow2 https://repo.almalinux.org/almalinux/9/cloud/x86_64/images/AlmaLinux-9-GenericCloud-ext4-latest.x86_64.qcow2; ssh-keygen -q -t ed25519 -N '' -f key
for n in 1 2; do printf '#cloud-config\nhostname: vm%s\ndisable_root: false\nusers:\n- name: root\n  ssh_authorized_keys: ["%s"]\n' $n "$(cat key.pub)" > ud$n; cloud-localds s$n.iso ud$n; qemu-img create -q -f qcow2 -F qcow2 -b a.qcow2 o$n.qcow2 20G; l=listen; [ $n = 2 ] && l=connect
qemu-system-x86_64 -machine pc -m 3072 -smp 2 -accel kvm -cpu host -drive file=o$n.qcow2,if=virtio -drive file=s$n.iso,format=raw,if=virtio -netdev user,id=n0,hostfwd=tcp:127.0.0.1:222$n-:22 -device virtio-net-pci,netdev=n0,mac=52:54:00:12:34:56 -netdev socket,id=lan0,$l=127.0.0.1:14300 -device virtio-net-pci,netdev=lan0,mac=52:54:00:12:34:${n}0 -display none -daemonize; sleep 1; done
vm() { local n=$1; shift; ssh -i key -p 222$n -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o LogLevel=ERROR -o ConnectTimeout=5 root@127.0.0.1 "$@"; }
for n in 1 2; do ( for i in $(seq 60); do vm $n true 2>/dev/null && break; sleep 2; done; vm $n "nmcli con add type ethernet ifname eth1 con-name lan ip4 192.168.50.${n}0/24 >/dev/null; nmcli con up lan >/dev/null; hostnamectl set-hostname vm$n; dnf -y -q install zsh nfs-utils firewalld autofs >/dev/null 2>&1; usermod -s /bin/zsh root; touch /root/.zshrc; printf '192.168.50.10 vm1\n192.168.50.20 vm2\n' >> /etc/hosts; systemctl start firewalld; for s in nfs mountd rpc-bind; do firewall-cmd -q --permanent --add-service=\$s; done; firewall-cmd -q --reload" ) & done; wait $(jobs -p | tail -2)
cat > p.py <<'P'
import pty,os,subprocess,select,time,fcntl,termios,sys
sys.stdout=open('/root/out','w',buffering=1)
C={'login':['/usr/bin/login','-f','root'],
'runcon-login':['/usr/bin/runcon','system_u:system_r:local_login_t:s0-s0:c0.c1023','/usr/bin/login','-f','root'],
'systemd-run':['/usr/bin/systemd-run','--pty','--collect','-p','PAMName=login','-p','User=root','-p','WorkingDirectory=/root','-E','TERM=xterm-256color','-E','HOME=/root','/bin/zsh','-l'],
'su':['/usr/bin/su','-','root'],'runuser':['/usr/sbin/runuser','-l','root'],
'runcon-zsh':['/usr/bin/runcon','unconfined_u:unconfined_r:unconfined_t:s0-s0:c0.c1023','/bin/zsh','-l'],
'runcon-su':['/usr/bin/runcon','unconfined_u:unconfined_r:unconfined_t:s0-s0:c0.c1023','/usr/bin/su','-','root']}
print('service context',open('/proc/self/attr/current').read())
for k,c in C.items():
    m,s=pty.openpty(); fcntl.ioctl(m,termios.TIOCSWINSZ,b'\x20\0\x6e\0\0\0\0\0')
    def pre():
        os.setsid(); fcntl.ioctl(s,termios.TIOCSCTTY,0)
    p=subprocess.Popen(c,stdin=s,stdout=s,stderr=s,preexec_fn=pre,env=dict(os.environ,TERM='xterm-256color')); time.sleep(1.5); o=b''
    try: os.write(m,b'id -Z; tty; stty size; echo T=$TERM H=$HOME; pwd; loginctl show-session "$XDG_SESSION_ID" -p Type 2>&1 | head -1; cat /proc/self/cgroup\r')
    except OSError as e: print(k,'write',e)
    e=time.time()+3
    while time.time()<e:
        if select.select([m],[],[],.2)[0]:
            try: o+=os.read(m,4096)
            except OSError: break
    print('==',k,'alive',p.poll() is None); print(o.decode(errors='replace')[-700:]); p.kill(); os.close(m); os.close(s)
P
scp -q -i key -P 2221 -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null p.py root@127.0.0.1:/opt/p.py; vm 1 'systemd-run --quiet --wait --collect -p SELinuxContext=unconfined_u:unconfined_r:unconfined_t:s0-s0:c0.c1023 /usr/bin/python3 /opt/p.py; cat /root/out; ausearch -m avc,selinux_err -ts recent 2>/dev/null | grep -E "avc|SELINUX_ERR" | cut -c1-330 | sort -u | tail -12' | tr -d '\r' | sed 's/\x1b\[[0-9;?]*[a-zA-Z]//g'
echo "== NFS"; vm 1 'mkdir -p /srv/share; echo x > /srv/share/a; chmod 777 /srv/share; echo "/srv/share 192.168.50.0/24(rw,no_root_squash)" > /etc/exports; time systemctl enable --now nfs-server; exportfs -v; dmesg | grep -i nfsd | tail -5'
vm 2 'mkdir -p /mnt/n; date +%T; time timeout 110 mount -v -t nfs vm1:/srv/share /mnt/n; date +%T; time timeout 110 cat /mnt/n/a; date +%T; time timeout 110 sh -c "echo y > /mnt/n/b"; umount /mnt/n; time timeout 60 mount -t nfs vm1:/srv/share /mnt/n; time cat /mnt/n/a' 2>&1 | grep -v '^$\|user\|sys'
vm 1 'dmesg | grep -iE "nfsd|grace" | tail; journalctl -u nfsdcld -u nfs-server -u nfs-mountd --no-pager | tail -12; ausearch -m avc -ts recent 2>/dev/null | grep -i nfs | tail -5'; vm 2 'dmesg | grep -i nfs | tail -4; time timeout 100 dnf -y -q install tcsh | tail -2'
