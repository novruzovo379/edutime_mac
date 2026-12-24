#!/bin/bash
# Runs inside the lab container's network namespace.
set -e

operation=
now=false
for argument in "$@"; do
    case "$argument" in
        --now) now=true ;;
        firewalld|firewalld.service) ;;
        *) operation="$argument" ;;
    esac
done

case "$operation" in
    start)
        mkdir -p /run/dbus
        if ! dbus-send --system --dest=org.freedesktop.DBus --type=method_call --print-reply /org/freedesktop/DBus org.freedesktop.DBus.ListNames >/dev/null 2>&1; then
            rm -f /run/dbus/pid /run/dbus/system_bus_socket
            dbus-daemon --system --fork
        fi
        if ! firewall-cmd --state >/dev/null 2>&1; then
            /usr/sbin/firewalld
            for attempt in {1..20}; do
                firewall-cmd --state >/dev/null 2>&1 && exit 0
                sleep 0.25
            done
            firewall-cmd --state
        fi
        ;;
    stop) firewall-cmd --exit ;;
    restart) "$0" stop; "$0" start ;;
    reload) firewall-cmd --reload ;;
    status|is-active) firewall-cmd --state ;;
    enable|disable)
        /usr/bin/systemctl --root=/ "$operation" firewalld.service
        if $now; then
            if [ "$operation" = enable ]; then "$0" start; else "$0" stop; fi
        fi
        ;;
    is-enabled) /usr/bin/systemctl --root=/ is-enabled firewalld.service ;;
    *) echo "Unsupported firewalld service operation: $operation" >&2; exit 1 ;;
esac
