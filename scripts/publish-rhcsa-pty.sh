#!/usr/bin/env bash
set -euo pipefail

: "${R2_ENDPOINT:?R2 endpoint missing}"
: "${R2_ACCESS_KEY:?R2 access key missing}"
: "${R2_SECRET_KEY:?R2 secret key missing}"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
WORK_DIR="$(mktemp -d)"
trap 'rm -rf "$WORK_DIR"' EXIT
WHEEL='websockets-15.0.1-py3-none-any.whl'
export RHCSA_WORK_DIR="$WORK_DIR"
cp -a "$SCRIPT_DIR/../security-rpms" "$WORK_DIR/security-rpms"
cp "$SCRIPT_DIR/install-rhcsa-security-tools.sh" "$SCRIPT_DIR/rhcsa-firewalld-service.sh" "$WORK_DIR/"
cp "$SCRIPT_DIR/rhcsa-zshrc" "$WORK_DIR/"
curl --fail --location --retry 3 'https://github.com/romkatv/powerlevel10k/archive/35833ea15f14b71dbcebc7e54c104d8d56ca5268.tar.gz' -o "$WORK_DIR/powerlevel10k.tar.gz"
printf '%s  %s\n' 'c1316f3b812baa45c0f28feef8856f3e68f5f3d174c4d7253094761926208a64' "$WORK_DIR/powerlevel10k.tar.gz" | sha256sum -c -
python3 - <<'PY'
import os
from pathlib import Path
import boto3
work = Path(os.environ['RHCSA_WORK_DIR'])
client = boto3.client('s3', endpoint_url=os.environ['R2_ENDPOINT'], aws_access_key_id=os.environ['R2_ACCESS_KEY'], aws_secret_access_key=os.environ['R2_SECRET_KEY'], region_name='auto')
bucket = os.environ.get('R2_BUCKET', 'edutime')
key = 'labs/exam-tasks-rhcsa.qcow2.zst'
before = client.head_object(Bucket=bucket, Key=key)
client.download_file(bucket, key, str(work / 'source.zst'))
after = client.head_object(Bucket=bucket, Key=key)
if before['ETag'] != after['ETag'] or (work / 'source.zst').stat().st_size != before['ContentLength']:
    raise RuntimeError('RHCSA source changed during download')
(work / 'source.etag').write_text(before['ETag'])
PY
curl --fail --location --retry 3 'https://files.pythonhosted.org/packages/fa/a8/5b41e0da817d64113292ab1f8247140aac61cbf6cfd085d6a0fa77f4984f/websockets-15.0.1-py3-none-any.whl' -o "$WORK_DIR/$WHEEL"
printf '%s  %s\n' 'f7a866fbc1e97b5c617ee4116daaa09b722101d4a3c170c787450ba409f9736f' "$WORK_DIR/$WHEEL" | sha256sum -c -
zstd -d --long=31 "$WORK_DIR/source.zst" -o "$WORK_DIR/source.qcow2"
qemu-img check "$WORK_DIR/source.qcow2"
qemu-img convert -O raw "$WORK_DIR/source.qcow2" "$WORK_DIR/vm.raw"
python3 "$SCRIPT_DIR/patch-rhcsa-image.py" "$WORK_DIR"
qemu-img convert -O qcow2 "$WORK_DIR/vm.raw" "$WORK_DIR/fixed.qcow2"
qemu-img check "$WORK_DIR/fixed.qcow2"
bash "$SCRIPT_DIR/test-rhcsa-security-tools.sh" "$WORK_DIR/fixed.qcow2" "$WORK_DIR/guest-test.log" || { tail -n 80 "$WORK_DIR/guest-test.log"; exit 1; }
qemu-img check "$WORK_DIR/fixed.qcow2"
zstd -T2 -6 "$WORK_DIR/fixed.qcow2" -o "$WORK_DIR/fixed.qcow2.zst"
zstd -t "$WORK_DIR/fixed.qcow2.zst"
export RHCSA_READY_FILE="$WORK_DIR/fixed.qcow2.zst"
python3 - <<'PY'
import hashlib
import os
from pathlib import Path
import boto3
from boto3.s3.transfer import TransferConfig

local = Path(os.environ["RHCSA_READY_FILE"])
with local.open("rb") as f:
    digest = hashlib.file_digest(f, "sha256").hexdigest() if hasattr(hashlib, "file_digest") else None
if digest is None:
    h = hashlib.sha256()
    with local.open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    digest = h.hexdigest()
client = boto3.client("s3", endpoint_url=os.environ["R2_ENDPOINT"],
                      aws_access_key_id=os.environ["R2_ACCESS_KEY"],
                      aws_secret_access_key=os.environ["R2_SECRET_KEY"], region_name="auto")
bucket = os.environ.get("R2_BUCKET", "edutime")
versioned = "labs/exam-tasks-rhcsa-tools-v4.qcow2.zst"
legacy = "labs/exam-tasks-rhcsa.qcow2.zst"
metadata = {"sha256": digest, "pty-version": "15.0.1"}
config = TransferConfig(multipart_threshold=16*1024*1024, multipart_chunksize=16*1024*1024, max_concurrency=4)
source_etag = (Path(os.environ['RHCSA_WORK_DIR']) / 'source.etag').read_text()
for key in (versioned, legacy):
    if key == legacy and client.head_object(Bucket=bucket, Key=legacy)['ETag'] != source_etag:
        raise RuntimeError('RHCSA source was updated concurrently; legacy package preserved')
    client.upload_file(str(local), bucket, key, ExtraArgs={"ContentType": "application/zstd", "CacheControl": "no-cache", "Metadata": metadata}, Config=config)
    result = client.head_object(Bucket=bucket, Key=key)
    if result["ContentLength"] != local.stat().st_size or result["Metadata"].get("sha256") != digest:
        raise RuntimeError(f"Upload verification failed: {key}")
    print(f"Published {key} sha256={digest}")
PY

