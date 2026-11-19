#!/usr/bin/env python3
"""Saved links — the share-sheet intake routes.

The share extension opens `dayly://save-link?text=…` (a link) or
`dayly://save-file` (photos and files). These cases open the same URLs the
extension does, so they exercise everything after the extension: the add-on
gate, the hand-off to the save sheet, and what the sheet makes of the text.

BUG this guards: Google Maps shares "Galle Fort⏎https://maps.app.goo.gl/…".
The newline was lost when the text went through `<Redirect>` as a route
param, and the sheet said "There was no link in what was shared" — for the
most common way a place is shared. The text now travels in
`features/links/logic/pendingShare.ts`.
"""
import os
import subprocess
import sys
import time
import urllib.parse

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import harness  # noqa: E402
from harness import *  # noqa: E402,F403


def _open(url, wait=5):
    subprocess.run(["xcrun", "simctl", "openurl", harness.UDID, url], check=False)
    time.sleep(wait)
    invalidate_source()  # noqa: F405


def _past_gate():
    """From the share chooser, pick "Save to a collection" — accepting the
    "Turn on Collections?" question if the add-on is off."""
    tap("Save to a collection", partial=True, required=True)  # noqa: F405
    time.sleep(1.5)
    try:
        req("POST", f"/session/{sid()}/alert/accept")  # noqa: F405
    except Exception:
        pass  # no alert: the add-on was already on
    time.sleep(3)
    invalidate_source()  # noqa: F405


def test_maps_share_keeps_place_and_link(check):
    relaunch()  # noqa: F405 — a clean stack: earlier shares leave hidden choosers behind
    mark = now_ms()  # noqa: F405
    text = "Galle Fort\nhttps://maps.app.goo.gl/AbCdEfGh"
    _open("dayly://save-link?text=" + urllib.parse.quote(text, safe=""))
    check.on_screen("Shared to Dayly", "the share chooser opened")
    check.on_screen("Plan a trip to", "a Maps share offers to plan a trip there")
    _past_gate()
    check.on_screen("Save a link", "the save sheet opened")
    check.not_on_screen("There was no link", "the link survived the newline")
    # A field's value is not screen text; "Places" is the source line the
    # preview shows only once the text was parsed as a Maps link.
    check.on_screen("Places", "the shared link was read as a Maps place")
    check.on_screen("Galle Fort", "the words shared with it became the title")
    check.no_errors(mark)
    if exists("Close", partial=False):  # noqa: F405
        tap("Close")  # noqa: F405


def test_empty_file_share_explains_itself(check):
    """A file share whose files never arrived says so, rather than a blank sheet."""
    mark = now_ms()  # noqa: F405
    _open("dayly://save-file?count=1&skipped=0")
    check.on_screen("Nothing to save", "an empty share is explained")
    check.no_errors(mark)


CASES = [
    ("links-maps-share", test_maps_share_keeps_place_and_link),
    ("links-empty-file-share", test_empty_file_share_explains_itself),
]
