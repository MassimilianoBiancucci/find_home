"""The building's age class from its build year, in estate-agent terms.

One place for the classes: the API adds `building_age` to every listing it sends (the listing page's Built fact, the
age chip) and tags.yaml auto_tags read it as a field (`building_age`), so the page and the feedback tags agree.
"""
from __future__ import annotations

from datetime import date

NEW_BUILD_YEARS = 5         # built in the last 5 years: a new build (nyproduktion)
PRE_WAR_BEFORE = 1940
POST_WAR_UNTIL = 1975       # through the miljonprogrammet years (1965–1975)
AGES = ("pre_war", "post_war", "modern", "new_build")


def building_age(year: int | None, this_year: int | None = None) -> str | None:
    """pre_war (before 1940), post_war (1940–1975), modern, new_build (the last 5 years); None without a year."""
    if not year:
        return None
    now = this_year or date.today().year
    if year >= now - NEW_BUILD_YEARS:
        return "new_build"
    if year < PRE_WAR_BEFORE:
        return "pre_war"
    if year <= POST_WAR_UNTIL:
        return "post_war"
    return "modern"


def era(year: int | None) -> str | None:
    """The Stockholm building era of a year, for the hover text."""
    if not year:
        return None
    for until, name in ((1929, "sekelskifte and 1920s classicism"), (1949, "funkis"), (1964, "folkhem"),
                        (1975, "miljonprogrammet"), (1999, "late 20th century")):
        if year <= until:
            return name
    return "21st century"
