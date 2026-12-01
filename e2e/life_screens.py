#!/usr/bin/env python3
"""Open each life-simulation person's database in the real app and screenshot
every main screen, month by month.

    LIFE_DIR=<dir with <person>-2026-11.db> python3 e2e/life_screens.py [person ...]

The databases come from `src/__tests__/lifeSimulation.integration.test.ts`
(run it with LIFE_EXPORT=<dir>). Each is made safe for a signed-in simulator
first: auto-backup and device sync are switched OFF, so a test person's money
can never reach the real Drive folder.

Screenshots land in e2e/artifacts/life/<person>/.
"""
import os
import shutil
import sqlite3
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import harness  # noqa: E402
from harness import start_session, stop_session, restore_db, tap, swipe, screen_text, screenshot, SNAPSHOTS  # noqa: E402

PEOPLE = ["lahiru", "kasun", "nadeesha", "ravi", "sumana"]
TERMS_VERSION = 14
TABS = ["List", "Accounts", "Loans"]


def prepare(person, life_dir):
    src = os.path.join(life_dir, f"{person}-2026-11.db")
    os.makedirs(SNAPSHOTS, exist_ok=True)
    name = f"life-{person}"
    dst = os.path.join(SNAPSHOTS, f"{name}.db")
    for suffix in ("", "-wal", "-shm"):
        if os.path.exists(dst + suffix):
            os.remove(dst + suffix)
    shutil.copy(src, dst)
    db = sqlite3.connect(dst)
    now = int(time.time() * 1000)
    for key, value in [
        ("onboarded", "true"),
        ("terms_accepted", f"{TERMS_VERSION}:{now}"),
        ("auto_backup_enabled", "false"),
        ("sync_enabled", "false"),
        ("tour_seen", "true"),
    ]:
        db.execute("INSERT OR REPLACE INTO settings(key, value, updated_at) VALUES (?, ?, ?)", (key, value, now))
    db.commit()
    db.close()
    return name


def shot(person, label):
    folder = os.path.join("life", person)
    os.makedirs(os.path.join(harness.ARTIFACTS, folder), exist_ok=True)
    return screenshot(os.path.join(folder, label))


def walk(person):
    tap("Home", settle=2)
    # The simulator's clock is the real date (December); step back through Nov, Oct, Sep.
    for step in range(4):
        month = ["dec", "nov", "oct", "sep"][step]
        shot(person, f"{month}-1-dashboard")
        swipe("up")
        shot(person, f"{month}-2-dashboard-lower")
        swipe("up")
        shot(person, f"{month}-3-dashboard-bottom")
        swipe("down")
        swipe("down")
        swipe("down")
        if month in ("nov", "oct"):
            for t in TABS:
                tap(t, settle=2)
                shot(person, f"{month}-tab-{t.lower()}")
            tap("Home", settle=2)
        if step < 3:
            tap("Previous month", settle=1.5)
    with open(os.path.join(harness.ARTIFACTS, "life", person, "text.txt"), "w") as f:
        f.write(screen_text(refresh=True))


def main():
    life_dir = os.environ.get("LIFE_DIR")
    if not life_dir:
        sys.exit("LIFE_DIR is required")
    people = sys.argv[1:] or PEOPLE
    start_session()
    try:
        for person in people:
            name = prepare(person, life_dir)
            restore_db(name, wait=12)
            walk(person)
            print(f"{person}: done")
    finally:
        stop_session()


if __name__ == "__main__":
    main()
