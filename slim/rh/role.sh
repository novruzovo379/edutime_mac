#!/bin/bash
# first start: address and name of this machine (the second machine has its own network card address)
[ -e /etc/edutime-role ] && exit 0
for i in $(seq 40); do grep -qi '52:54:00:12:34:[12]0' /sys/class/net/*/address 2>/dev/null && break; sleep .25; done
f=$(grep -li '52:54:00:12:34:[12]0' /sys/class/net/*/address | head -1); [ -n "$f" ] || exit 0
mac=$(cat $f); d=$(basename $(dirname $f)); n=1; [ "${mac: -2}" = 20 ] && n=2
echo vm$n > /etc/hostname; hostname vm$n
if [ -d /etc/NetworkManager/system-connections ]; then c=/etc/NetworkManager/system-connections/$d.nmconnection
  printf '[connection]\nid=%s\ntype=ethernet\ninterface-name=%s\n\n[ipv4]\nmethod=manual\naddress1=192.168.50.%s0/24\nnever-default=true\n\n[ipv6]\nmethod=link-local\n' $d $d $n > $c; chmod 600 $c; restorecon $c /etc/hostname 2>/dev/null
fi
echo vm$n > /etc/edutime-role
