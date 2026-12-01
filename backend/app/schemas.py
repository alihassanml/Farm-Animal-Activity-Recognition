import re
from datetime import datetime, timezone
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, PlainSerializer, field_validator, model_validator

from .models import BEHAVIOURS, CAMERA_KINDS, RULE_TYPES, infer_camera_kind
from .services.sources import validate_source

EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def _utc_iso(d: datetime) -> str:
    if d.tzinfo is None:
        d = d.replace(tzinfo=timezone.utc)
    return d.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")


# Database timestamps are naive UTC; send them with an explicit "Z".
UTCDateTime = Annotated[datetime, PlainSerializer(_utc_iso, return_type=str)]

Role = Literal["admin", "member"]
Behaviour = Literal["standing", "lying", "foraging"]
assert set(Behaviour.__args__) == set(BEHAVIOURS)  # type: ignore[attr-defined]


class ORM(BaseModel):
    model_config = ConfigDict(from_attributes=True)


def _clean_email(v: str) -> str:
    v = v.strip().lower()
    if not EMAIL_RE.match(v) or len(v) > 255:
        raise ValueError("Enter a valid email address")
    return v


def _check_password(v: str) -> str:
    if len(v) < 8:
        raise ValueError("Password must be at least 8 characters")
    if len(v.encode()) > 72:  # bcrypt limit
        raise ValueError("Password must be at most 72 bytes")
    return v


def _clean_name(v: str) -> str:
    v = v.strip()
    if not v:
        raise ValueError("Name is required")
    return v


# ---------- Auth ----------
class SignupIn(BaseModel):
    name: str = Field(max_length=120)
    email: str
    password: str

    _name = field_validator("name")(_clean_name)
    _email = field_validator("email")(_clean_email)
    _password = field_validator("password")(_check_password)


class LoginIn(BaseModel):
    email: str
    password: str

    _email = field_validator("email")(lambda v: v.strip().lower())


class ProfileUpdate(BaseModel):
    name: str = Field(max_length=120)

    _name = field_validator("name")(_clean_name)


class PasswordChange(BaseModel):
    current_password: str
    new_password: str

    _password = field_validator("new_password")(_check_password)


class UserOut(ORM):
    id: int
    name: str
    email: str
    created_at: UTCDateTime


class WorkspaceSummary(BaseModel):
    id: int
    name: str
    role: Role


class MeOut(BaseModel):
    user: UserOut
    workspaces: list[WorkspaceSummary]


# ---------- Workspaces & members ----------
class WorkspaceIn(BaseModel):
    name: str = Field(max_length=120)

    _name = field_validator("name")(_clean_name)


class WorkspaceOut(ORM):
    id: int
    name: str
    created_at: UTCDateTime


class WorkspaceWithRole(WorkspaceOut):
    role: Role


class MemberOut(BaseModel):
    user_id: int
    name: str
    email: str
    role: Role
    joined_at: UTCDateTime


class MemberUpdate(BaseModel):
    role: Role


# ---------- Invites ----------
class InviteIn(BaseModel):
    email: str
    role: Role = "member"

    _email = field_validator("email")(_clean_email)


class InviteOut(ORM):
    id: int
    email: str
    role: Role
    token: str
    status: str
    expires_at: UTCDateTime
    created_at: UTCDateTime


class InvitePublic(BaseModel):
    workspace_name: str
    email: str
    role: Role
    status: str  # pending|accepted|revoked|expired


# ---------- Analyses & detections ----------
class DetectionOut(ORM):
    id: int
    analysis_id: int
    camera_id: int | None
    frame_index: int
    frame_time: UTCDateTime
    track_id: int | None
    posture: str | None
    state: str | None
    behaviour: str
    confidence: float
    x1: float
    y1: float
    x2: float
    y2: float


class AnalysisOut(ORM):
    id: int
    camera_id: int | None
    type: str
    original_name: str | None
    status: str
    progress: float
    error: str | None
    detection_count: int
    has_image: bool = False
    created_at: UTCDateTime
    finished_at: UTCDateTime | None


class CowSummary(BaseModel):
    """One tracked cow within an analysis."""

    track_id: int
    first_seen: UTCDateTime
    last_seen: UTCDateTime
    detections: int
    behaviour_counts: dict[str, int]
    main_behaviour: str


class AnalysisDetail(AnalysisOut):
    behaviour_counts: dict[str, int]
    cow_count: int  # tracked cows (a cow that leaves and comes back counts again; 1-2 frame flickers don't count)
    cows: list[CowSummary]  # most-seen first, at most 200
    detections: list[DetectionOut]  # image: all; video/camera: first 500


class DetectionPage(BaseModel):
    items: list[DetectionOut]
    total: int


# ---------- Cameras ----------
CameraKind = Literal["webcam", "stream", "video"]


class CameraIn(BaseModel):
    name: str = Field(max_length=120)
    kind: CameraKind | None = None  # left out: a number is a webcam, a URL a stream
    source: str = Field(max_length=500)
    location: str | None = Field(default=None, max_length=200)

    _name = field_validator("name")(_clean_name)

    @model_validator(mode="after")
    def _check_source(self):
        self.kind = self.kind or infer_camera_kind(self.source)
        self.source = validate_source(self.kind, self.source)
        return self


class CameraUpdate(BaseModel):
    """Partial update; the router re-validates the source against the (new) kind."""

    name: str | None = Field(default=None, max_length=120)
    kind: CameraKind | None = None
    source: str | None = Field(default=None, max_length=500)
    location: str | None = Field(default=None, max_length=200)


assert set(CameraKind.__args__) == set(CAMERA_KINDS)  # type: ignore[attr-defined]


class CameraOut(BaseModel):
    id: int
    name: str
    kind: CameraKind
    source: str  # stream credentials masked for members; for an uploaded video, its file name
    uploaded: bool  # video kind backed by an uploaded file
    location: str | None
    is_active: bool
    status: str  # stopped|connecting|running|error
    last_error: str | None
    created_at: UTCDateTime


class LiveCow(BaseModel):
    track_id: int | None
    behaviour: str
    posture: str | None
    state: str | None
    confidence: float


class LiveSession(BaseModel):
    """Running totals since monitoring was started."""

    analysis_id: int | None
    started_at: UTCDateTime
    detections: int  # stored (one row per cow per CAMERA_SAMPLE_SECONDS)
    cows_tracked: int  # IDs stored in at least 3 samples
    behaviour_counts: dict[str, int]


class LiveStatus(BaseModel):
    """Live state of a camera: GET /cameras/{id}/live and every text message on its WebSocket."""

    type: Literal["status"] = "status"
    status: str  # stopped|connecting|running|error
    last_error: str | None
    active: bool  # monitoring is switched on
    frame_at: UTCDateTime | None  # last frame read from the camera
    in_view: list[LiveCow]  # cows in the latest analysed frame
    session: LiveSession | None  # None while stopped
    stream_fps: float  # live video frames per second (only produced while someone watches)
    detect_fps: float  # model runs per second


class CameraLive(BaseModel):
    camera: CameraOut
    live: LiveStatus


# ---------- Animals ----------
class AnimalIn(BaseModel):
    tag_id: str = Field(min_length=1, max_length=60)
    name: str | None = Field(default=None, max_length=120)
    breed: str | None = Field(default=None, max_length=120)
    age_months: int | None = Field(default=None, ge=0, le=600)
    notes: str | None = Field(default=None, max_length=2000)

    @field_validator("tag_id")
    @classmethod
    def _tag(cls, v: str) -> str:
        v = v.strip()
        if not v:
            raise ValueError("Tag ID is required")
        return v


class AnimalOut(ORM):
    id: int
    tag_id: str
    name: str | None
    breed: str | None
    age_months: int | None
    notes: str | None
    created_at: UTCDateTime


# ---------- Alerts ----------
MAX_RULE_WINDOW_SECONDS = 7 * 24 * 3600  # 1 second .. 7 days


class AlertRuleIn(BaseModel):
    rule_type: Literal["lying_ratio", "no_foraging"]
    threshold: float | None = Field(default=None, ge=1, le=100)
    window_seconds: int = Field(ge=1, le=MAX_RULE_WINDOW_SECONDS)
    is_enabled: bool = True


class AlertRuleUpdate(BaseModel):
    threshold: float | None = Field(default=None, ge=1, le=100)
    window_seconds: int | None = Field(default=None, ge=1, le=MAX_RULE_WINDOW_SECONDS)
    is_enabled: bool | None = None


class AlertRuleOut(ORM):
    id: int
    rule_type: str
    threshold: float | None
    window_seconds: int
    is_enabled: bool


assert set(AlertRuleIn.model_fields["rule_type"].annotation.__args__) == set(RULE_TYPES)  # type: ignore[union-attr]


class AlertOut(BaseModel):
    id: int
    camera_id: int | None
    camera_name: str | None
    rule_id: int | None
    message: str
    severity: str
    status: str
    acknowledged_by_name: str | None
    acknowledged_at: UTCDateTime | None
    created_at: UTCDateTime


# ---------- Dashboard ----------
class TimeBucket(BaseModel):
    time: UTCDateTime
    counts: dict[str, int]


class DashboardSummary(BaseModel):
    # Herd numbers below come from camera monitoring only; uploads have no real capture time.
    peak_cows_today: int  # most cows seen in one frame today (track IDs reset, so not a unique count)
    active_alerts: int
    cameras_online: int
    cameras_total: int
    analyses_today: int
    analyses_total: int
    members_total: int
    behaviour_counts: dict[str, int]
    last_seen: dict[str, UTCDateTime | None]  # latest detection time per behaviour (any day)
    behaviour_over_time: list[TimeBucket]
    recent_alerts: list[AlertOut]
