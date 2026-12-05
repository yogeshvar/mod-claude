"""Print agent-hub jobs as JSON for the hub-jobs pane.

Reads ~/.hub/jobs/<id>/{meta.json,out.log} and asks git what each job's branch
actually holds, because the hub's own exit code and `commit` field don't say
whether a job did anything.
"""
import json
import os
import subprocess
import sys
import time
try:
    import tomllib
except ImportError:  # python < 3.11
    tomllib = None
from datetime import datetime
from pathlib import Path

JOBS = Path.home() / ".hub" / "jobs"
LIMIT = int(sys.argv[1]) if len(sys.argv) > 1 else 12
BLOCKED_MARK = "permission required"


def git(*args, cwd):
    try:
        r = subprocess.run(["git", *args], cwd=cwd, capture_output=True, text=True, timeout=5)
        return r.stdout.strip() if r.returncode == 0 else None
    except Exception:
        return None


def ts(value):
    if value in (None, ""):
        return None
    if isinstance(value, (int, float)):
        return float(value)
    try:
        return datetime.fromisoformat(str(value).replace("Z", "+00:00")).timestamp()
    except ValueError:
        return None


def tail(path, size=16384):
    try:
        with open(path, "rb") as f:
            f.seek(0, os.SEEK_END)
            end = f.tell()
            f.seek(max(0, end - size))
            return f.read().decode("utf-8", "replace")
    except OSError:
        return ""


def job(d):
    meta = json.loads((d / "meta.json").read_text())
    out = tail(d / "out.log")
    lines = [l.strip() for l in out.splitlines() if l.strip() and not l.startswith("[hub] $")]
    log = [l.split(BLOCKED_MARK)[0].strip() for l in lines[-8:]]
    log = [l for l in log if l]
    last = lines[-1] if lines else ""
    last = last.split(BLOCKED_MARK)[0].strip() or last
    blocked = None
    i = out.rfind(BLOCKED_MARK)
    if i >= 0:
        blocked = out[i:].splitlines()[0][len(BLOCKED_MARK):].strip(" :")
        blocked = blocked.replace(", as a headless run cannot ask for approval", "")

    repo, branch, cwd = meta.get("repo"), meta.get("branch"), meta.get("cwd")
    commits = files = dirty = None
    if repo and branch and Path(repo).is_dir():
        base = git("merge-base", "HEAD", branch, cwd=repo)
        if base:
            commits = int(git("rev-list", "--count", f"{base}..{branch}", cwd=repo) or 0)
            stat = git("diff", "--name-only", f"{base}...{branch}", cwd=repo)
            files = len(stat.splitlines()) if stat else 0
    if cwd and Path(cwd).is_dir():
        st = git("status", "--porcelain", cwd=cwd)
        dirty = len(st.splitlines()) if st else 0

    started = ts(meta.get("started")) or ts(meta.get("created"))
    finished = ts(meta.get("finished"))
    state = meta.get("state") or "?"
    if state in ("running", "queued"):
        verdict = state
    elif meta.get("error") or (meta.get("exit_code") not in (0, None)):
        verdict = "failed"
    elif blocked:
        verdict = "blocked"
    elif commits:
        verdict = "committed"
    elif dirty:
        verdict = "uncommitted"
    elif repo:
        verdict = "no-changes"
    else:
        verdict = "done"

    task = " ".join((meta.get("task") or "").split())
    return {
        "id": meta.get("id", d.name),
        "agent": meta.get("agent", "?"),
        "state": state,
        "verdict": verdict,
        "task": task[:160],
        "repo": Path(repo).name if repo else "",
        "branch": branch or "",
        "started": started,
        "finished": finished,
        "last": last[:300],
        "log": [l[:400] for l in log],
        "worktree": cwd or "",
        "blocked": blocked,
        "commits": commits,
        "files": files,
        "dirty": dirty,
        "error": meta.get("error"),
        "exitCode": meta.get("exit_code"),
    }


def agents():
    conf = Path.home() / ".config" / "agent-hub" / "agents.toml"
    if tomllib is None or not conf.is_file():
        return []
    try:
        data = tomllib.loads(conf.read_text())
    except Exception:
        return []
    out = []
    for name, a in (data.get("agents") or {}).items():
        out.append({"name": name, "maxParallel": int(a.get("max_parallel", 1))})
    return out


def main():
    rows = []
    if JOBS.is_dir():
        dirs = sorted((p for p in JOBS.iterdir() if (p / "meta.json").is_file()), key=lambda p: p.name, reverse=True)
        for d in dirs[:LIMIT]:
            try:
                rows.append(job(d))
            except Exception as e:  # one bad job must not blank the pane
                rows.append({"id": d.name, "agent": "?", "state": "?", "verdict": "failed", "error": f"unreadable: {e}"})
    print(json.dumps({"now": time.time(), "jobs": rows, "agents": agents()}))


main()
