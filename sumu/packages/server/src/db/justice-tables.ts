import type {
  ClaimKind,
  CourtId,
  CurrencyCode,
  ReportCategoryId,
  ReportTrack,
} from '@sumu/economy';
import type { ColumnType, Generated } from 'kysely';
import type { PartyKind } from './economy-tables.ts';

type Json<T> = ColumnType<T, unknown, unknown>;

export type CaseSide = 'plaintiff' | 'defendant';
export type CaseStatus =
  'reply' | 'hearing' | 'judged' | 'appeal' | 'enforcing' | 'closed' | 'settled' | 'withdrawn';
export type CasePartyKind = PartyKind | 'system';

export interface StoredPenalty {
  readonly fineMinor: string;
  readonly tradeBanDays: number;
  readonly custodyHours: number;
}
export interface CaseFacts {
  /** قيمة المخالفة وسوابق اللاعب في الدعوى الجزائية. */
  readonly valueMinor?: string;
  readonly priors?: number;
  readonly findings?: readonly string[];
}

/** القضاء والبلاغات كما في 0011_justice.sql. */
export interface JusticeTables {
  court_cases: {
    id: string;
    world_id: string;
    reference: string;
    court: CourtId;
    claim: ClaimKind;
    subject_id: string;
    title: string;
    plaintiff_kind: CasePartyKind;
    plaintiff_id: string | null;
    plaintiff_name: string;
    defendant_kind: CasePartyKind;
    defendant_id: string | null;
    defendant_name: string;
    currency: CurrencyCode;
    asked_minor: bigint;
    statement: string;
    facts: Json<CaseFacts>;
    reply: string | null;
    admitted: Generated<boolean>;
    replied_at: Date | null;
    status: CaseStatus;
    next_at: Date | null;
    plaintiff_ok: Generated<boolean>;
    defendant_ok: Generated<boolean>;
    appealed_by: CaseSide | null;
    appeal_note: string | null;
    award_minor: bigint | null;
    paid_minor: Generated<bigint>;
    pay_by: Date | null;
    close_reason: string | null;
    created_by: string | null;
    created_at: Date;
    updated_at: Date;
    closed_at: Date | null;
  };
  court_evidence: {
    id: string;
    world_id: string;
    case_id: string;
    side: CaseSide | 'court';
    kind: string;
    ref_id: string;
    title: string;
    detail: string;
    facts: Json<Record<string, string | number | boolean | null>>;
    happened_at: Date;
    created_at: Date;
  };
  court_verdicts: {
    id: string;
    world_id: string;
    case_id: string;
    level: number;
    outcome: 'granted' | 'partial' | 'refused';
    award_minor: bigint;
    reasons: Json<string[]>;
    penalty: Json<StoredPenalty | null>;
    created_at: Date;
  };
  court_events: {
    id: string;
    world_id: string;
    case_id: string;
    body: string;
    created_at: Date;
  };
  court_settlements: {
    id: string;
    world_id: string;
    case_id: string;
    offered_by: CaseSide;
    amount_minor: bigint;
    note: string;
    status: Generated<'open' | 'accepted' | 'declined' | 'expired'>;
    created_at: Date;
    answered_at: Date | null;
  };
  reports: {
    id: string;
    world_id: string;
    reference: string;
    track: ReportTrack;
    category: ReportCategoryId;
    sensitive: Generated<boolean>;
    reporter_id: string;
    target_kind: PartyKind;
    target_id: string;
    target_name: string;
    ref_kind: string | null;
    ref_id: string | null;
    note: string;
    status: 'investigating' | 'review' | 'dismissed' | 'acted';
    findings: Json<string[]>;
    decision: string | null;
    action: 'none' | 'warning' | 'suspension' | 'removal' | 'case' | null;
    case_id: string | null;
    appealed: Generated<boolean>;
    appeal_note: string | null;
    decided_by: string | null;
    next_at: Date | null;
    created_at: Date;
    updated_at: Date;
    closed_at: Date | null;
  };
}
