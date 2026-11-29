/**
 * BAYYINAH API contracts shared by web, admin and (mirrored in Dart by) mobile.
 * The OpenAPI document is generated from the FastAPI app (pnpm contracts);
 * these hand-written types describe the JSON shapes the UI relies on.
 */

export type RiskLevel = "low_risk" | "needs_verification" | "high_risk" | "insufficient_evidence" | "analysis_unavailable";
export type CaseKind = "audio" | "video" | "image" | "text" | "link" | "case";
export type CaseStatus = "draft" | "queued" | "processing" | "completed" | "failed" | "cancelled";
export type SignalStatus = "ok" | "unavailable" | "insufficient_evidence" | "error" | "not_applicable";
export type IdentityStatus = "not_requested" | "pending" | "confirmed" | "denied" | "challenge_passed" | "challenge_failed" | "expired";

export interface ApiErrorBody {
  error: { code: string; message: string; request_id: string | null; details: { field?: string; issue?: string }[] };
}

export interface User {
  id: string;
  email: string;
  display_name: string;
  locale: "ar" | "en";
  theme: "system" | "light" | "dark";
  text_scale: number;
  reduced_motion: boolean;
  roles: string[];
  mfa_enabled: boolean;
  is_minor: boolean;
  guardian_consent: boolean;
  created_at: string;
}

export interface SessionOut {
  user: User;
  token?: string | null;
  csrf_token?: string | null;
  mfa_required: boolean;
}

export interface Media {
  id: string;
  kind: "audio" | "video" | "image" | "text" | "link";
  mime_type: string;
  detected_format: string;
  original_filename: string | null;
  size_bytes: number;
  sha256: string;
  duration_seconds: number | null;
  width: number | null;
  height: number | null;
  storage_state: "pending" | "stored" | "deleted";
  created_at: string;
  original_deleted_at: string | null;
}

export interface Job {
  id: string;
  case_id: string;
  media_file_id: string | null;
  job_type: "analyze_media" | "fuse_case";
  status: "queued" | "running" | "succeeded" | "failed" | "cancelled";
  progress: number;
  stage: string;
  attempts: number;
  cancel_requested: boolean;
  error_code: string | null;
  error_message: string | null;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
}

export interface Bilingual {
  ar: string;
  en: string;
}

export interface GroupRow {
  group: string;
  score: number;
  weight: number;
  contribution: number;
  members: { source: string; score: number; weight: number; quality: number; reliability: number; calibrated: boolean }[];
}

export interface Dimension {
  status: "ok" | "insufficient_evidence" | "unavailable" | "not_applicable";
  score: number | null;
  uncertainty: number;
  uncertainty_components?: { evidence_mass: number; conflict: number };
  evidence_mass: number;
  interval_90: [number, number] | null;
  groups: GroupRow[];
  signals_used: number;
  calibrated_fraction?: number;
}

export interface FusionSummary {
  engine_version: string;
  analyzed_at: string;
  decision: {
    level: RiskLevel;
    indicator: number | null;
    indicator_is_probability: boolean;
    thresholds: { tau_low: number; tau_high: number; source: string };
    context_factor: number;
    request_detected: boolean;
    identity_claim_detected: boolean;
  };
  media_authenticity_risk: Dimension;
  fraud_intent_risk: Dimension;
  identity_verification: { status: IdentityStatus };
  evidence_coverage: {
    score: number | null;
    expected: { engine: string; dimension: string; importance: number; status?: string; kind?: string }[];
    missing: { engine: string; dimension: string; reasons: string[] }[];
  };
  analysis_uncertainty: { score: number };
  reasons: { code: string; text: Bilingual; dimension?: string; score?: number; missing?: unknown[] }[];
  recommended_actions: { code: string; text: Bilingual }[];
  limitations: { code: string; text: Bilingual }[];
}

export interface Analysis {
  id: string;
  kind: CaseKind;
  title: string | null;
  status: CaseStatus;
  risk_level: RiskLevel | null;
  created_at: string;
  started_at: string | null;
  completed_at: string | null;
  retention_until: string | null;
  is_demo: boolean;
  media: Media[];
  jobs: Job[];
  summary: FusionSummary | null;
  indicator?: number | null;
  media_count?: number;
}

export interface Signal {
  source: string;
  engine: string;
  dimension: "media_authenticity" | "fraud_intent";
  status: SignalStatus;
  score: number | null;
  input_quality: number;
  reliability: number;
  calibrated: boolean;
  correlation_group: string;
  reason: string | null;
  detail: Record<string, unknown>;
}

export interface Evidence {
  code: string;
  kind: "span" | "segment" | "frame" | "metadata" | "indicator" | "region";
  severity: "info" | "low" | "medium" | "high";
  score: number | null;
  start_ms: number | null;
  end_ms: number | null;
  span_start: number | null;
  span_end: number | null;
  detail: Record<string, unknown>;
}

export interface EngineResult {
  engine: string;
  engine_version: string;
  status: SignalStatus;
  signals: Signal[];
  evidence: Evidence[];
  quality: { score: number; factors: Record<string, unknown>; issues: string[] } | null;
  summary: Record<string, unknown>;
  limitations: string[];
  timings_ms: Record<string, number>;
  models: { id: string; version?: string; calibrated?: boolean; device?: string; latency_ms?: number }[];
}

export interface EvidenceResponse {
  analysis_id: string;
  fusion: FusionSummary | null;
  results: { id: string; engine: string; media_file_id: string | null; status: string; created_at: string; result: EngineResult | FusionSummary }[];
  evidence: { engine: string; code: string; kind: string; severity: string; score: number | null; start_ms: number | null; end_ms: number | null; result_id: string }[];
}

export interface ModelStatus {
  id: string;
  name: string;
  task: string;
  kind: "downloadable" | "builtin" | "optional";
  version: string;
  license: string;
  source: string | null;
  availability: "available" | "unavailable" | "disabled";
  reason: string | null;
  supported_languages: string[];
  known_limitations: string[];
  reliability: number;
  reliability_source: string;
  upstream_reported: Record<string, unknown>;
}

export interface EnginesStatus {
  inference_mode: string;
  device: string;
  engines: { engine: string; name: Bilingual; status: "available" | "degraded" | "unavailable"; models: ModelStatus[] }[];
  checked_at: string;
}

export interface TrustContact {
  id: string;
  label: string | null;
  status: "invited" | "active" | "revoked" | "expired";
  role: "owner" | "trusted_contact";
  person_display_name: string | null;
  invite_expires_at: string | null;
  accepted_at: string | null;
  created_at: string;
  invite_code?: string;
}

export interface VerificationRequest {
  id: string;
  direction: "incoming" | "outgoing";
  status: "pending" | "confirmed" | "denied" | "challenge_passed" | "challenge_failed" | "expired" | "cancelled";
  summary: string;
  case_id: string | null;
  contact_label: string | null;
  requester_display_name: string | null;
  expires_at: string;
  created_at: string;
  resolved_at: string | null;
  attempts_left: number;
  challenge_code?: string;
  note: Bilingual;
}

export interface DemoCase {
  id: string;
  kind: CaseKind;
  title: Bilingual;
  description: Bilingual;
  truth: Bilingual;
  sources: { name: string; license: string }[];
  inputs: { type: string; file?: string; value?: string }[];
  available: boolean;
  recorded_available: boolean;
}
