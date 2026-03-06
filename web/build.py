"""
Pre-build script for PlatformIO.
Compresses web/index.html -> data/index.html.gz for LittleFS upload.
"""
import gzip
import os
import shutil

Import("env")  # PlatformIO

def build_web(source, target, env):
    web_dir = os.path.join(env.get("PROJECT_DIR", "."), "web")
    data_dir = os.path.join(env.get("PROJECT_DIR", "."), "data")

    src = os.path.join(web_dir, "index.html")
    dst = os.path.join(data_dir, "index.html.gz")

    if not os.path.exists(src):
        print(f"[WebBuild] WARNING: {src} not found, skipping")
        return

    os.makedirs(data_dir, exist_ok=True)

    # Check if rebuild needed
    if os.path.exists(dst):
        src_mtime = os.path.getmtime(src)
        dst_mtime = os.path.getmtime(dst)
        if dst_mtime >= src_mtime:
            print("[WebBuild] index.html.gz is up to date")
            return

    with open(src, "rb") as f_in:
        content = f_in.read()

    with gzip.open(dst, "wb", compresslevel=9) as f_out:
        f_out.write(content)

    src_size = len(content)
    dst_size = os.path.getsize(dst)
    ratio = (1 - dst_size / src_size) * 100 if src_size > 0 else 0

    print(f"[WebBuild] {src_size:,} bytes -> {dst_size:,} bytes ({ratio:.1f}% compression)")

# Run before build
env.AddPreAction("buildprog", build_web)
