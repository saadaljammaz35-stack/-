# Database Schema

PostgreSQL 16, 26 tables, managed by Alembic (`infrastructure/migrations`). Generated from SQLAlchemy metadata by `scripts/gen_docs.py`.

User content (message text, transcripts, URLs, frames) is **never** stored in these tables: it lives in AES-256-GCM encrypted sidecar objects; result rows hold a redacted copy. `audit_logs` is append-only (UPDATE/DELETE blocked by the `bayyinah_audit_immutable` trigger).

## `analysis_cases`

| Column | Type | Null | Notes |
|---|---|---|---|
| id | UUID | no | PK |
| owner_id | UUID | no | → users.id |
| kind | VARCHAR(10) | no |  |
| title | VARCHAR(120) | yes |  |
| status | VARCHAR(12) | no |  |
| risk_level | VARCHAR(24) | yes |  |
| summary | JSONB | yes |  |
| consent_record_id | UUID | yes | → consent_records.id |
| allow_remote_inference | BOOLEAN | no |  |
| is_demo | BOOLEAN | no |  |
| started_at | DATETIME | yes |  |
| completed_at | DATETIME | yes |  |
| retention_until | DATETIME | yes |  |
| updated_at | DATETIME | no |  |
| created_at | DATETIME | no |  |

## `analysis_jobs`

| Column | Type | Null | Notes |
|---|---|---|---|
| id | UUID | no | PK |
| case_id | UUID | no | → analysis_cases.id |
| owner_id | UUID | no | → users.id |
| media_file_id | UUID | yes | → media_files.id |
| job_type | VARCHAR(16) | no |  |
| status | VARCHAR(10) | no |  |
| priority | SMALLINT | no |  |
| attempts | SMALLINT | no |  |
| max_attempts | SMALLINT | no |  |
| progress | SMALLINT | no |  |
| stage | VARCHAR(40) | no |  |
| cancel_requested | BOOLEAN | no |  |
| run_after | DATETIME | no |  |
| timeout_seconds | INTEGER | no |  |
| locked_by | VARCHAR(80) | yes |  |
| heartbeat_at | DATETIME | yes |  |
| started_at | DATETIME | yes |  |
| finished_at | DATETIME | yes |  |
| error_code | VARCHAR(60) | yes |  |
| error_message | VARCHAR(300) | yes |  |
| created_at | DATETIME | no |  |

## `analysis_results`

| Column | Type | Null | Notes |
|---|---|---|---|
| id | UUID | no | PK |
| case_id | UUID | no | → analysis_cases.id |
| owner_id | UUID | no | → users.id |
| media_file_id | UUID | yes | → media_files.id |
| job_id | UUID | yes | → analysis_jobs.id |
| engine | VARCHAR(12) | no |  |
| engine_version | VARCHAR(40) | no |  |
| status | VARCHAR(24) | no |  |
| result | JSONB | no |  |
| created_at | DATETIME | no |  |

## `audit_logs`

| Column | Type | Null | Notes |
|---|---|---|---|
| id | UUID | no | PK |
| actor_user_id | UUID | yes |  |
| actor_role | VARCHAR(40) | yes |  |
| action | VARCHAR(60) | no |  |
| target_type | VARCHAR(40) | yes |  |
| target_id | VARCHAR(64) | yes |  |
| request_id | VARCHAR(64) | yes |  |
| ip_prefix | VARCHAR(64) | yes |  |
| metadata | JSONB | no |  |
| created_at | DATETIME | no |  |

## `consent_records`

| Column | Type | Null | Notes |
|---|---|---|---|
| id | UUID | no | PK |
| user_id | UUID | no | → users.id |
| consent_type | VARCHAR(40) | no |  |
| version | VARCHAR(20) | no |  |
| granted | BOOLEAN | no |  |
| context | JSONB | no |  |
| revoked_at | DATETIME | yes |  |
| created_at | DATETIME | no |  |

## `contact_messages`

| Column | Type | Null | Notes |
|---|---|---|---|
| id | UUID | no | PK |
| name | VARCHAR(80) | no |  |
| email | VARCHAR(320) | no |  |
| topic | VARCHAR(40) | no |  |
| message | VARCHAR(3000) | no |  |
| status | VARCHAR(8) | no |  |
| created_at | DATETIME | no |  |

## `dataset_versions`

| Column | Type | Null | Notes |
|---|---|---|---|
| id | UUID | no | PK |
| dataset_key | VARCHAR(80) | no |  |
| version | VARCHAR(40) | no |  |
| source | VARCHAR(300) | no |  |
| license | VARCHAR(80) | no |  |
| manifest_sha256 | VARCHAR(64) | no |  |
| num_items | INTEGER | no |  |
| label_distribution | JSONB | no |  |
| notes | TEXT | yes |  |
| created_at | DATETIME | no |  |

## `evaluation_metrics`

| Column | Type | Null | Notes |
|---|---|---|---|
| id | UUID | no | PK |
| run_id | UUID | no | → evaluation_runs.id |
| system | VARCHAR(80) | no |  |
| subset | VARCHAR(80) | no |  |
| metric | VARCHAR(40) | no |  |
| value | FLOAT | yes |  |
| ci_low | FLOAT | yes |  |
| ci_high | FLOAT | yes |  |
| n | INTEGER | no |  |
| created_at | DATETIME | no |  |

## `evaluation_runs`

| Column | Type | Null | Notes |
|---|---|---|---|
| id | UUID | no | PK |
| run_key | VARCHAR(120) | no | unique |
| dataset_version_id | UUID | yes | → dataset_versions.id |
| status | VARCHAR(10) | no |  |
| seed | INTEGER | no |  |
| git_commit | VARCHAR(40) | yes |  |
| config | JSONB | no |  |
| environment | JSONB | no |  |
| finished_at | DATETIME | yes |  |
| created_at | DATETIME | no |  |

## `evidence_items`

| Column | Type | Null | Notes |
|---|---|---|---|
| id | UUID | no | PK |
| result_id | UUID | no | → analysis_results.id |
| case_id | UUID | no | → analysis_cases.id |
| owner_id | UUID | no | → users.id |
| engine | VARCHAR(12) | no |  |
| code | VARCHAR(80) | no |  |
| kind | VARCHAR(20) | no |  |
| severity | VARCHAR(8) | no |  |
| score | FLOAT | yes |  |
| start_ms | INTEGER | yes |  |
| end_ms | INTEGER | yes |  |
| span_start | INTEGER | yes |  |
| span_end | INTEGER | yes |  |
| detail | JSONB | no |  |
| created_at | DATETIME | no |  |

## `idempotency_records`

| Column | Type | Null | Notes |
|---|---|---|---|
| id | UUID | no | PK |
| user_id | UUID | no | → users.id |
| key | VARCHAR(80) | no |  |
| scope | VARCHAR(80) | no |  |
| request_hash | VARCHAR(64) | no |  |
| status_code | SMALLINT | no |  |
| response_body | JSONB | no |  |
| expires_at | DATETIME | no |  |
| created_at | DATETIME | no |  |

## `inference_runs`

| Column | Type | Null | Notes |
|---|---|---|---|
| id | UUID | no | PK |
| model_id | VARCHAR(64) | no |  |
| model_version | VARCHAR(64) | no |  |
| job_id | UUID | yes | → analysis_jobs.id |
| case_id | UUID | yes | → analysis_cases.id |
| device | VARCHAR(16) | no |  |
| status | VARCHAR(8) | no |  |
| latency_ms | FLOAT | no |  |
| input_units | FLOAT | yes |  |
| peak_rss_mb | FLOAT | yes |  |
| error_code | VARCHAR(60) | yes |  |
| created_at | DATETIME | no |  |

## `media_files`

| Column | Type | Null | Notes |
|---|---|---|---|
| id | UUID | no | PK |
| case_id | UUID | no | → analysis_cases.id |
| owner_id | UUID | no | → users.id |
| kind | VARCHAR(8) | no |  |
| mime_type | VARCHAR(80) | no |  |
| detected_format | VARCHAR(20) | no |  |
| original_filename | VARCHAR(255) | yes |  |
| size_bytes | BIGINT | no |  |
| sha256 | VARCHAR(64) | no |  |
| storage_key | VARCHAR(255) | yes |  |
| storage_state | VARCHAR(10) | no |  |
| duration_seconds | FLOAT | yes |  |
| width | INTEGER | yes |  |
| height | INTEGER | yes |  |
| metadata | JSONB | no |  |
| original_delete_after | DATETIME | yes |  |
| original_deleted_at | DATETIME | yes |  |
| created_at | DATETIME | no |  |

## `model_registry`

| Column | Type | Null | Notes |
|---|---|---|---|
| id | VARCHAR(64) | no | PK |
| name | VARCHAR(160) | no |  |
| task | VARCHAR(60) | no |  |
| engine | VARCHAR(12) | no |  |
| kind | VARCHAR(14) | no |  |
| license | VARCHAR(60) | no |  |
| source_url | VARCHAR(300) | yes |  |
| spec | JSONB | no |  |
| updated_at | DATETIME | no |  |
| created_at | DATETIME | no |  |

## `model_versions`

| Column | Type | Null | Notes |
|---|---|---|---|
| id | UUID | no | PK |
| model_id | VARCHAR(64) | no | → model_registry.id |
| version | VARCHAR(64) | no |  |
| revision | VARCHAR(64) | yes |  |
| checksum_sha256 | VARCHAR(64) | yes |  |
| availability | VARCHAR(12) | no |  |
| unavailable_reason | VARCHAR(400) | yes |  |
| is_active | BOOLEAN | no |  |
| calibrated | BOOLEAN | no |  |
| reliability | FLOAT | no |  |
| evaluation | JSONB | no |  |
| checked_at | DATETIME | yes |  |
| created_at | DATETIME | no |  |

## `privacy_requests`

| Column | Type | Null | Notes |
|---|---|---|---|
| id | UUID | no | PK |
| user_id | UUID | no |  |
| request_type | VARCHAR(24) | no |  |
| status | VARCHAR(12) | no |  |
| export_storage_key | VARCHAR(255) | yes |  |
| export_expires_at | DATETIME | yes |  |
| completed_at | DATETIME | yes |  |
| detail | JSONB | no |  |
| created_at | DATETIME | no |  |

## `profiles`

| Column | Type | Null | Notes |
|---|---|---|---|
| user_id | UUID | no | PK, → users.id |
| display_name | VARCHAR(80) | no |  |
| locale | VARCHAR(5) | no |  |
| theme | VARCHAR(8) | no |  |
| text_scale | FLOAT | no |  |
| reduced_motion | BOOLEAN | no |  |
| is_minor | BOOLEAN | no |  |
| guardian_consent_at | DATETIME | yes |  |
| updated_at | DATETIME | no |  |

## `roles`

| Column | Type | Null | Notes |
|---|---|---|---|
| id | UUID | no | PK |
| name | VARCHAR(40) | no | unique |
| description | VARCHAR(255) | no |  |
| created_at | DATETIME | no |  |

## `security_events`

| Column | Type | Null | Notes |
|---|---|---|---|
| id | UUID | no | PK |
| user_id | UUID | yes |  |
| event_type | VARCHAR(60) | no |  |
| severity | VARCHAR(10) | no |  |
| request_id | VARCHAR(64) | yes |  |
| ip_prefix | VARCHAR(64) | yes |  |
| detail | JSONB | no |  |
| created_at | DATETIME | no |  |

## `sessions`

| Column | Type | Null | Notes |
|---|---|---|---|
| id | UUID | no | PK |
| user_id | UUID | no | → users.id |
| token_hash | VARCHAR(64) | no | unique |
| csrf_hash | VARCHAR(64) | yes |  |
| client_type | VARCHAR(10) | no |  |
| expires_at | DATETIME | no |  |
| last_seen_at | DATETIME | no |  |
| revoked_at | DATETIME | yes |  |
| mfa_verified_at | DATETIME | yes |  |
| ip_prefix | VARCHAR(64) | yes |  |
| user_agent_hash | VARCHAR(64) | yes |  |
| created_at | DATETIME | no |  |

## `trust_contacts`

| Column | Type | Null | Notes |
|---|---|---|---|
| id | UUID | no | PK |
| owner_id | UUID | no | → users.id |
| contact_user_id | UUID | yes | → users.id |
| label | VARCHAR(60) | no |  |
| status | VARCHAR(10) | no |  |
| invite_code_hash | VARCHAR(64) | yes | unique |
| invite_expires_at | DATETIME | yes |  |
| accepted_at | DATETIME | yes |  |
| revoked_at | DATETIME | yes |  |
| created_at | DATETIME | no |  |

## `user_feedback`

| Column | Type | Null | Notes |
|---|---|---|---|
| id | UUID | no | PK |
| user_id | UUID | no | → users.id |
| case_id | UUID | yes | → analysis_cases.id |
| feedback_type | VARCHAR(20) | no |  |
| comment | VARCHAR(1000) | yes |  |
| status | VARCHAR(8) | no |  |
| created_at | DATETIME | no |  |

## `user_roles`

| Column | Type | Null | Notes |
|---|---|---|---|
| user_id | UUID | no | PK, → users.id |
| role_id | UUID | no | PK, → roles.id |
| granted_by | UUID | yes | → users.id |
| granted_at | DATETIME | no |  |

## `users`

| Column | Type | Null | Notes |
|---|---|---|---|
| id | UUID | no | PK |
| email | VARCHAR(320) | no |  |
| email_normalized | VARCHAR(320) | no | unique |
| password_hash | VARCHAR(255) | no |  |
| status | VARCHAR(16) | no |  |
| mfa_secret_enc | TEXT | yes |  |
| mfa_enabled | BOOLEAN | no |  |
| mfa_last_step | INTEGER | yes |  |
| failed_login_count | INTEGER | no |  |
| locked_until | DATETIME | yes |  |
| last_login_at | DATETIME | yes |  |
| updated_at | DATETIME | no |  |
| created_at | DATETIME | no |  |

## `verification_requests`

| Column | Type | Null | Notes |
|---|---|---|---|
| id | UUID | no | PK |
| requester_id | UUID | no | → users.id |
| contact_id | UUID | no | → trust_contacts.id |
| case_id | UUID | yes | → analysis_cases.id |
| channel | VARCHAR(12) | no |  |
| summary | VARCHAR(280) | no |  |
| status | VARCHAR(18) | no |  |
| challenge_salt | VARCHAR(32) | no |  |
| challenge_hash | VARCHAR(64) | no |  |
| challenge_used | BOOLEAN | no |  |
| attempts | SMALLINT | no |  |
| max_attempts | SMALLINT | no |  |
| expires_at | DATETIME | no |  |
| resolved_at | DATETIME | yes |  |
| created_at | DATETIME | no |  |

## `verification_responses`

| Column | Type | Null | Notes |
|---|---|---|---|
| id | UUID | no | PK |
| request_id | UUID | no | → verification_requests.id |
| responder_user_id | UUID | no | → users.id |
| response | VARCHAR(8) | no |  |
| channel | VARCHAR(12) | no |  |
| created_at | DATETIME | no |  |
