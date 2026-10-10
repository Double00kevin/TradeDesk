"""Copy named existing public wheel artifacts offline; never invoke pip/uv or V2.

An independent bundle, not a virtual-environment or repository copy. Original
package bytes and licenses stay intact. Refuses replacement of an existing bundle.
"""
import argparse
import hashlib
import json
from pathlib import Path
import re
import shutil

ROOT = Path(__file__).resolve().parents[2]
PACKAGES = {
    "async-rithmic": ("1.6.2", "1.6.2-py3-none-any"),
    "pattern-kit": ("2.0.0", "2.0.0-py3-none-any"),
    "websockets": ("14.2", "14.2-cp312-cp312-win_amd64"),
    "protobuf": ("4.25.9", "4.25.9-cp310-abi3-win_amd64"),
    "pytz": ("2026.4", "2026.4-py2.py3-none-any"),
    "tzlocal": ("5.4.4", "5.4.4-py3-none-any"),
    "tzdata": ("2026.4", "2026.4-py2.py3-none-any"),
}


def build(cache: Path, output: Path):
    cache = cache.resolve(strict=True)
    output = output.resolve()
    if not output.is_relative_to(ROOT / "runtime/rithmic-protocol"):
        raise ValueError("Output must stay in this repository's dedicated runtime")
    if output.exists():
        raise ValueError("Bundle already exists; no overwrite or deletion")
    sources = []
    for name, (version, wheel) in PACKAGES.items():
        pointer = cache / "wheels-v6/pypi" / name / wheel
        reference = pointer.read_text(encoding="ascii")
        if not re.fullmatch(r"archive-v0/[A-Za-z0-9_-]+", reference):
            raise ValueError("Unexpected public wheel cache pointer")
        source = (cache / reference).resolve(strict=True)
        if not source.is_relative_to(cache / "archive-v0"):
            raise ValueError("Cache artifact outside archive root")
        infos = list(source.glob("*.dist-info"))
        if len(infos) != 1:
            raise ValueError("Ambiguous wheel metadata")
        metadata = (infos[0] / "METADATA").read_text(encoding="utf-8")
        if not re.search(r"^Version: " + re.escape(version) + r"$", metadata, re.M):
            raise ValueError("Wrong cached package version")
        sources.append((name, version, source))
    # This is the SDK's public trust anchor, never a client/private key.
    cert = (sources[0][2] / "async_rithmic/certificates/rithmic_ssl_cert_auth_params").read_bytes()
    if b"PRIVATE KEY" in cert or cert.count(b"-----BEGIN CERTIFICATE-----") != 1:
        raise ValueError("Unexpected SDK certificate artifact")
    output.mkdir(parents=True, exist_ok=False)
    manifest = {"scope": "offline copied public distributions; no install/download or credentials", "packages": [], "files": {}}
    for name, version, source in sources:
        count = 0
        for path in sorted(source.rglob("*")):
            if not path.is_file() or "__pycache__" in path.parts or path.suffix == ".pyc":
                continue
            relative = path.relative_to(source)
            if not path.resolve().is_relative_to(source) or re.search(r"(^|/)\.env|credentials|private[_-]?key|\.log$", relative.as_posix(), re.I):
                raise ValueError("Unexpected file in public distribution; withheld")
            target = output / relative
            if target.exists():
                raise ValueError("Distribution file collision")
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(path, target)  # New independent file, not a shared hard link.
            digest = hashlib.sha256(path.read_bytes()).hexdigest()
            if hashlib.sha256(target.read_bytes()).hexdigest() != digest:
                raise ValueError("Copied artifact hash mismatch")
            manifest["files"][relative.as_posix()] = digest
            count += 1
        manifest["packages"].append({"name": name, "version": version, "source": str(source), "files": count})
    (output / "bundle-manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    print("Offline bundle verified: " + str(len(manifest["files"])) + " files; seven existing cached distributions; no installation.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cache", type=Path, required=True, help="Existing local uv public wheel cache; no downloads")
    parser.add_argument("--output", type=Path, default=ROOT / "runtime/rithmic-protocol/bundle")
    args = parser.parse_args()
    build(args.cache, args.output)
