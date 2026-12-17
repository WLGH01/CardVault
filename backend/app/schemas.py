from __future__ import annotations

from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, Field

PlatformSupport = Literal["sillytavern", "rphub", "both"]
TagSource = Literal["st_import", "manual"]


class TagItem(BaseModel):
    id: int
    name: str
    color: str | None = None
    source: str = "manual"
    card_count: int = 0


class TagCreate(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    color: str | None = Field(default=None, max_length=32)


class TagUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    color: str | None = Field(default=None, max_length=32)


class CardSummary(BaseModel):
    id: str
    name: str
    description: str
    creator: str
    has_avatar: bool
    avatar_url: str | None = None
    thumb_url: str | None = None
    source_format: str
    platform_support: str
    rating: float
    file_size: int
    is_deleted: bool
    deleted_at: datetime | None = None
    created_at: datetime
    updated_at: datetime
    tags: list[TagItem] = Field(default_factory=list)
    deployed_targets: list[str] = Field(default_factory=list)
    version_count: int = 1
    lorebook_count: int = 0
    regex_count: int = 0
    alt_greetings_count: int = 0


class CardDetail(CardSummary):
    card_data: dict[str, Any]


class CardListResponse(BaseModel):
    items: list[CardSummary]
    total: int
    page: int
    page_size: int


class CardUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=255)
    platform_support: PlatformSupport | None = None
    rating: float | None = Field(default=None, ge=0.0, le=5.0)
    tags: list[str] | None = None


class ImportFileResult(BaseModel):
    duplicate: bool = False
    filename: str
    success: bool
    card: CardSummary | None = None
    extracted_tags: list[str] = Field(default_factory=list)
    error: str | None = None


class BatchImportResponse(BaseModel):
    duplicate_count: int = 0
    imported_count: int
    failed_count: int
    results: list[ImportFileResult]


class CardIdsRequest(BaseModel):
    card_ids: list[str] = Field(min_length=1)


class BatchActionResponse(BaseModel):
    affected_count: int
    skipped_ids: list[str] = Field(default_factory=list)


class PresetSummary(BaseModel):
    id: str
    name: str
    platform: str
    category: str
    description: str
    tags: list[str] = Field(default_factory=list)
    file_size: int
    created_at: datetime
    updated_at: datetime


class PresetDetail(PresetSummary):
    content: dict[str, Any]


class PresetListResponse(BaseModel):
    items: list[PresetSummary]
    total: int


class PresetUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=255)
    platform: PlatformSupport | None = None
    category: str | None = Field(default=None, min_length=1, max_length=64)
    description: str | None = None
    tags: list[str] | None = None
    content: dict[str, Any] | None = None


class PresetImportResult(BaseModel):
    filename: str
    success: bool
    preset: PresetSummary | None = None
    error: str | None = None


class PresetBatchImportResponse(BaseModel):
    imported_count: int
    failed_count: int
    results: list[PresetImportResult]


class PresetIdsRequest(BaseModel):
    preset_ids: list[str] = Field(min_length=1)


class SyncTargetStatus(BaseModel):
    type: str
    name: str
    status: str
    last_sync_at: datetime | None = None
    deployed_count: int = 0


class RatingBucket(BaseModel):
    bucket: str
    count: int


class TopTagStat(BaseModel):
    name: str
    count: int
    color: str | None = None


class DashboardStats(BaseModel):
    total_cards: int
    platform_counts: dict[str, int]
    deployed_sillytavern: int
    deployed_rphub: int
    total_presets: int
    trash_count: int
    storage_bytes: int
    sync_targets: list[SyncTargetStatus]
    rating_distribution: list[RatingBucket]
    top_tags: list[TopTagStat]
    recent_cards: list[CardSummary]


class CardContentUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=255)
    description: str | None = None
    personality: str | None = None
    scenario: str | None = None
    first_mes: str | None = None
    mes_example: str | None = None
    creator: str | None = None
    character_version: str | None = None
    creator_notes: str | None = None
    system_prompt: str | None = None
    post_history_instructions: str | None = None
    alternate_greetings: list[str] | None = None
    platform_support: PlatformSupport | None = None
    rating: float | None = Field(default=None, ge=0.0, le=5.0)
    tags: list[str] | None = None
    character_book: dict[str, Any] | None = None
    regex_scripts: list[dict[str, Any]] | None = None
    card_data: dict[str, Any] | None = None
    create_version: bool = False
    version_note: str = Field(default="", max_length=500)


class CardVersionItem(BaseModel):
    id: str
    card_id: str
    version_number: int
    note: str
    avatar_url: str | None = None
    created_at: datetime
    name: str
    lorebook_count: int = 0
    regex_count: int = 0


class CardVersionDetail(CardVersionItem):
    snapshot_data: dict[str, Any]


class CreateVersionRequest(BaseModel):
    note: str = Field(default="", max_length=500)


class RestoreVersionResponse(BaseModel):
    card: CardDetail
    auto_backup_version: CardVersionItem
    restored_from_version: int


class GachaDrawRequest(BaseModel):
    pool: Literal["all", "sillytavern", "rphub"] = "all"
    strict_platform_only: bool = False
    tags: list[str] = Field(default_factory=list)
    tag_mode: Literal["and", "or"] = "and"
    min_rating: float | None = Field(default=None, ge=0.0, le=5.0)
    count: int = Field(default=3, ge=1, le=6)
    exclude_ids: list[str] = Field(default_factory=list)


class GachaDrawResponse(BaseModel):
    pool_total: int
    drawn: list[CardSummary]


class BackupManifest(BaseModel):
    format_version: str
    app_version: str
    created_at: datetime
    counts: dict[str, int]
    db_sha256: str
    avatar_count: int
    avatar_files: dict[str, str] = Field(default_factory=dict)


class BackupInspectResponse(BaseModel):
    valid: bool
    manifest: BackupManifest | None = None
    archive_size: int
    warnings: list[str] = Field(default_factory=list)
    error: str | None = None


class BackupRestoreResponse(BaseModel):
    restored: bool
    manifest: BackupManifest
    auto_backup_filename: str


class BackupHistoryItem(BaseModel):
    filename: str
    size_bytes: int
    created_at: datetime
    is_auto_backup: bool


SyncTargetType = Literal["sillytavern", "rphub"]


class SyncTargetConfig(BaseModel):
    inventory_at: datetime | None = None
    directory_sync: bool = False
    id: str
    type: SyncTargetType
    name: str
    endpoint_url: str
    has_api_key: bool
    api_key_preview: str
    status: str
    last_sync_at: datetime | None = None
    deployed_count: int = 0
    pending_commands: int = 0


class SyncTargetUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    endpoint_url: str | None = Field(default=None, max_length=512)
    api_key: str | None = Field(default=None, max_length=255)


class SyncDeployedCard(BaseModel):
    mapping_id: str
    card_id: str
    remote_id: str
    sync_state: Literal["synced", "pending"]
    synced_at: datetime
    card: CardSummary


class SyncOverviewResponse(BaseModel):
    api_key: str
    targets: list[SyncTargetConfig]
    sillytavern_cards: list[SyncDeployedCard]
    rphub_cards: list[SyncDeployedCard]


class SyncDeployRequest(BaseModel):
    target_type: SyncTargetType
    card_ids: list[str] = Field(min_length=1)


class SyncDeployItemResult(BaseModel):
    card_id: str
    success: bool
    mode: Literal["direct", "queued"]
    remote_id: str = ""
    error: str | None = None


class SyncDeployResponse(BaseModel):
    target_type: SyncTargetType
    deployed_count: int
    failed_count: int
    results: list[SyncDeployItemResult]


class SyncRemoveRequest(BaseModel):
    target_type: SyncTargetType
    card_ids: list[str] = Field(min_length=1)
    also_trash: bool = False


class SyncRemoveResponse(BaseModel):
    removed_count: int
    trashed_count: int
    mode: Literal["direct", "queued"]


class SyncTestResponse(BaseModel):
    target_type: SyncTargetType
    status: str
    reachable: bool
    message: str
    remote_card_count: int | None = None


class SyncPullResponse(BaseModel):
    target_type: SyncTargetType
    mode: Literal["direct", "queued"]
    matched_count: int = 0
    imported_count: int = 0
    removed_count: int = 0
    queued_command_id: str | None = None
    message: str


class SyncAutoResponse(BaseModel):
    sillytavern: SyncPullResponse
    rphub: SyncPullResponse
    synced_at: datetime


class SyncCommandItem(BaseModel):
    id: str
    target_type: SyncTargetType
    card_id: str | None = None
    action: str
    remote_id: str
    status: str
    card_name: str = ""
    tags: list[str] = Field(default_factory=list)
    download_png_url: str | None = None
    download_json_url: str | None = None
    created_at: datetime


class SyncCommandAckRequest(BaseModel):
    status: Literal["completed", "failed"]
    remote_id: str | None = None
    error_message: str = ""


class ExternalReportedCard(BaseModel):
    remote_id: str = Field(min_length=1, max_length=255)
    name: str = Field(min_length=1, max_length=255)
    tags: list[str] = Field(default_factory=list)
    card_id: str | None = None


class ExternalReportRequest(BaseModel):
    verify_new_cards: bool = False
    target_type: SyncTargetType = "sillytavern"
    cards: list[ExternalReportedCard] = Field(default_factory=list)
    is_full_snapshot: bool = False


class ExternalReportResponse(BaseModel):
    matched_count: int
    tags_synced_count: int
    unmatched_remote_ids: list[str] = Field(default_factory=list)


AIProviderType = Literal["openai_compat", "google_acp"]
AIScope = Literal["overview", "lorebook", "regex", "all"]


class GlobalPromptItem(BaseModel):
    id: str
    name: str = Field(min_length=1, max_length=120)
    scope: AIScope = "all"
    content: str = Field(min_length=1)
    enabled: bool = True


class AIConfigItem(BaseModel):
    id: str
    name: str
    provider: AIProviderType
    base_url: str
    has_api_key: bool
    api_key_preview: str
    model: str
    global_prompts: list[GlobalPromptItem] = Field(default_factory=list)
    is_default: bool
    created_at: datetime
    updated_at: datetime


class AIConfigCreate(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    provider: AIProviderType = "openai_compat"
    base_url: str = Field(default="", max_length=512)
    api_key: str = Field(default="", max_length=512)
    model: str = Field(default="", max_length=255)
    global_prompts: list[GlobalPromptItem] | None = None
    is_default: bool = False


class AIConfigUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    provider: AIProviderType | None = None
    base_url: str | None = Field(default=None, max_length=512)
    api_key: str | None = Field(default=None, max_length=512)
    model: str | None = Field(default=None, max_length=255)
    global_prompts: list[GlobalPromptItem] | None = None
    is_default: bool | None = None


class AIModelsFetchRequest(BaseModel):
    config_id: str | None = None
    provider: AIProviderType | None = None
    base_url: str | None = None
    api_key: str | None = None


class AIModelsResponse(BaseModel):
    models: list[str]
    source: str


class AITestResponse(BaseModel):
    reachable: bool
    provider: str
    message: str
    models_count: int | None = None


class AIAssistRequest(BaseModel):
    card_id: str
    config_id: str | None = None
    scope: AIScope = "overview"
    instruction: str = Field(min_length=1)
    global_prompt_ids: list[str] | None = None
    current_draft: dict[str, Any] | None = None


class AIDiffItem(BaseModel):
    field: str
    label: str
    before: Any
    after: Any
    unified_diff: str


class AIAssistResponse(BaseModel):
    summary: str
    proposed_changes: dict[str, Any]
    diffs: list[AIDiffItem]
    applied_prompts: list[str]
    provider: str
    model: str
    raw_response: str


class AIApplyRequest(BaseModel):
    card_id: str
    proposed_changes: dict[str, Any]
    instruction: str = ""
    summary: str = ""


class AIApplyResponse(BaseModel):
    card: CardDetail
    auto_backup_version: CardVersionItem

