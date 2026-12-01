"""Herd-level alert rules, evaluated per camera.

Rules are herd-level: they look at all detections from one camera in a time window.
Guards against noise:
  - a rule only runs once the camera has been monitored for the whole window;
  - the window must contain at least MIN_DETECTIONS cow detections (cows actually visible);
  - "no foraging" counts a behaviour as seen only after MIN_EVENT_DETECTIONS
    detections with confidence >= EVENT_MIN_CONF, so one false positive doesn't reset it;
  - no new alert while one is open for the same rule + camera, or one was raised in the window.
Windows can be as short as 1 second. A short window holds only a few stored samples (one per cow
per CAMERA_SAMPLE_SECONDS), so both detection minimums shrink to what the window can hold.
"""

import math
from datetime import datetime, timedelta

from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from ..config import get_settings
from ..models import (
    LEGACY_RULE_TYPES,
    RULE_LYING_RATIO,
    RULE_NO_FORAGING,
    Alert,
    AlertRule,
    Camera,
    Detection,
    utcnow,
)

MIN_DETECTIONS = 30
MIN_EVENT_DETECTIONS = 3
EVENT_MIN_CONF = 0.5
DEFAULT_LYING_THRESHOLD = 70.0

DEFAULT_RULES = [
    {"rule_type": RULE_LYING_RATIO, "threshold": DEFAULT_LYING_THRESHOLD, "window_seconds": 3600},
    {"rule_type": RULE_NO_FORAGING, "threshold": None, "window_seconds": 6 * 3600},
]


def remove_legacy_rules(db: Session) -> int:
    """Delete alert rules for behaviours the model no longer detects (e.g. "no_drinking" from the
    4-class model). Their old alerts stay; they just lose the link to the rule."""
    rules = db.scalars(select(AlertRule).where(AlertRule.rule_type.in_(LEGACY_RULE_TYPES))).all()
    for r in rules:
        db.delete(r)
    db.commit()
    return len(rules)


def fmt_window(seconds: int) -> str:
    """3600 -> "1 hour", 90 -> "1 minute 30 seconds", 1 -> "1 second"."""
    h, rest = divmod(seconds, 3600)
    m, s = divmod(rest, 60)
    parts = [f"{n} {unit}{'' if n == 1 else 's'}" for n, unit in ((h, "hour"), (m, "minute"), (s, "second")) if n]
    return " ".join(parts) or "0 seconds"


def min_detections(window_seconds: int) -> tuple[int, int]:
    """(cow detections, foraging detections) a window needs before its rule is judged.
    Long windows use MIN_DETECTIONS / MIN_EVENT_DETECTIONS; a short one can only hold
    window / CAMERA_SAMPLE_SECONDS samples, so the minimums shrink to that (at least 1)."""
    samples = max(1, math.floor(window_seconds / get_settings().camera_sample_seconds))
    need = min(MIN_DETECTIONS, samples)
    return need, min(MIN_EVENT_DETECTIONS, need)


def evaluate_camera(
    db: Session,
    camera: Camera,
    monitoring_since: datetime,
    now: datetime | None = None,
    last_checked: dict[int, datetime] | None = None,
) -> list[Alert]:
    """Check the workspace's enabled rules for one camera.

    With `last_checked` (rule id -> last check time, kept by the caller), a rule is only checked
    again after min(its window, ALERT_CHECK_SECONDS), so a 1-second rule is checked every second
    while a 6-hour rule is not recounted that often. Without it, every rule is checked now."""
    now = now or utcnow()
    check_every = get_settings().alert_check_seconds
    rules = db.scalars(
        select(AlertRule).where(AlertRule.workspace_id == camera.workspace_id, AlertRule.is_enabled)
    ).all()
    created: list[Alert] = []
    for rule in rules:
        window_s = rule.window_seconds
        if last_checked is not None:
            prev = last_checked.get(rule.id)
            if prev is not None and (now - prev).total_seconds() < min(window_s, check_every):
                continue
            last_checked[rule.id] = now
        start = now - timedelta(seconds=window_s)
        if monitoring_since > start:
            continue  # not watched for the whole window yet
        recent = db.scalar(
            select(Alert.id)
            .where(
                Alert.rule_id == rule.id,
                Alert.camera_id == camera.id,
                or_(Alert.status == "open", Alert.created_at >= start),
            )
            .limit(1)
        )
        if recent is not None:
            continue

        def count(*conds) -> int:
            return db.scalar(
                select(func.count(Detection.id)).where(
                    Detection.camera_id == camera.id,
                    Detection.frame_time >= start,
                    Detection.frame_time <= now,
                    *conds,
                )
            ) or 0

        need, need_events = min_detections(window_s)
        if count() < need:
            continue

        message, severity = None, "warning"
        window = fmt_window(window_s)
        if rule.rule_type == RULE_LYING_RATIO:
            with_posture = count(Detection.posture.is_not(None))
            if with_posture >= need:
                ratio = 100.0 * count(Detection.posture == "lying") / with_posture
                limit = rule.threshold or DEFAULT_LYING_THRESHOLD
                if ratio >= limit:
                    message = (
                        f"{ratio:.0f}% of cow detections on {camera.name} were lying over the last "
                        f"{window} (limit {limit:.0f}%)."
                    )
        elif rule.rule_type == RULE_NO_FORAGING:
            seen = count(Detection.state == "foraging", Detection.confidence >= EVENT_MIN_CONF)
            if seen < need_events:
                message = f"No foraging seen on {camera.name} in the last {window}."

        if message:
            alert = Alert(
                workspace_id=camera.workspace_id,
                camera_id=camera.id,
                rule_id=rule.id,
                message=message,
                severity=severity,
                created_at=now,
            )
            db.add(alert)
            created.append(alert)
    if created:
        db.commit()
    return created
