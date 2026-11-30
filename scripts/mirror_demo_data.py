"""Download the published demo files and verify their compressed bytes."""

import argparse
from concurrent.futures import ThreadPoolExecutor
import hashlib
from http.client import HTTPException
import json
from pathlib import Path
import time
from urllib.parse import quote
from urllib.request import Request, urlopen


def mirror_file(base, directory, name, expected):
    path = Path(name)
    if path.is_absolute() or ".." in path.parts:
        raise ValueError(f"Invalid asset path: {name}")
    target = directory / path
    if target.is_file() and hashlib.sha256(target.read_bytes()).hexdigest() == expected:
        return
    url = base.rstrip("/") + "/" + quote(name)
    request = Request(url, headers={"User-Agent": "CIO-RainCast demo data mirror"})
    for attempt in range(4):
        try:
            with urlopen(request, timeout=40) as response:
                blob = response.read()
            if hashlib.sha256(blob).hexdigest() != expected:
                raise ValueError("SHA-256 mismatch")
            target.parent.mkdir(parents=True, exist_ok=True)
            temp = target.with_suffix(target.suffix + ".part")
            temp.write_bytes(blob)
            temp.replace(target)
            return
        except (OSError, HTTPException, ValueError) as error:
            if attempt == 3:
                raise RuntimeError(f"Could not mirror {name}: {error}") from error
            time.sleep(2 ** attempt)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("manifest", type=Path)
    parser.add_argument("directory", type=Path)
    args = parser.parse_args()
    manifest = json.loads(args.manifest.read_text(encoding="utf-8"))
    hashes = manifest["remoteSha256"]
    upstream = manifest.get("remoteFallbackBase") or manifest["remoteBase"]
    if not hashes:
        raise ValueError("The demo manifest must contain remote asset hashes")
    with ThreadPoolExecutor(max_workers=12) as pool:
        tasks = (pool.submit(mirror_file, upstream, args.directory, name, expected)
                 for name, expected in hashes.items())
        # Submit all files before waiting so independent loads run in parallel.
        for index, task in enumerate(list(tasks), start=1):
            task.result()
            if index % 100 == 0 or index == len(hashes):
                print(f"Verified {index}/{len(hashes)} files", flush=True)


if __name__ == "__main__":
    main()
