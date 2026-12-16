#!/usr/bin/env python3
"""
Nexora Database Initialization Wrapper
Delegates directly to the canonical Node/TypeScript PostgreSQL single-source-of-truth
initializer (`scripts/db-init.ts`) so there is never schema drift between scripts.
"""

import os
import shutil
import subprocess
import sys


def run_init() -> int:
    root_dir = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
    npx_bin = shutil.which("npx")
    if not npx_bin:
        print("[ERROR] Node.js / npx not found. Run: npm run db:init")
        return 1

    print("[db_init.py] Delegating to canonical NEXORA PostgreSQL initializer (scripts/db-init.ts)...")
    result = subprocess.run(
        [npx_bin, "tsx", "scripts/db-init.ts", *sys.argv[1:]],
        cwd=root_dir,
    )
    return result.returncode


if __name__ == "__main__":
    sys.exit(run_init())
