#!/usr/bin/env python3
"""devops_lab.py : opens the lesson labs of the DevOps practice machine.
terraform-N = AWS emulator (floci) + terminal, ansible-N = terminal + 3 servers, istio-N = k3s with Istio + terminal.
One lesson is open at a time. The student's terminal container has the name that the practice service gives."""
import glob, json, os, re, shutil, subprocess, sys, threading, time

TRACKS = ("terraform", "ansible", "istio", "ckslab")
# one machine per course; "devops" = all of them together (only for tests)
HERE = os.environ.get("EDU_TRACK") in TRACKS + ("devops",)
LESSONS = os.environ.get("DEVOPS_LESSONS", "/opt/edutime-tasks/devops_lessons.json")
DATA = os.environ.get("DEVOPS_DATA", "/var/lib/edutime")
TERM, K3S = "edutime-devops:term", "edutime-devops:k3s-1.33"
SERVERS = {"redhat1": "rhel", "ubuntu1": "ubuntu", "ubuntu2": "ubuntu"}
LOCK = threading.Lock()


class LabError(RuntimeError):
    pass


def owns(lesson):
    return re.sub(r"-\d+$", "", str(lesson or "").lower()) in TRACKS


def d(*a, t=60, check=True, inp=None):
    try:
        r = subprocess.run(["docker", *a], capture_output=True, text=True, errors="replace", timeout=t, input=inp)
    except subprocess.TimeoutExpired:
        raise LabError(f"docker {a[0]}: vaxt bitdi")
    if check and r.returncode:
        raise LabError((r.stderr or r.stdout).strip()[-400:])
    return r


def wait(f, limit, what):
    end = time.time() + limit
    while time.time() < end:
        if f():
            return
        time.sleep(.5)
    raise LabError(f"{what} hazır olmadı")


def x(name, script, t=60):
    return d("exec", name, "bash", "-c", script, t=t, check=False)


def current(cname):
    r = d("inspect", "-f", '{{.State.Running}} {{index .Config.Labels "edutime.lesson"}}', cname, check=False)
    p = r.stdout.split()
    if r.returncode or len(p) != 2 or p[0] != "true":
        return ""
    return p[1] if x(cname, "test -f /run/.lab-ready").returncode == 0 else ""


def clear():
    # this machine runs nothing else in docker, so a new lab starts from an empty docker (images stay)
    ids = d("ps", "-aq", check=False).stdout.split()
    if ids:
        d("rm", "-f", "-v", *ids, t=120, check=False)
    d("volume", "prune", "-af", "--filter", "label!=edutime.keep", check=False)
    d("network", "prune", "-f", check=False)


def term(cname, lesson, *extra):
    d("run", "-d", "--name", cname, "--label", f"edutime.lesson={lesson}", *extra, TERM)


def terraform(cname, lesson):
    d("run", "-d", "--name", "lab-aws", "-p", "127.0.0.1:4566:4566", "-p", "127.0.0.1:7001-7010:7001-7010", "-v", "/var/run/docker.sock:/var/run/docker.sock",
      "-e", "FLOCI_SERVICES_EKS_IMAGE_TEMPLATE=edutime-devops:k3s-%s", "floci/floci:2.7.0")
    term(cname, lesson, "--hostname", "terraform", "--network", "host", "--add-host", "000000000000.localhost:127.0.0.1", "--add-host", "terraform:127.0.0.1")
    wait(lambda: x(cname, "curl -s -m 2 -o /dev/null http://localhost:4566/").returncode == 0, 90, "AWS mühiti")


def ansible(cname, lesson):
    d("network", "create", "--internal", "lab")
    term(cname, lesson, "--hostname", "control", "--network", "lab")
    x(cname, "mkdir -p /root/ansible; ssh-keygen -q -t ed25519 -N '' -f /root/.ssh/id_ed25519")
    key = x(cname, "cat /root/.ssh/id_ed25519.pub").stdout.strip()
    for h, i in SERVERS.items():
        d("run", "-d", "--name", f"lab-{h}", "--hostname", h, "--network", "lab", "--network-alias", h, "--privileged", "--cgroupns", "private", "--tmpfs", "/run", "--memory", "512m", f"edutime-devops:{i}")
        d("exec", "-i", f"lab-{h}", "bash", "-c", "umask 022; mkdir -p ~devops/.ssh; cat > ~devops/.ssh/authorized_keys; chown -R devops: ~devops/.ssh; chmod 700 ~devops/.ssh; chmod 600 ~devops/.ssh/authorized_keys", inp=key + "\n")
    for h in SERVERS:
        wait(lambda: x(cname, f"n {h} true").returncode == 0, 90, h)


def k3s_up(live):
    d("run", "-d", "--name", "lab-k3s", "--hostname", "istio", "--privileged", "--cgroupns", "private", "--tmpfs", "/run", "--tmpfs", "/tmp", "-v", f"{live}:/var/lib/rancher/k3s", K3S,
      "server", "--disable", "traefik,metrics-server", "--write-kubeconfig-mode", "644")
    wait(lambda: " Ready" in d("exec", "lab-k3s", "kubectl", "get", "node", check=False).stdout, 180, "Kubernetes")


def istio(cname, lesson):
    live = f"{DATA}/istio/live"
    shutil.rmtree(f"{live}/server/db", ignore_errors=True)
    shutil.copytree(f"{DATA}/istio/db", f"{live}/server/db")
    k3s_up(live)
    term(cname, lesson, "--network", "container:lab-k3s")
    cfg = d("exec", "lab-k3s", "cat", "/etc/rancher/k3s/k3s.yaml").stdout
    d("exec", "-i", cname, "bash", "-c", "cat > /root/.kube/config; chmod 600 /root/.kube/config", inp=cfg)
    # the saved state still says "ready" for pods of the last start: count only pods that run now
    ok = ("[ $(kubectl -n istio-system get pod -o json | jq '[.items[]|select(.status.containerStatuses[0].ready and (.status.containerStatuses[0].state.running.startedAt|fromdateiso8601)>" + str(int(time.time()) - 30) + ")]|length') -ge 2 ]")
    wait(lambda: x(cname, ok + " && kubectl -n kube-system rollout status deploy/coredns --timeout=1s >/dev/null").returncode == 0, 240, "Istio")


def istio_bake():
    """once, while the machine is built: install Istio and keep the clean cluster state"""
    clear()
    live = f"{DATA}/istio/live"
    shutil.rmtree(f"{DATA}/istio", ignore_errors=True)
    os.makedirs(live + "/agent/images")
    shutil.copy("istio-images.tar", live + "/agent/images/")
    d("run", "--rm", "--entrypoint", "cp", "-v", f"{live}/agent/images:/o", K3S, "/var/lib/rancher/k3s/agent/images/lab.tar", "/o/")
    k3s_up(live)
    term("bake", "bake", "--network", "container:lab-k3s")
    d("exec", "-i", "bake", "bash", "-c", "cat > /root/.kube/config", inp=d("exec", "lab-k3s", "cat", "/etc/rancher/k3s/k3s.yaml").stdout)
    v = {"global.variant": "distroless", "pilot.resources.requests.cpu": "50m", "pilot.resources.requests.memory": "128Mi", "global.proxy.resources.requests.cpu": "10m", "global.proxy.resources.requests.memory": "40Mi", "gateways.istio-ingressgateway.resources.requests.cpu": "10m"}
    d("exec", "bake", "istioctl", "install", "-y", "--set", "profile=default", *sum([["--set", f"values.{k}={w}"] for k, w in v.items()], []), t=420)
    d("exec", "bake", "bash", "-c", "kubectl -n kube-system rollout status deploy/coredns --timeout=120s && kubectl -n kube-system rollout status deploy/local-path-provisioner --timeout=120s", t=260)
    d("stop", "-t", "30", "lab-k3s", t=60)
    shutil.copytree(f"{live}/server/db", f"{DATA}/istio/db")
    shutil.rmtree(live + "/agent/images")
    clear()


NODES = {"cp1": "172.30.0.11", "node1": "172.30.0.12"}
META = "169.254.169.254"
GW = "172.30.0.1"


def cks_node(h, ip):
    """a node: new root file system, the saved state of the cluster, and the image store that stays"""
    run = f"{DATA}/cks/run/{h}"
    v = ["-v", f"{run}/kubernetes:/etc/kubernetes", "-v", f"{run}/kubelet:/var/lib/kubelet"] + (["-v", f"{run}/etcd:/var/lib/etcd"] if h == "cp1" else [])
    d("volume", "create", "--label", "edutime.keep=1", f"cks-{h}")
    d("run", "-d", "--name", f"lab-{h}", "--hostname", h, "--network", "lab", "--ip", ip, "--network-alias", h, "--add-host", f"host.docker.internal:{GW}", "--privileged", "--cgroupns", "private", "--security-opt", "seccomp=unconfined", "--security-opt", "apparmor=unconfined",
      "--tmpfs", "/run", "--tmpfs", "/tmp", "-v", "/lib/modules:/lib/modules:ro", "-v", f"cks-{h}:/var/lib/containerd", *v, "edutime-devops:cks-node")


def nx(h, script, t=60, check=False):
    return d("exec", f"lab-{h}", "bash", "-c", script, t=t, check=check)


def cks_up():
    """network, nodes, private registry and the metadata service of the cloud"""
    d("network", "create", "--subnet", "172.30.0.0/16", *([] if os.environ.get("LAB_ONLINE") else ["--internal"]), "lab")
    for h, ip in NODES.items():
        cks_node(h, ip)
    for h in NODES:
        try:
            wait(lambda: nx(h, "systemctl is-active containerd ssh").returncode == 0, 90, h)
        except LabError as e:
            r = d("logs", "--tail", "12", f"lab-{h}", check=False)
            raise LabError(f"{e}: {(r.stdout + r.stderr)[-900:]}")
        # the network is closed and has no way out, but the node programs expect a default route
        nx(h, f"ip route show default | grep -q . || ip route add default via {GW}")


REG = "registry.edutime.local"
IMDS_IP = "172.30.0.30"
IMDS = "public.ecr.aws/aws-ec2/amazon-ec2-metadata-mock:v1.13.0"


def cks_side():
    """the private registry (own certificate, login) and the metadata service of the cloud"""
    c = f"{DATA}/cks/run/registry"
    d("run", "-d", "--name", "lab-registry", "--network", "lab", "--ip", "172.30.0.20", "--network-alias", REG, "-v", f"{c}:/var/lib/registry", "-e", "OTEL_TRACES_EXPORTER=none",
      *sum([["-e", f"REGISTRY_{k}"] for k in ("HTTP_ADDR=:443", "HTTP_TLS_CERTIFICATE=/var/lib/registry/tls.crt", "HTTP_TLS_KEY=/var/lib/registry/tls.key", "AUTH=htpasswd", "AUTH_HTPASSWD_REALM=edutime", "AUTH_HTPASSWD_PATH=/var/lib/registry/htpasswd")], []), "registry:3")
    d("run", "-d", "--name", "lab-imds", "--network", "lab", "--ip", IMDS_IP, "--sysctl", "net.ipv4.ip_unprivileged_port_start=0", "-e", "AEMM_SERVER_PORT=80", "-e", "AEMM_SERVER_HOSTNAME=0.0.0.0", IMDS)
    # the network of the lab drops addresses that are not its own, so the nodes send the metadata address to that container.
    # The network rules of a Pod still see 169.254.169.254: Cilium looks at the packet before the node changes it
    for h in NODES:
        nx(h, f"for c in OUTPUT PREROUTING; do iptables -t nat -A $c -d {META}/32 -p tcp --dport 80 -j DNAT --to-destination {IMDS_IP}:80 || exit 1; done", check=True)
    try:
        wait(lambda: nx("node1", f"curl -sf -o /dev/null -m 3 http://{META}/latest/meta-data/").returncode == 0, 40, "metadata")
    except LabError as e:
        r = d("logs", "--tail", "12", "lab-imds", check=False)
        raise LabError(f"{e}: {(nx('node1', f'curl -sv -m 3 http://{IMDS_IP}/latest/meta-data/ 2>&1 | tail -6').stdout + r.stdout + r.stderr)[-900:]}")
    with open(f"{c}/ca.crt") as f:
        ca = f.read()
    for h in NODES:
        d("exec", "-i", f"lab-{h}", "bash", "-c", f"mkdir -p /etc/containerd/certs.d/{REG}; cat > /etc/containerd/certs.d/{REG}/ca.crt; printf 'server = \"https://{REG}\"\\n[host.\"https://{REG}\"]\\n  ca = \"/etc/containerd/certs.d/{REG}/ca.crt\"\\n' > /etc/containerd/certs.d/{REG}/hosts.toml", inp=ca)
    return ca


def cks(cname, lesson):
    subprocess.run(["rm", "-rf", f"{DATA}/cks/run"], check=True)
    subprocess.run(["cp", "-a", "--reflink=auto", f"{DATA}/cks/golden", f"{DATA}/cks/run"], check=True)
    since = int(time.time())
    cks_up()
    ca = cks_side()
    term(cname, lesson, "--hostname", "terminal", "--network", "lab", "--ip", "172.30.0.10")
    d("exec", "-i", cname, "bash", "-c", "cat > /etc/pki/ca-trust/source/anchors/edutime.crt; update-ca-trust", inp=ca)
    x(cname, "ssh-keygen -q -t ed25519 -N '' -f /root/.ssh/id_ed25519")
    key = x(cname, "cat /root/.ssh/id_ed25519.pub").stdout.strip()
    for h in NODES:
        d("exec", "-i", f"lab-{h}", "bash", "-c", "umask 077; mkdir -p /root/.ssh; cat > /root/.ssh/authorized_keys", inp=key + "\n")
    d("exec", "-i", cname, "bash", "-c", "umask 077; cat > /root/.kube/config", inp=nx("cp1", "cat /etc/kubernetes/admin.conf").stdout)
    # the saved state says "ready" for the Pods of the last start: count only containers that run now
    ok = ("[ $(kubectl get nodes --no-headers 2>/dev/null | grep -c ' Ready') = 2 ] && [ $(kubectl -n kube-system get pods -o json | jq '[.items[]|select(.metadata.labels[\"k8s-app\"]==\"cilium\" or .metadata.labels[\"k8s-app\"]==\"kube-dns\")"
          "|select(.status.containerStatuses[0].ready and (.status.containerStatuses[0].state.running.startedAt|fromdateiso8601)>=" + str(since) + ")]|length') -ge 3 ]")
    wait(lambda: x(cname, ok).returncode == 0, 240, "Kubernetes")


def cks_bake():
    """once, while the machine is built: kubeadm cluster with Cilium, then its clean state is kept"""
    os.environ["LAB_ONLINE"] = "1"
    clear()
    shutil.rmtree(f"{DATA}/cks", ignore_errors=True)
    for h in NODES:
        for s in ("kubernetes/manifests", "kubelet", "etcd"):
            os.makedirs(f"{DATA}/cks/run/{h}/{s}")
    c = f"{DATA}/cks/run/registry"
    os.makedirs(c)
    subprocess.run(["bash", "-ec", f"""cd {c}; openssl req -x509 -newkey rsa:2048 -nodes -days 3650 -subj '/CN=EduTime Registry CA' -keyout ca.key -out ca.crt; openssl req -newkey rsa:2048 -nodes -subj '/CN={REG}' -keyout tls.key -out r
openssl x509 -req -in r -CA ca.crt -CAkey ca.key -CAcreateserial -days 3650 -extfile <(echo 'subjectAltName=DNS:{REG}') -out tls.crt; rm -f r ca.key ca.srl; chmod 644 tls.key"""], check=True, stderr=subprocess.DEVNULL)
    shutil.copy("registry.htpasswd", f"{c}/htpasswd")
    cks_up()
    for h in NODES:
        for tar in sorted(glob.glob("cks-images*.tar")):
            with open(tar, "rb") as f:
                subprocess.run(["docker", "exec", "-i", f"lab-{h}", "ctr", "-n", "k8s.io", "images", "import", "-"], stdin=f, check=True, stdout=subprocess.DEVNULL)
    cks_side()
    time.sleep(3)
    for src, dst in (("nginx:1.28.0-alpine", "web:1.28.0"), ("nginx:1.29.0-alpine", "web:1.29.0"), ("alpine:3.20.0", "alet:3.20.0"), ("alpine:3.25.1", "alet:3.25.1")):
        nx("cp1", f"ctr -n k8s.io images tag docker.io/library/{src} {REG}/{dst} && ctr -n k8s.io images push --platform linux/$(dpkg --print-architecture) --hosts-dir /etc/containerd/certs.d -u edutime:Reyestr2027 {REG}/{dst} >/dev/null && ctr -n k8s.io images rm {REG}/{dst}", 120, True)
    d("exec", "-i", "lab-cp1", "sh", "-c", "cat > /root/kubeadm.yaml", inp=open("cks-kubeadm.yaml").read())
    print(nx("cp1", "kubeadm init --config /root/kubeadm.yaml --skip-phases=preflight 2>&1 | tail -15; exit ${PIPESTATUS[0]}", 400, True).stdout)
    join = nx("cp1", "kubeadm token create --print-join-command 2>/dev/null", check=True).stdout.strip()
    print(nx("node1", f"{join} --skip-phases=preflight 2>&1 | tail -4; exit ${{PIPESTATUS[0]}}", 200, True).stdout)
    term("bake", "bake", "--network", "lab")
    d("exec", "-i", "bake", "bash", "-c", "umask 077; cat > /root/.kube/config", inp=nx("cp1", "cat /etc/kubernetes/admin.conf").stdout)
    r = x("bake", "cilium install --version 1.20.6 --set image.useDigest=false,operator.image.useDigest=false,operator.replicas=1,envoy.enabled=false,l7Proxy=false,hubble.enabled=false,ipam.mode=kubernetes,devices=eth0 && "
          "cilium status --wait --wait-duration 5m >/dev/null && kubectl -n kube-system rollout status deploy/coredns --timeout=180s && kubectl label node node1 node-role.kubernetes.io/worker= && kubectl get pods -A -o wide", 700)
    print(r.stdout[-3000:], r.stderr[-1500:])
    if r.returncode:
        print(nx("cp1", "crictl ps -a | head -20; journalctl -u kubelet -n 20 --no-pager | cut -c1-300").stdout)
        raise LabError("cilium")
    for h in ("node1", "cp1"):
        nx(h, "rm -f /root/kubeadm.yaml; systemctl stop kubelet; crictl ps -q | xargs -r crictl stop -t 20 >/dev/null; sync", 200)
        d("stop", "-t", "20", f"lab-{h}", t=60)
    os.rename(f"{DATA}/cks/run", f"{DATA}/cks/golden")
    os.makedirs(f"{DATA}/cks/run")
    clear()


def ensure(cname, lesson):
    lesson = str(lesson).lower()
    if current(cname) == lesson:
        return cname
    with LOCK:
        if current(cname) == lesson:
            return cname
        les = json.load(open(LESSONS)).get(lesson)
        if les is None:
            raise LabError(f"{lesson}: belə dərs yoxdur")
        t0 = time.time()
        clear()
        {"terraform": terraform, "ansible": ansible, "istio": istio, "ckslab": cks}[lesson.rsplit("-", 1)[0]](cname, lesson)
        r = x(cname, "cd /root\n" + les["setup"], t=420)
        if r.returncode:
            raise LabError("Dərs hazırlanmadı: " + (r.stderr or r.stdout).strip()[-300:])
        x(cname, "touch /run/.lab-ready")
        print(f"[devops] {lesson} hazır, {time.time() - t0:.0f}s", flush=True)
    return cname


def remove():
    with LOCK:
        clear()


if __name__ == "__main__":
    if sys.argv[1:] == ["bake"]:
        cks_bake() if os.environ.get("EDU_TRACK") == "ckslab" else istio_bake()
    else:
        ensure("exam-task-student", sys.argv[1])
