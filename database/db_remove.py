#!/usr/bin/env python3
"""
Nexora Safeguarded Database Deletion Wrapper
Delegates directly to `scripts/db-delete.ts` so all 12 safeguards (production lock,
Super Admin credential check, mandatory verified backup, exact DB confirmation, audit logging)
are strictly enforced across every entrypoint.
"""

import os
import shutil
import subprocess
import sys


def run_remove() -> int:
    root_dir = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
    npx_bin = shutil.which("npx")
    if not npx_bin:
        print("[ERROR] Node.js / npx not found. Run: npm run db:delete")
        return 1

    print("[db_remove.py] Delegating to safeguarded NEXORA database deletion CLI (scripts/db-delete.ts)...")
    result = subprocess.run(
        [npx_bin, "tsx", "scripts/db-delete.ts", *sys.argv[1:]],
        cwd=root_dir,
    )
    return result.returncode


if __name__ == "__main__":
    sys.exit(run_remove())
