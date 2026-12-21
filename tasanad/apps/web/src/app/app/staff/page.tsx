'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import {
  ALL_PERMISSIONS,
  DEFAULT_MAX_DISCOUNT_BP,
  PERMISSIONS,
  ROLE_LABELS,
  ROLE_PERMISSIONS,
  normalizeDigits,
  type MerchantRole,
  type Permission,
} from '@tasanad/domain';
import { useI18n } from '@/i18n';
import { api, ApiError } from '@/lib/api';
import { useMe } from '@/lib/session';
import { useDashboard } from '@/lib/merchant';
import { Alert, Badge, Button, Card, Empty, ErrorState, Field, Input, Loading, Modal, PageHeader, Select, Table, Td, cx } from '@/components/ui';

type InviteRole = Exclude<MerchantRole, 'OWNER'>;

interface Member {
  id: string;
  userId: string;
  fullName: string;
  phone: string;
  role: MerchantRole;
  jobTitle: string | null;
  branchIds: string[] | null;
  maxDiscountBp: number;
  customDiscount: boolean;
  granted: string[];
  revoked: string[];
  permissions: string[];
  status: 'ACTIVE' | 'DISABLED' | 'INVITED';
  isSelf: boolean;
  createdAt: string;
}

interface Invitation {
  id: string;
  phone: string;
  fullName: string;
  role: InviteRole;
  jobTitle: string | null;
  branchIds: string[] | null;
  maxDiscountBp: number | null;
  granted: string[];
  revoked: string[];
  expiresAt: string;
  expired: boolean;
  sendCount: number;
  lastSentAt: string;
  createdAt: string;
}

interface Roster {
  members: Member[];
  invitations: Invitation[];
}

const INVITE_ROLES: InviteRole[] = ['GENERAL_MANAGER', 'BRANCH_MANAGER', 'CASHIER', 'KITCHEN', 'RECEPTIONIST', 'ACCOUNTANT', 'INVENTORY_MANAGER', 'MARKETING_MANAGER', 'EMPLOYEE', 'CUSTOM'];

/** تجميع الصلاحيات للعرض فقط. أي صلاحية جديدة غير مجمّعة تظهر تحت «أخرى». */
const GROUPS: { ar: string; en: string; perms: Permission[] }[] = [
  { ar: 'البيع والصندوق', en: 'Sales & cash drawer', perms: ['pos.sell', 'pos.refund', 'pos.discount', 'pos.cancel_order', 'pos.shift_manage', 'pos.shift_approve'] },
  { ar: 'الطلبات والتشغيل', en: 'Orders & operations', perms: ['orders.view', 'orders.manage', 'kitchen.operate', 'bookings.manage', 'devices.manage', 'cameras.view', 'cameras.manage'] },
  { ar: 'المنتجات والمخزون', en: 'Products & inventory', perms: ['catalog.view', 'catalog.manage', 'inventory.view', 'inventory.manage'] },
  { ar: 'المشتريات والموردون', en: 'Purchasing & suppliers', perms: ['purchasing.view', 'purchasing.manage', 'purchasing.approve', 'purchasing.receive', 'purchasing.pay'] },
  { ar: 'التقارير والمالية', en: 'Reports & finance', perms: ['reports.sales', 'reports.profit', 'reports.cost', 'accounting.view', 'accounting.manage', 'data.export'] },
  { ar: 'المصروفات', en: 'Expenses', perms: ['expenses.view', 'expenses.create', 'expenses.approve', 'expenses.manage'] },
  { ar: 'العملاء والتسويق', en: 'Customers & marketing', perms: ['customers.view', 'customers.manage', 'marketing.manage'] },
  { ar: 'بطاقات الهدايا', en: 'Gift cards', perms: ['giftcards.view', 'giftcards.sell', 'giftcards.manage'] },
  { ar: 'الإدارة', en: 'Administration', perms: ['staff.view', 'staff.manage', 'branches.manage', 'settings.manage', 'billing.manage'] },
];
const GROUPED = new Set(GROUPS.flatMap((g) => g.perms));
const OTHER = ALL_PERMISSIONS.filter((p) => !GROUPED.has(p));

/** ‎+966512345678 ← 0512345678 */
const localPhone = (p: string) => (p.startsWith('+966') ? `0${p.slice(4)}` : p);
const pct = (bp: number) => `${Number((bp / 100).toFixed(2))}%`;

function useActor() {
  const me = useMe();
  const a = me.data?.active;
  return useMemo(
    () => ({
      perms: new Set(a?.permissions ?? []),
      maxDiscountBp: a?.maxDiscountBp ?? 0,
      branchIds: a?.branchIds ?? null,
    }),
    [a],
  );
}

type Actor = ReturnType<typeof useActor>;

/** نفس قواعد الخادم، للإخفاء والتنبيه فقط (الخادم يرفض أي تجاوز مهما أرسلت الواجهة). */
function canManage(actor: Actor, m: Member) {
  if (m.isSelf || m.role === 'OWNER') return false;
  if (m.permissions.some((p) => !actor.perms.has(p))) return false;
  if (actor.branchIds) {
    if (!m.branchIds || m.branchIds.some((b) => !actor.branchIds!.includes(b))) return false;
  }
  return true;
}

export default function StaffPage() {
  const { t, date } = useI18n();
  const actor = useActor();
  const dash = useDashboard();
  const can = actor.perms.has('staff.manage');
  const q = useQuery<Roster>({ queryKey: ['staff'], queryFn: () => api('/staff') });
  const [inviting, setInviting] = useState(false);
  const [editing, setEditing] = useState<Member | null>(null);
  const [toggling, setToggling] = useState<Member | null>(null);
  const [revoking, setRevoking] = useState<Invitation | null>(null);
  const [link, setLink] = useState<{ link: string; expiresAt: string; name: string; phone: string } | null>(null);
  const [rowError, setRowError] = useState<unknown>(null);
  const [resending, setResending] = useState<string | null>(null);
  const qc = useQueryClient();

  const branchName = useMemo(() => new Map((dash.data?.branches ?? []).map((b) => [b.id, b.nameAr])), [dash.data]);
  const branchesText = (ids: string[] | null) => {
    if (!ids) return t('كل الفروع', 'All branches');
    const known = ids.map((id) => branchName.get(id)).filter(Boolean) as string[];
    const rest = ids.length - known.length;
    return [...known, ...(rest > 0 ? [t(`+${rest} فرع`, `+${rest} more`)] : [])].join('، ');
  };

  async function resend(inv: Invitation) {
    setResending(inv.id);
    setRowError(null);
    try {
      const r = await api<{ link: string; expiresAt: string }>(`/staff/invitations/${inv.id}/resend`, { method: 'POST' });
      setLink({ ...r, name: inv.fullName, phone: inv.phone });
      void qc.invalidateQueries({ queryKey: ['staff'] });
    } catch (e) {
      setRowError(e);
    } finally {
      setResending(null);
    }
  }

  return (
    <>
      <PageHeader
        title={t('الموظفون', 'Staff')}
        subtitle={t(
          'أضف موظفيك بلا حد وبدون أي رسوم إضافية، وحدد لكل واحد دوره وفروعه وصلاحياته وحد الخصم.',
          'Add as many staff as you need at no extra cost, and set each one’s role, branches, permissions and discount limit.',
        )}
        actions={
          can && (
            <Button onClick={() => setInviting(true)} data-testid="invite-staff">
              {t('دعوة موظف', 'Invite staff')}
            </Button>
          )
        }
      />
      {!!rowError && (
        <div className="mb-4">
          <ErrorState error={rowError} />
        </div>
      )}
      {q.isPending ? (
        <Loading />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : (
        <div className="space-y-6">
          <Card title={t('الفريق', 'Team')} className="overflow-hidden">
            {q.data.members.length === 0 ? (
              <Empty title={t('ما فيه موظفين للحين', 'No staff yet')} />
            ) : (
              <Table head={[t('الموظف', 'Member'), t('الدور', 'Role'), t('الفروع', 'Branches'), t('حد الخصم', 'Discount limit'), t('الحالة', 'Status'), '']}>
                {q.data.members.map((m) => {
                  const manageable = can && canManage(actor, m);
                  return (
                    <tr key={m.id} className="border-t border-border" data-testid="member-row" data-phone={m.phone}>
                      <Td>
                        <span className="block font-semibold">
                          <bdi>{m.fullName}</bdi>
                          {m.isSelf && <span className="ms-2 text-xs font-normal text-muted">({t('أنت', 'you')})</span>}
                        </span>
                        <bdi className="num text-xs text-muted">{localPhone(m.phone)}</bdi>
                      </Td>
                      <Td>
                        <span className="block">{t(ROLE_LABELS[m.role].ar, ROLE_LABELS[m.role].en)}</span>
                        {m.jobTitle && <span className="block text-xs text-muted">{m.jobTitle}</span>}
                        {(m.granted.length > 0 || m.revoked.length > 0) && (
                          <span className="mt-1 block text-xs text-muted" data-testid="custom-perms">
                            {t('صلاحيات مخصصة', 'Custom permissions')}
                            {m.granted.length > 0 && <span className="num ms-1 text-success">+{m.granted.length}</span>}
                            {m.revoked.length > 0 && <span className="num ms-1 text-danger">−{m.revoked.length}</span>}
                          </span>
                        )}
                      </Td>
                      <Td className="text-sm">{branchesText(m.branchIds)}</Td>
                      <Td>
                        <span className="num">{pct(m.maxDiscountBp)}</span>
                        {m.customDiscount && <span className="block text-xs text-muted">{t('مخصص', 'Custom')}</span>}
                      </Td>
                      <Td>
                        {m.status === 'ACTIVE' ? (
                          <Badge tone="success">{t('نشط', 'Active')}</Badge>
                        ) : (
                          <Badge tone="danger">{t('موقوف', 'Disabled')}</Badge>
                        )}
                      </Td>
                      <Td className="whitespace-nowrap text-end">
                        {manageable && (
                          <span className="inline-flex gap-1">
                            {m.status === 'ACTIVE' && (
                              <Button size="sm" variant="ghost" onClick={() => setEditing(m)} data-testid="member-edit">
                                {t('تعديل', 'Edit')}
                              </Button>
                            )}
                            <Button size="sm" variant="ghost" onClick={() => setToggling(m)} data-testid={m.status === 'ACTIVE' ? 'member-disable' : 'member-enable'}>
                              {m.status === 'ACTIVE' ? t('إيقاف', 'Disable') : t('تفعيل', 'Enable')}
                            </Button>
                          </span>
                        )}
                      </Td>
                    </tr>
                  );
                })}
              </Table>
            )}
          </Card>

          {(q.data.invitations.length > 0 || can) && (
            <Card title={t('دعوات بانتظار القبول', 'Pending invitations')} className="overflow-hidden">
              {q.data.invitations.length === 0 ? (
                <p className="text-sm text-muted">{t('ما فيه دعوات معلّقة.', 'No pending invitations.')}</p>
              ) : (
                <Table head={[t('المدعو', 'Invitee'), t('الدور', 'Role'), t('الفروع', 'Branches'), t('الصلاحية', 'Valid until'), '']}>
                  {q.data.invitations.map((i) => (
                    <tr key={i.id} className="border-t border-border" data-testid="invitation-row">
                      <Td>
                        <bdi className="block font-semibold">{i.fullName}</bdi>
                        <bdi className="num text-xs text-muted">{localPhone(i.phone)}</bdi>
                      </Td>
                      <Td>{t(ROLE_LABELS[i.role].ar, ROLE_LABELS[i.role].en)}</Td>
                      <Td className="text-sm">{branchesText(i.branchIds)}</Td>
                      <Td>{i.expired ? <Badge tone="warning">{t('منتهية', 'Expired')}</Badge> : <span className="text-sm">{date(i.expiresAt, true)}</span>}</Td>
                      <Td className="whitespace-nowrap text-end">
                        {can && (
                          <span className="inline-flex gap-1">
                            <Button size="sm" variant="ghost" loading={resending === i.id} onClick={() => resend(i)} data-testid="invitation-resend">
                              {t('رابط جديد', 'New link')}
                            </Button>
                            <Button size="sm" variant="ghost" onClick={() => setRevoking(i)} data-testid="invitation-revoke">
                              {t('إلغاء', 'Revoke')}
                            </Button>
                          </span>
                        )}
                      </Td>
                    </tr>
                  ))}
                </Table>
              )}
            </Card>
          )}
        </div>
      )}
      {inviting && (
        <InviteModal
          actor={actor}
          onClose={() => setInviting(false)}
          onCreated={(r) => {
            setInviting(false);
            setLink(r);
          }}
        />
      )}
      {editing && <EditModal actor={actor} member={editing} onClose={() => setEditing(null)} />}
      {toggling && <ToggleModal member={toggling} onClose={() => setToggling(null)} />}
      {revoking && <RevokeModal invitation={revoking} onClose={() => setRevoking(null)} />}
      {link && <LinkModal {...link} onClose={() => setLink(null)} />}
    </>
  );
}

// ───────────── محرر الدور والصلاحيات ─────────────

interface GrantsState {
  role: InviteRole;
  jobTitle: string;
  allBranches: boolean;
  branchIds: string[];
  customDiscount: boolean;
  discountPct: string;
  perms: Set<Permission>;
}

function initialGrants(actor: Actor, from?: Member): GrantsState {
  if (from) {
    return {
      role: from.role as InviteRole,
      jobTitle: from.jobTitle ?? '',
      allBranches: !from.branchIds,
      branchIds: from.branchIds ?? [],
      customDiscount: from.customDiscount,
      discountPct: String(from.maxDiscountBp / 100),
      perms: new Set(from.permissions as Permission[]),
    };
  }
  return {
    role: 'CASHIER',
    jobTitle: '',
    allBranches: !actor.branchIds,
    branchIds: actor.branchIds ? [...actor.branchIds] : [],
    customDiscount: false,
    discountPct: String(DEFAULT_MAX_DISCOUNT_BP.CASHIER / 100),
    perms: new Set(ROLE_PERMISSIONS.CASHIER),
  };
}

/** يحول حالة المحرر لجسم الطلب: الصلاحيات تُرسل كفرق عن صلاحيات الدور. */
function toBody(g: GrantsState) {
  const base = new Set(ROLE_PERMISSIONS[g.role]);
  const granted = [...g.perms].filter((p) => !base.has(p)).sort();
  const revoked = [...base].filter((p) => !g.perms.has(p)).sort();
  const n = Number(normalizeDigits(g.discountPct).replace(',', '.'));
  return {
    role: g.role,
    jobTitle: g.jobTitle.trim() || null,
    branchIds: g.allBranches ? null : g.branchIds,
    maxDiscountBp: g.customDiscount ? Math.round(n * 100) : null,
    granted,
    revoked,
  };
}

function grantsProblem(g: GrantsState, actor: Actor, t: (ar: string, en: string) => string): string | null {
  if (!g.allBranches && g.branchIds.length === 0) return t('اختر فرع واحد على الأقل', 'Choose at least one branch');
  if (g.customDiscount) {
    const n = Number(normalizeDigits(g.discountPct).replace(',', '.'));
    if (!Number.isFinite(n) || n < 0 || n > 100) return t('حد الخصم بين ٠ و١٠٠٪', 'Discount limit must be between 0 and 100%');
    if (Math.round(n * 100) > actor.maxDiscountBp) return t(`حد الخصم أعلى من حدّك (${pct(actor.maxDiscountBp)})`, `Discount limit is above your own (${pct(actor.maxDiscountBp)})`);
  }
  const over = [...g.perms].filter((p) => !actor.perms.has(p));
  if (over.length) return t('فيه صلاحيات ما عندك، شيلها أو اختر دور ثاني', 'Some permissions are above yours; remove them or pick another role');
  return null;
}

function GrantsEditor({ value, onChange, actor }: { value: GrantsState; onChange: (g: GrantsState) => void; actor: Actor }) {
  const { t } = useI18n();
  const dash = useDashboard();
  const branches = (dash.data?.branches ?? []).filter((b) => !actor.branchIds || actor.branchIds.includes(b.id));
  const base = new Set(ROLE_PERMISSIONS[value.role]);
  const set = (patch: Partial<GrantsState>) => onChange({ ...value, ...patch });

  function pickRole(role: InviteRole) {
    set({ role, perms: new Set(ROLE_PERMISSIONS[role]), customDiscount: false, discountPct: String(DEFAULT_MAX_DISCOUNT_BP[role] / 100) });
  }
  function toggle(p: Permission, on: boolean) {
    const next = new Set(value.perms);
    if (on) next.add(p);
    else next.delete(p);
    set({ perms: next });
  }

  const row = (p: Permission) => {
    const on = value.perms.has(p);
    const added = on && !base.has(p);
    const removed = !on && base.has(p);
    const locked = !on && !actor.perms.has(p);
    return (
      <label key={p} className={cx('flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm', locked ? 'opacity-50' : 'hover:bg-surface-2')}>
        <input type="checkbox" className="size-4 accent-[var(--primary)]" checked={on} disabled={locked} onChange={(e) => toggle(p, e.target.checked)} data-testid={`perm-${p}`} />
        <span className="min-w-0 flex-1">{t(PERMISSIONS[p].ar, PERMISSIONS[p].en)}</span>
        {added && <span className="text-xs font-semibold text-success">{t('مضافة', 'added')}</span>}
        {removed && <span className="text-xs font-semibold text-danger">{t('مسحوبة', 'removed')}</span>}
      </label>
    );
  };

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t('الدور', 'Role')} htmlFor="role" hint={t('تغيير الدور يرجّع الصلاحيات لافتراضي الدور', 'Changing the role resets permissions to its defaults')}>
          <Select id="role" value={value.role} onChange={(e) => pickRole(e.target.value as InviteRole)} data-testid="staff-role">
            {INVITE_ROLES.map((r) => {
              const above = ROLE_PERMISSIONS[r].some((p) => !actor.perms.has(p));
              return (
                <option key={r} value={r} disabled={above && r !== value.role}>
                  {t(ROLE_LABELS[r].ar, ROLE_LABELS[r].en)}
                  {above ? t(' (أعلى من صلاحياتك)', ' (above your access)') : ''}
                </option>
              );
            })}
          </Select>
        </Field>
        <Field label={t('المسمى الوظيفي (اختياري)', 'Job title (optional)')} htmlFor="job">
          <Input id="job" value={value.jobTitle} maxLength={80} onChange={(e) => set({ jobTitle: e.target.value })} data-testid="staff-job" />
        </Field>
      </div>

      <fieldset>
        <legend className="mb-2 text-sm font-semibold">{t('الفروع', 'Branches')}</legend>
        <div className="flex flex-wrap gap-x-4 gap-y-2 text-sm">
          <label className={cx('flex items-center gap-2', actor.branchIds && 'opacity-50')}>
            <input type="radio" name="scope" checked={value.allBranches} disabled={!!actor.branchIds} onChange={() => set({ allBranches: true })} data-testid="scope-all" />
            {t('كل الفروع (والفروع الجديدة)', 'All branches (including new ones)')}
          </label>
          <label className="flex items-center gap-2">
            <input type="radio" name="scope" checked={!value.allBranches} onChange={() => set({ allBranches: false })} data-testid="scope-some" />
            {t('فروع محددة', 'Selected branches')}
          </label>
        </div>
        {!value.allBranches && (
          <div className="mt-2 grid gap-1 sm:grid-cols-2">
            {branches.map((b) => (
              <label key={b.id} className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm hover:bg-surface-2">
                <input
                  type="checkbox"
                  className="size-4 accent-[var(--primary)]"
                  checked={value.branchIds.includes(b.id)}
                  onChange={(e) => set({ branchIds: e.target.checked ? [...value.branchIds, b.id] : value.branchIds.filter((x) => x !== b.id) })}
                  data-testid="staff-branch"
                />
                {b.nameAr}
              </label>
            ))}
          </div>
        )}
      </fieldset>

      <fieldset>
        <legend className="mb-2 text-sm font-semibold">{t('حد الخصم', 'Discount limit')}</legend>
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <label className="flex items-center gap-2">
            <input type="checkbox" className="size-4 accent-[var(--primary)]" checked={value.customDiscount} onChange={(e) => set({ customDiscount: e.target.checked })} data-testid="discount-custom" />
            {t('حد مخصص', 'Custom limit')}
          </label>
          {value.customDiscount ? (
            <span className="flex items-center gap-1">
              <Input
                aria-label={t('حد الخصم بالنسبة', 'Discount limit percent')}
                dir="ltr"
                inputMode="decimal"
                className="num h-9 w-24 text-center"
                value={value.discountPct}
                onChange={(e) => set({ discountPct: e.target.value })}
                data-testid="discount-pct"
              />
              <span>%</span>
            </span>
          ) : (
            <span className="text-muted">
              {t('افتراضي الدور: ', 'Role default: ')}
              <span className="num">{pct(DEFAULT_MAX_DISCOUNT_BP[value.role])}</span>
            </span>
          )}
        </div>
        <p className="mt-1 text-xs text-muted">{t('يُطبَّق إذا كانت عنده صلاحية تطبيق الخصومات.', 'Applies when the member can apply discounts.')}</p>
      </fieldset>

      <fieldset>
        <legend className="mb-2 text-sm font-semibold">{t('الصلاحيات', 'Permissions')}</legend>
        <div className="space-y-3">
          {[...GROUPS, ...(OTHER.length ? [{ ar: 'أخرى', en: 'Other', perms: OTHER }] : [])].map((g) => (
            <div key={g.en}>
              <p className="mb-1 text-xs font-semibold text-muted">{t(g.ar, g.en)}</p>
              <div className="grid gap-x-2 sm:grid-cols-2">{g.perms.map(row)}</div>
            </div>
          ))}
        </div>
      </fieldset>
    </div>
  );
}

// ───────────── النوافذ ─────────────

function InviteModal({ actor, onClose, onCreated }: { actor: Actor; onClose: () => void; onCreated: (r: { link: string; expiresAt: string; name: string; phone: string }) => void }) {
  const { t, locale } = useI18n();
  const qc = useQueryClient();
  const [phone, setPhone] = useState('');
  const [fullName, setFullName] = useState('');
  const [grants, setGrants] = useState(() => initialGrants(actor));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const p = normalizeDigits(phone).replace(/[\s-]/g, '');
    if (!/^(?:\+?966|0)?5\d{8}$/.test(p)) return setError(t('رقم الجوال لازم يكون سعودي ويبدأ بـ 05', 'Enter a Saudi mobile number starting with 05'));
    if (fullName.trim().length < 2) return setError(t('اكتب اسم الموظف', 'Enter the member’s name'));
    const problem = grantsProblem(grants, actor, t);
    if (problem) return setError(problem);
    setBusy(true);
    try {
      const r = await api<{ id: string; link: string; expiresAt: string }>('/staff/invitations', { body: { phone: p, fullName: fullName.trim(), ...toBody(grants) } });
      await qc.invalidateQueries({ queryKey: ['staff'] });
      onCreated({ link: r.link, expiresAt: r.expiresAt, name: fullName.trim(), phone: p });
    } catch (err) {
      setError(err instanceof ApiError ? err.text(locale) : t('صار خطأ', 'Error'));
      setBusy(false);
    }
  }

  return (
    <Modal open wide onClose={busy ? () => undefined : onClose} title={t('دعوة موظف', 'Invite a staff member')}>
      <form onSubmit={submit} className="space-y-4" noValidate>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('جوال الموظف', 'Mobile number')} htmlFor="phone" hint={t('يوصله رمز تحقق على هذا الرقم', 'A verification code goes to this number')}>
            <Input id="phone" dir="ltr" inputMode="tel" autoComplete="off" placeholder="05XXXXXXXX" value={phone} onChange={(e) => setPhone(e.target.value)} data-testid="invite-phone" />
          </Field>
          <Field label={t('اسم الموظف', 'Full name')} htmlFor="fname">
            <Input id="fname" value={fullName} maxLength={120} onChange={(e) => setFullName(e.target.value)} data-testid="invite-name" />
          </Field>
        </div>
        <GrantsEditor value={grants} onChange={setGrants} actor={actor} />
        {error && <Alert tone="danger">{error}</Alert>}
        <div className="flex gap-2">
          <Button type="submit" loading={busy} data-testid="invite-submit">
            {t('أنشئ الدعوة', 'Create invitation')}
          </Button>
          <Button type="button" variant="secondary" onClick={onClose} disabled={busy}>
            {t('تراجع', 'Cancel')}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function EditModal({ actor, member, onClose }: { actor: Actor; member: Member; onClose: () => void }) {
  const { t, locale } = useI18n();
  const qc = useQueryClient();
  const [grants, setGrants] = useState(() => initialGrants(actor, member));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    setError(null);
    const problem = grantsProblem(grants, actor, t);
    if (problem) return setError(problem);
    setBusy(true);
    try {
      await api(`/staff/${member.id}`, { method: 'PUT', body: toBody(grants) });
      await qc.invalidateQueries({ queryKey: ['staff'] });
      onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.text(locale) : t('صار خطأ', 'Error'));
      setBusy(false);
    }
  }

  return (
    <Modal open wide onClose={busy ? () => undefined : onClose} title={`${t('تعديل', 'Edit')}: ${member.fullName}`}>
      <div className="space-y-4">
        <GrantsEditor value={grants} onChange={setGrants} actor={actor} />
        <p className="text-xs text-muted">{t('التعديل يسري من الطلب التالي للموظف.', 'Changes apply from the member’s next request.')}</p>
        {error && <Alert tone="danger">{error}</Alert>}
        <div className="flex gap-2">
          <Button loading={busy} onClick={save} data-testid="member-save">
            {t('احفظ', 'Save')}
          </Button>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            {t('تراجع', 'Cancel')}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

function ToggleModal({ member, onClose }: { member: Member; onClose: () => void }) {
  const { t, locale } = useI18n();
  const qc = useQueryClient();
  const disabling = member.status === 'ACTIVE';
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function go() {
    setBusy(true);
    setError(null);
    try {
      await api(`/staff/${member.id}/${disabling ? 'disable' : 'enable'}`, { method: 'POST' });
      await qc.invalidateQueries({ queryKey: ['staff'] });
      onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.text(locale) : t('صار خطأ', 'Error'));
      setBusy(false);
    }
  }
  return (
    <Modal open onClose={busy ? () => undefined : onClose} title={disabling ? t('إيقاف الموظف', 'Disable member') : t('تفعيل الموظف', 'Enable member')}>
      <p className="text-sm">
        {disabling
          ? t(
              `بيتوقف وصول ${member.fullName} للمنشأة من طلبه التالي، وسجلاته وعملياته السابقة تبقى محفوظة. تقدر تفعّله متى ما بغيت.`,
              `${member.fullName} loses access from their next request. Their history stays intact, and you can re-enable them any time.`,
            )
          : t(`يرجع ${member.fullName} بنفس دوره وصلاحياته السابقة.`, `${member.fullName} returns with the same role and permissions.`)}
      </p>
      {error && (
        <div className="mt-3">
          <Alert tone="danger">{error}</Alert>
        </div>
      )}
      <div className="mt-5 flex gap-2">
        <Button variant={disabling ? 'danger' : 'primary'} loading={busy} onClick={go} data-testid="confirm-toggle">
          {disabling ? t('أوقفه', 'Disable') : t('فعّله', 'Enable')}
        </Button>
        <Button variant="secondary" onClick={onClose} disabled={busy}>
          {t('تراجع', 'Cancel')}
        </Button>
      </div>
    </Modal>
  );
}

function RevokeModal({ invitation, onClose }: { invitation: Invitation; onClose: () => void }) {
  const { t, locale } = useI18n();
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function go() {
    setBusy(true);
    setError(null);
    try {
      await api(`/staff/invitations/${invitation.id}`, { method: 'DELETE' });
      await qc.invalidateQueries({ queryKey: ['staff'] });
      onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.text(locale) : t('صار خطأ', 'Error'));
      setBusy(false);
    }
  }
  return (
    <Modal open onClose={busy ? () => undefined : onClose} title={t('إلغاء الدعوة', 'Revoke invitation')}>
      <p className="text-sm">{t(`رابط دعوة ${invitation.fullName} بيتوقف فورًا.`, `${invitation.fullName}’s invitation link stops working immediately.`)}</p>
      {error && (
        <div className="mt-3">
          <Alert tone="danger">{error}</Alert>
        </div>
      )}
      <div className="mt-5 flex gap-2">
        <Button variant="danger" loading={busy} onClick={go} data-testid="confirm-revoke">
          {t('ألغِ الدعوة', 'Revoke')}
        </Button>
        <Button variant="secondary" onClick={onClose} disabled={busy}>
          {t('تراجع', 'Cancel')}
        </Button>
      </div>
    </Modal>
  );
}

/** الرابط يظهر مرة وحدة: الخادم يحفظ بصمته فقط، فإذا ضاع يُطلب رابط جديد. */
function LinkModal({ link, expiresAt, name, phone, onClose }: { link: string; expiresAt: string; name: string; phone: string; onClose: () => void }) {
  const { t, date } = useI18n();
  const me = useMe();
  const tenant = me.data?.memberships.find((m) => m.tenantId === me.data?.activeTenantId);
  const [copied, setCopied] = useState<'yes' | 'no' | null>(null);
  const intl = phone.replace(/^\+/, '').replace(/^0(5\d{8})$/, '966$1');
  const message = t(`حيّاك! ${tenant?.nameAr ?? ''} يدعوك تنضم لفريقه في تسنّد. افتح الرابط من جوالك: ${link}`, `Hi! ${tenant?.nameEn ?? tenant?.nameAr ?? ''} invites you to join their team on Tasanad. Open this link on your phone: ${link}`);

  async function copy() {
    try {
      await navigator.clipboard.writeText(link);
      setCopied('yes');
    } catch {
      setCopied('no');
    }
  }

  return (
    <Modal open onClose={onClose} title={t('الدعوة جاهزة', 'Invitation ready')}>
      <div className="space-y-4">
        <p className="text-sm">
          {t(`أرسل هذا الرابط لـ ${name}. يفتحه من جواله ويأكد رقمه برمز تحقق، وبعدها يدخل مباشرة.`, `Send this link to ${name}. They open it on their phone, confirm their number with a code, and they’re in.`)}
        </p>
        <Input readOnly dir="ltr" value={link} onFocus={(e) => e.currentTarget.select()} className="num text-xs" data-testid="invite-link" />
        <p className="text-xs text-muted">
          {t('لمرة واحدة وصالح حتى ', 'Single use, valid until ')}
          {date(expiresAt, true)}
          {t('. ما نحفظ الرابط عندنا؛ إذا ضاع اطلب رابط جديد من قائمة الدعوات.', '. We don’t keep the link; if it’s lost, create a new one from the invitations list.')}
        </p>
        {copied === 'no' && <Alert tone="warning">{t('ما قدرنا ننسخ تلقائيًا، حدد الرابط وانسخه يدويًا.', 'Could not copy automatically; select the link and copy it.')}</Alert>}
        <div className="flex flex-wrap gap-2">
          <Button onClick={copy} data-testid="copy-link">
            {copied === 'yes' ? t('نُسخ الرابط', 'Link copied') : t('انسخ الرابط', 'Copy link')}
          </Button>
          <a
            href={`https://wa.me/${intl}?text=${encodeURIComponent(message)}`}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex h-11 items-center justify-center gap-2 rounded-xl border border-border bg-surface px-4 text-sm font-semibold text-text transition hover:bg-surface-2"
          >
            {t('افتح واتساب برسالة جاهزة', 'Open WhatsApp with a message')}
          </a>
          <Button variant="secondary" onClick={onClose}>
            {t('تم', 'Done')}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
