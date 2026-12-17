export type PlatformSupport = "sillytavern" | "rphub" | "both";

export interface TagItem {
  id: number;
  name: string;
  color: string | null;
  source: string;
  card_count: number;
}

export interface CardSummary {
  id: string;
  name: string;
  description: string;
  creator: string;
  has_avatar: boolean;
  avatar_url: string | null;
  thumb_url: string | null;
  source_format: string;
  platform_support: PlatformSupport;
  rating: number;
  file_size: number;
  is_deleted: boolean;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
  tags: TagItem[];
  deployed_targets: string[];
  version_count: number;
  lorebook_count: number;
  regex_count: number;
  alt_greetings_count: number;
}

export interface CardDetail extends CardSummary {
  card_data: Record<string, unknown>;
}

export interface CardListResponse {
  items: CardSummary[];
  total: int_or_number;
  page: number;
  page_size: number;
}

type int_or_number = number;

export interface ImportFileResult {
  duplicate: boolean;
  filename: string;
  success: boolean;
  card: CardSummary | null;
  extracted_tags: string[];
  error: string | null;
}

export interface BatchImportResponse {
  duplicate_count: number;
  imported_count: number;
  failed_count: number;
  results: ImportFileResult[];
}

export interface BatchActionResponse {
  affected_count: number;
  skipped_ids: string[];
}

export interface PresetSummary {
  id: string;
  name: string;
  platform: PlatformSupport;
  category: string;
  description: string;
  tags: string[];
  file_size: number;
  created_at: string;
  updated_at: string;
}

export interface PresetDetail extends PresetSummary {
  content: Record<string, unknown>;
}

export interface PresetListResponse {
  items: PresetSummary[];
  total: number;
}

export interface PresetImportResult {
  filename: string;
  success: boolean;
  preset: PresetSummary | null;
  error: string | null;
}

export interface PresetBatchImportResponse {
  imported_count: number;
  failed_count: number;
  results: PresetImportResult[];
}

export interface SyncTargetStatus {
  type: string;
  name: string;
  status: string;
  last_sync_at: string | null;
  deployed_count: number;
}

export interface RatingBucket {
  bucket: string;
  count: number;
}

export interface TopTagStat {
  name: string;
  count: number;
  color: string | null;
}

export interface DashboardStats {
  total_cards: number;
  platform_counts: Record<string, number>;
  deployed_sillytavern: number;
  deployed_rphub: number;
  total_presets: number;
  trash_count: number;
  storage_bytes: number;
  sync_targets: SyncTargetStatus[];
  rating_distribution: RatingBucket[];
  top_tags: TopTagStat[];
  recent_cards: CardSummary[];
}

export interface LorebookEntry {
  id?: number | string;
  keys: string[];
  secondary_keys?: string[];
  comment?: string;
  content: string;
  constant?: boolean;
  selective?: boolean;
  insertion_order?: number;
  enabled?: boolean;
  position?: string;
  use_regex?: boolean;
  extensions?: Record<string, unknown>;
}

export interface CharacterBook {
  name?: string;
  description?: string;
  scan_depth?: number;
  token_budget?: number;
  recursive_scanning?: boolean;
  extensions?: Record<string, unknown>;
  entries: LorebookEntry[];
}

export interface RegexScript {
  id: string;
  scriptName: string;
  findRegex: string;
  replaceString: string;
  trimStrings?: string[];
  placement: number[];
  disabled: boolean;
  markdownOnly?: boolean;
  promptOnly?: boolean;
  runOnEdit?: boolean;
  substituteRegex?: number;
  minDepth?: number | null;
  maxDepth?: number | null;
}

export interface CardContentUpdate {
  name?: string;
  description?: string;
  personality?: string;
  scenario?: string;
  first_mes?: string;
  mes_example?: string;
  creator?: string;
  character_version?: string;
  creator_notes?: string;
  system_prompt?: string;
  post_history_instructions?: string;
  alternate_greetings?: string[];
  platform_support?: PlatformSupport;
  rating?: number;
  tags?: string[];
  character_book?: CharacterBook;
  regex_scripts?: RegexScript[];
  create_version?: boolean;
  version_note?: string;
}

export interface CardVersionItem {
  id: string;
  card_id: string;
  version_number: number;
  note: string;
  avatar_url: string | null;
  created_at: string;
  name: string;
  lorebook_count: number;
  regex_count: number;
}

export interface CardVersionDetail extends CardVersionItem {
  snapshot_data: Record<string, unknown>;
}

export interface RestoreVersionResponse {
  card: CardDetail;
  auto_backup_version: CardVersionItem;
  restored_from_version: number;
}

export interface GachaDrawRequest {
  pool: "all" | "sillytavern" | "rphub";
  strict_platform_only?: boolean;
  tags?: string[];
  tag_mode?: "and" | "or";
  min_rating?: number | null;
  count?: number;
  exclude_ids?: string[];
}

export interface GachaDrawResponse {
  pool_total: number;
  drawn: CardSummary[];
}

export interface BackupManifest {
  format_version: string;
  app_version: string;
  created_at: string;
  counts: Record<string, number>;
  db_sha256: string;
  avatar_count: number;
  avatar_files: Record<string, string>;
}

export interface BackupInspectResponse {
  valid: boolean;
  manifest: BackupManifest | null;
  archive_size: number;
  warnings: string[];
  error: string | null;
}

export interface BackupRestoreResponse {
  restored: boolean;
  manifest: BackupManifest;
  auto_backup_filename: string;
}

export interface BackupHistoryItem {
  filename: string;
  size_bytes: number;
  created_at: string;
  is_auto_backup: boolean;
}

export type SyncTargetType = "sillytavern" | "rphub";

export interface SyncTargetConfig {
  inventory_at: string | null;
  directory_sync: boolean;
  id: string;
  type: SyncTargetType;
  name: string;
  endpoint_url: string;
  has_api_key: boolean;
  api_key_preview: string;
  status: string;
  last_sync_at: string | null;
  deployed_count: number;
  pending_commands: number;
}

export interface SyncDeployedCard {
  mapping_id: string;
  card_id: string;
  remote_id: string;
  sync_state: "synced" | "pending";
  synced_at: string;
  card: CardSummary;
}

export interface SyncOverviewResponse {
  api_key: string;
  targets: SyncTargetConfig[];
  sillytavern_cards: SyncDeployedCard[];
  rphub_cards: SyncDeployedCard[];
}

export interface SyncDeployItemResult {
  card_id: string;
  success: boolean;
  mode: "direct" | "queued";
  remote_id: string;
  error: string | null;
}

export interface SyncDeployResponse {
  target_type: SyncTargetType;
  deployed_count: number;
  failed_count: number;
  results: SyncDeployItemResult[];
}

export interface SyncRemoveResponse {
  removed_count: number;
  trashed_count: number;
  mode: "direct" | "queued";
}

export interface SyncTestResponse {
  target_type: SyncTargetType;
  status: string;
  reachable: boolean;
  message: string;
  remote_card_count: number | null;
}

export interface SyncPullResponse {
  target_type: SyncTargetType;
  mode: "direct" | "queued";
  matched_count: number;
  imported_count: number;
  removed_count: number;
  queued_command_id: string | null;
  message: string;
}

export interface SyncAutoResponse {
  sillytavern: SyncPullResponse;
  rphub: SyncPullResponse;
  synced_at: string;
}

export type AIProviderType = "openai_compat" | "google_acp";
export type AIScope = "overview" | "lorebook" | "regex" | "all";

export interface GlobalPromptItem {
  id: string;
  name: string;
  scope: AIScope;
  content: string;
  enabled: boolean;
}

export interface AIConfigItem {
  id: string;
  name: string;
  provider: AIProviderType;
  base_url: string;
  has_api_key: boolean;
  api_key_preview: string;
  model: string;
  global_prompts: GlobalPromptItem[];
  is_default: boolean;
  created_at: string;
  updated_at: string;
}

export interface AIModelsResponse {
  models: string[];
  source: string;
}

export interface AITestResponse {
  reachable: boolean;
  provider: string;
  message: string;
  models_count: number | null;
}

export interface AIDiffItem {
  field: string;
  label: string;
  before: unknown;
  after: unknown;
  unified_diff: string;
}

export interface AIAssistResponse {
  summary: string;
  proposed_changes: Record<string, unknown>;
  diffs: AIDiffItem[];
  applied_prompts: string[];
  provider: string;
  model: string;
  raw_response: string;
}

export interface AIApplyResponse {
  card: CardDetail;
  auto_backup_version: CardVersionItem;
}
