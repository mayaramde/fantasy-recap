#!/usr/bin/env python3
"""Fetch ESPN's public NFL headlines for the Week hub's "ESPN on your rosters" module.

Writes data/<season>/news/latest.json: for each article kept, only its id, headline, link,
publish time, byline, the ESPN athlete ids it tags, its lead image URL (ESPN's own photo CDN) and a
tag (Injury, Team news or Feature, below). No article text, ever: the page shows the headline and
photo as a link out to ESPN and nothing more.

An article is kept only if
  - it tags at most MAX_ATHLETES players (a rankings listicle that tags forty is not news about any
    one of them), and at least one of them is on a league roster in the newest capture; and
  - nothing in its headline or description reads as off-field (see OFF_FIELD). When in doubt it's
    dropped: this module is for football, and a courtroom story has no business under a team's name; and
  - it tags no player that an off-field story in the same feed is about (see off_field_players).

Best effort, like the scoreboard fetch: the feed is public and needs no cookies, and any failure
(network, a changed shape, no capture to match against) writes nothing and exits 0, so the build
just goes without the module. The file is never committed (.gitignore), and site/build.py ignores
one more than 36 hours old.

Usage: python3 scripts/fetch_news.py [--season 2026]
"""
import argparse
import json
import re
import sys
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
FEED = "https://site.api.espn.com/apis/site/v2/sports/football/nfl/news?limit=50"
TIMEOUT = 10
MAX_ATHLETES = 4
LINK = re.compile(r"https://www\.espn\.com/[^\s\"'<>]+")
OFF_FIELD = re.compile(
    r"\b(lawsuits?|sue[sd]?|suing|trial|arrest\w*|charged|charges|assault\w*|abus\w+|defamation|divorce\w*"
    r"|investigat\w+|suspen\w+|dui|dwi|domestic|police|jail\w*|prison|court|indict\w*|felony|misdemeanor"
    r"|shooting|die[sd]|dead|death|killed|funeral|gambling|harass\w*|alleg\w+|accus\w+|restraining"
    r"|custody|probation|sentenc\w+|plea|plead(?:s|ed|ing)?|guilty|victim|crash|hospitali[sz]ed|murder\w*|homicide"
    r"|manslaughter|rape\w*|sexual\w*|misconduct|guns?|firearms?|weapons?|stabb\w+|fatal\w*|die|dying"
    r"|pass(?:es|ed) away|mourn\w*|overdos\w+|drugs?|burglar\w*|theft|robb\w+|warrant|detained"
    r"|arraign\w*"
    # Personal life and a player's NFL future: absences, social media, retirement talk. Mostly phrases, so
    # "personal best", "future picks", a "post" route, "away games", a vet's rest day ("excused from
    # practice"), "walk away with the win", "closing in on" and "a new chapter" stay football.
    r"|personal (?:reasons?|matters?|issues?)|family (?:matters?|reasons?|emergency)|bereavement"
    r"|(?:un)?excused (?:for|due|from (?:the )?team)|unexcused|leave[- ]of[- ]absence|mental[- ]health"
    r"|away from (?:the )?(?:team|club|facility|building)|cryptic (?:\w+ )?(?:posts?|messages?|tweets?)"
    r"|instagram|ig (?:posts?|stor(?:y|ies)|live)|social[- ]media|tiktok|twitter|snapchat"
    r"|(?:posted|posting|posts?) (?:on|to) x|delet(?:e|es|ed|ing) (?:\w+ )?(?:posts?|account)"
    r"|(?:un)?retir(?:e|es|ed|ing|ement|ements)|(?:nfl|playing|football) future|(?:his|\w+'s) future"
    r"|future with|hang(?:s|ed|ing)? up (?:his|the) cleats|call(?:s|ed|ing)? it a career|quit(?:s|ting)?"
    r"|clos(?:e|es|ed|ing) (?:a|the|this|one) chapter|chapter closed"
    r"|not expected (?:to be |back )?at (?:the )?(?:team(?:'s)? )?facilit(?:y|ies)"
    r"|(?:step(?:s|ped|ping)?|walk(?:s|ed|ing)?) away from (?:the game|football|the nfl|the team))\b"
    # Injury-report wording for a personal absence; outside the \b group since it starts with "(".
    r"|\(personal\)|\bno[nt][- ]injury[- ]related\b", re.IGNORECASE)


INJURY = re.compile(
    r"\b(injur\w*|questionable|doubtful|ruled out|(?:is|are|was|were|will be|be) out\b|out (?:for|with|until|vs|against)"
    r"|(?:on|to|from) (?:IR|injured reserve)|(?:will|could|may|to) miss|sidelined|week-to-week|day-to-day"
    r"|sprain\w*|strain\w*|torn|fractur\w*|concussion\w*|hamstring|achilles|groin|unlikely (?:to play|vs|against)|limited in practice|\\((?:knee|ankle|leg|foot|hip|back|calf|shoulder|neck|rib|wrist|hand|quad|thigh|elbow|hamstring|groin)\\)"
    r"|(?:\(|\b)(?:knee|ankle|leg|foot|hip|back|calf|shoulder|neck|rib|wrist|hand|finger|toe|quad|thigh|elbow)\)?"
    r" (?:injury|sprain|strain|surgery|issue|soreness))\b", re.IGNORECASE)
IMAGE = re.compile(r"https://a\.espncdn\.com/[^\s\"'<>]+")


def tag_of(article, headline):
    """Injury if the headline talks about availability (named phrases like "ruled out", "questionable" or "knee injury", not bare words like "out" or "miss"), Feature for ESPN's long-form pieces
    (type Story or Media), Team news for everything else. A proposal, not ESPN's own label: ESPN's
    categories carry no injury marker, so this reads the words."""
    if INJURY.search(headline):
        return "Injury"
    return "Team news" if article.get("type") == "HeadlineNews" else "Feature"


def image_of(article):
    """The first story photo that lives on ESPN's own CDN, else None."""
    for img in article.get("images") or []:
        url = img.get("url") if isinstance(img, dict) else None
        if isinstance(url, str) and IMAGE.fullmatch(url):
            return url
    return None


def roster_ids(season):
    """ESPN player ids on any league roster in the newest captured week. Empty if there's no capture."""
    captures = sorted((ROOT / "data" / str(season)).glob("week-*/espn.json"))
    if not captures:
        return set()
    capture = json.loads(captures[-1].read_text())
    return {p["player_id"] for m in capture["matchups"] for s in ("home", "away") for p in m[s]["lineup"]}


def off_field_players(articles):
    """ESPN ids of the players an off-field story in this feed is about. A story about one of them that
    reads as football ("How should fantasy managers handle uncertainty with Bucky Irving?") still exists
    because of the off-field one, so it goes too. Only stories naming at most MAX_ATHLETES distinct players
    count: an off-field roundup that tags forty players isn't about any one of them. Unlike keep(), a bad
    tag skips only that tag, not the story, since skipping here would let the player's other stories back in.
    Only this feed is seen: once the off-field story ages out of it, the player's other stories come back."""
    ids = set()
    for a in articles:
        try:
            if not OFF_FIELD.search(f"{a.get('headline') or ''} {a.get('description') or ''}"):
                continue
            tagged = set()
            for c in a.get("categories") or []:
                try:
                    if c.get("type") == "athlete" and c.get("athleteId") is not None:
                        tagged.add(int(c["athleteId"]))
                except (KeyError, TypeError, ValueError, AttributeError):
                    continue
            if len(tagged) <= MAX_ATHLETES:
                ids |= tagged
        except (TypeError, AttributeError):
            continue
    return ids


def keep(feed, rostered):
    """The trimmed articles worth keeping from one feed response. Anything malformed is skipped."""
    out = []
    articles = feed.get("articles") or []
    shunned = off_field_players(articles)
    for a in articles:
        try:
            ids = [int(c["athleteId"]) for c in a.get("categories") or []
                   if c.get("type") == "athlete" and c.get("athleteId") is not None]
            link = a["links"]["web"]["href"]
            headline, published = a["headline"], a["published"]
            datetime.fromisoformat(published.replace("Z", "+00:00"))
            if (not ids or len(ids) > MAX_ATHLETES or not rostered.intersection(ids) or shunned.intersection(ids)
                    or not isinstance(headline, str) or not LINK.fullmatch(link)
                    or OFF_FIELD.search(f"{headline} {a.get('description') or ''}")):
                continue
            row = {"id": a.get("id"), "headline": headline, "link": link, "published": published,
                   "athlete_ids": sorted(set(ids)), "tag": tag_of(a, headline)}
            if image_of(a):
                row["image"] = image_of(a)
            if isinstance(a.get("byline"), str):
                row["byline"] = a["byline"]
            out.append(row)
        except (KeyError, TypeError, ValueError, AttributeError):
            continue
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--season", type=int)
    args = ap.parse_args()
    try:
        season = args.season or json.loads((ROOT / "league.json").read_text())["season"]
        rostered = roster_ids(season)
        if not rostered:
            print("fetch_news: no capture to match against, nothing written", file=sys.stderr)
            return
        req = urllib.request.Request(FEED, headers={"User-Agent": "fantasy-recap"})
        with urllib.request.urlopen(req, timeout=TIMEOUT) as res:
            feed = json.load(res)
        articles = keep(feed, rostered)
        out = ROOT / "data" / str(season) / "news" / "latest.json"
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_text(json.dumps({"fetched_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
                                   "articles": articles}, ensure_ascii=False, indent=1) + "\n")
        print(f"fetch_news: kept {len(articles)} of {len(feed.get('articles') or [])} articles")
    except Exception as e:  # noqa: BLE001 - best effort: no news is fine, a failed deploy is not
        print(f"fetch_news: skipped ({type(e).__name__})", file=sys.stderr)


if __name__ == "__main__":
    main()
