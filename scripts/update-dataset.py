#!/usr/bin/env python3
"""Do CLAUDE.md's Step 6 bookkeeping in one command, after an entry is added
to or removed from docs/data/jobs.json.

It sets the values that restate jobs.json elsewhere, so nobody edits them by
hand:

    jobs.json    meta.totalEntries   the number of entries
                 meta.lastUpdated    today, or --date
    sitemap.xml  the home page's <lastmod>                = meta.lastUpdated
    llms.txt     "As of DATE, the dataset includes N entries."
                 the citation line's "updated DATE."      = meta.lastUpdated

Then it runs the generators and the validator, in this order:

    jd-insights/refresh.py      stats.md, quotes.md
    scripts/build-home.py       index.html's cards, roles, count and dates
    scripts/build-findings.py   findings pages, sitemap/llms.txt findings parts
    scripts/check-jobs-json.py  structure check

Writing the entry itself, archiving its source to jd-source/, and the quote
and title checks are still done by hand. See Step 6.

    python3 scripts/update-dataset.py                    # lastUpdated = today
    python3 scripts/update-dataset.py --date 2026-12-13  # a specific date
    python3 scripts/update-dataset.py --check            # exit 1 if any of
                                                         # the values above
                                                         # disagree with jobs.json

--check writes nothing and never looks at today's date, so CI can run it.
"""

import json
import os
import re
import subprocess
import sys
from datetime import date

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
JOBS = os.path.join(ROOT, "docs", "data", "jobs.json")
SITEMAP = os.path.join(ROOT, "docs", "sitemap.xml")
LLMS = os.path.join(ROOT, "docs", "llms.txt")

# Each pattern must match exactly once in its file. Group 1 and the last group
# are kept; what sits between them is the value this script owns.
TOTAL_RE = re.compile(r'("totalEntries":\s*)\d+')
UPDATED_RE = re.compile(r'("lastUpdated":\s*")[^"]*(")')
SITEMAP_RE = re.compile(r"(<loc>https://signals\.bertino\.co/</loc>\s*<lastmod>)[^<]*(</lastmod>)")
LLMS_ASOF_RE = re.compile(r"(As of )\S+(, the dataset includes )\d+( entries\.)")
LLMS_CITE_RE = re.compile(r'(signals\.bertino\.co, updated )\S+(\.)')

GENERATORS = [
    ["jd-insights/refresh.py"],
    ["scripts/build-home.py"],
    ["scripts/build-findings.py"],
    ["scripts/check-jobs-json.py"],
]


class SyncError(Exception):
    pass


def read(path):
    with open(path, encoding="utf-8") as f:
        return f.read()


def write(path, text):
    with open(path, "w", encoding="utf-8") as f:
        f.write(text)


def sub_once(pattern, repl, text, where):
    """Replace pattern's single match. Zero or several matches mean the file
    changed shape, and guessing which one to edit would be worse than
    stopping."""
    new, n = pattern.subn(repl, text)
    if n != 1:
        raise SyncError(f"{where}: expected 1 match for {pattern.pattern!r}, found {n}")
    return new


def find_once(pattern, text, where):
    matches = list(pattern.finditer(text))
    if len(matches) != 1:
        raise SyncError(f"{where}: expected 1 match for {pattern.pattern!r}, found {len(matches)}")
    return matches[0]


def check():
    data = json.loads(read(JOBS))
    n = len(data["entries"])
    updated = data["meta"]["lastUpdated"]
    problems = []

    if data["meta"].get("totalEntries") != n:
        problems.append(f"jobs.json meta.totalEntries is {data['meta'].get('totalEntries')}, entries has {n}")

    lastmod = find_once(SITEMAP_RE, read(SITEMAP), "sitemap.xml").group(0)
    if f"<lastmod>{updated}</lastmod>" not in lastmod:
        problems.append(f"sitemap.xml home <lastmod> is not {updated}")

    llms = read(LLMS)
    asof = find_once(LLMS_ASOF_RE, llms, "llms.txt").group(0)
    if asof != f"As of {updated}, the dataset includes {n} entries.":
        problems.append(f'llms.txt says "{asof}", expected {updated} and {n} entries')
    cite = find_once(LLMS_CITE_RE, llms, "llms.txt").group(0)
    if cite != f"signals.bertino.co, updated {updated}.":
        problems.append(f'llms.txt citation says "{cite}", expected {updated}')

    if problems:
        for p in problems:
            print(f"STALE: {p}")
        print("Run: python3 scripts/update-dataset.py --date " + updated)
        return 1
    print(f"OK: jobs.json meta, sitemap.xml and llms.txt agree ({n} entries, {updated})")
    return 0


def sync(updated):
    raw = read(JOBS)
    n = len(json.loads(raw)["entries"])

    raw = sub_once(TOTAL_RE, rf"\g<1>{n}", raw, "jobs.json")
    raw = sub_once(UPDATED_RE, rf"\g<1>{updated}\g<2>", raw, "jobs.json")
    json.loads(raw)  # never write a jobs.json that doesn't parse
    write(JOBS, raw)

    write(SITEMAP, sub_once(SITEMAP_RE, rf"\g<1>{updated}\g<2>", read(SITEMAP), "sitemap.xml"))

    llms = read(LLMS)
    llms = sub_once(LLMS_ASOF_RE, rf"\g<1>{updated}\g<2>{n}\g<3>", llms, "llms.txt")
    llms = sub_once(LLMS_CITE_RE, rf"\g<1>{updated}\g<2>", llms, "llms.txt")
    write(LLMS, llms)

    print(f"Set {n} entries, last updated {updated}, in jobs.json, sitemap.xml and llms.txt")

    for cmd in GENERATORS:
        print(f"\n$ python3 {' '.join(cmd)}")
        result = subprocess.run([sys.executable, *cmd], cwd=ROOT)
        if result.returncode != 0:
            print(f"\nFAILED: {' '.join(cmd)} exited {result.returncode}. Fix it and rerun this script.")
            return result.returncode
    return check()


def main(argv):
    if "--check" in argv:
        return check()
    updated = date.today().isoformat()
    if "--date" in argv:
        i = argv.index("--date")
        if i + 1 >= len(argv):
            raise SyncError("--date needs a value, YYYY-MM-DD")
        try:
            updated = date.fromisoformat(argv[i + 1]).isoformat()
        except ValueError:
            raise SyncError(f"--date {argv[i + 1]!r} is not a date in YYYY-MM-DD form")
    return sync(updated)


if __name__ == "__main__":
    try:
        sys.exit(main(sys.argv[1:]))
    except SyncError as e:
        print(f"ERROR: {e}")
        sys.exit(1)
