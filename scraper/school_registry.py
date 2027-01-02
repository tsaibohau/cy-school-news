# -*- coding: utf-8 -*-
"""Declarative school capabilities and official source registry.

Announcement scraping remains owned by ``scrape.py``.  This module only
describes source families and calendar capabilities so new schools can be
added without copying the scraper.
"""
from dataclasses import dataclass, field
from typing import Dict


@dataclass(frozen=True)
class CalendarSource:
    url: str


@dataclass(frozen=True)
class SchoolDefinition:
    school_id: str
    name: str
    short_name: str
    base_url: str
    announcement_adapter: str
    calendar_adapter: str
    calendar_sources: tuple[CalendarSource, ...] = ()
    capabilities: Dict[str, bool] = field(default_factory=dict)
    status: str = "active"
    visible: bool = True


SCHOOLS: Dict[str, SchoolDefinition] = {
    "cysh": SchoolDefinition(
        school_id="cysh",
        name="國立嘉義高級中學",
        short_name="嘉中",
        base_url="https://www.cysh.cy.edu.tw",
        announcement_adapter="new-classic-cms",
        calendar_adapter="new-classic-cms-pdf",
        calendar_sources=(CalendarSource(
            "https://www.cysh.cy.edu.tw/p/412-1008-151.php",
        ),),
        capabilities={"announcements": True, "official_calendar": True, "class_timetable": True},
    ),
}
