import type {
  CompanyCardDto,
  MyCompanyDto,
  PaymentRequestDto,
  PayPartyDto,
  PlayerEventDto,
  RouteInput,
} from '@sumu/contracts';
import { type CurrencyCode, formatMinor } from '@sumu/economy';
import { useEffect, useState } from 'react';
import { api, messageOf } from '../lib/api.ts';
import { factor, money } from '../lib/format.ts';
import { useRead, usePreview } from '../lib/queries.ts';
import { t } from '../strings/index.ts';
import { ActionSheet } from '../ui/ActionSheet.tsx';
import { AvatarImage } from '../ui/Avatar.tsx';
import { Field } from '../ui/Field.tsx';
import { Item } from '../ui/Item.tsx';
import { Notice } from '../ui/Notice.tsx';
import { Options } from '../ui/Options.tsx';
import { Card, Detail } from '../ui/Rows.tsx';
import { Segments } from '../ui/Segments.tsx';
import { Skeleton } from '../ui/States.tsx';
import type { TagTone } from '../ui/Tag.tsx';
import { Txt } from '../ui/Txt.tsx';
import { useSelectedAccount } from './account.ts';
import { accountTypeName, maskedNo } from './BalanceCards.tsx';
import { MoneyField, useAmount } from './MoneyField.tsx';
import { CompanyLogo } from './pictures.tsx';
import { type FoundPlayer, PlayerSearch } from './PlayerSearch.tsx';
import { useAct } from './useAct.ts';

export const PAY_TOUCH = [
  'balance',
  'company',
  'notification',
] as const satisfies readonly PlayerEventDto['type'][];

export const REQUEST_TONE: Readonly<Record<PaymentRequestDto['status'], TagTone>> = {
  open: 'mint',
  paid: 'mint',
  cancelled: 'gray',
  expired: 'gold',
};

type PayBody = RouteInput<'previewPay'>['body'];
type PayFrom = PayBody['from'];
type PayTo = PayBody['to'];

/** الأدوار اللي لها صلاحية على خزينة الشركة. القرار النهائي من الخادم وقت العرض. */
const MONEY_ROLES: readonly MyCompanyDto['role'][] = ['owner', 'ceo', 'accountant'];

export function PartyPicture({
  party,
  size = 44,
}: {
  readonly party: PayPartyDto;
  readonly size?: number;
}) {
  return party.kind === 'company' ? (
    <CompanyLogo logo={party.logo ?? 'building'} colour={party.colour ?? '#0B7A5E'} size={size} />
  ) : (
    <AvatarImage avatar={party.avatar ?? 'falcon'} size={size} />
  );
}

/** بحث عن شركة باسمها أو رقم سجلها. */
export function CompanyFinder({
  except,
  onPick,
}: {
  readonly except?: string | undefined;
  readonly onPick: (company: CompanyCardDto) => void;
}) {
  const [text, setText] = useState('');
  const [q, setQ] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setQ(text.trim()), 300);
    return () => clearTimeout(timer);
  }, [text]);
  const query = useRead('findCompany', { query: { q } }, { enabled: q.length >= 2 });
  const items = (query.data?.items ?? []).filter(({ id }) => id !== except);
  return (
    <>
      <Field
        testID="company-search"
        label={t.pay.findCompany}
        labelHidden
        placeholder={t.pay.findCompany}
        icon="search"
        value={text}
        onChangeText={setText}
        autoCorrect={false}
        returnKeyType="search"
        maxLength={40}
      />
      {q.length < 2 ? null : query.isError ? (
        <Notice tone="warning" text={messageOf(query.error)} />
      ) : query.data === undefined ? (
        <Skeleton height={56} />
      ) : items.length === 0 ? (
        <Txt c="inkSoft">{t.pay.noCompany(q)}</Txt>
      ) : (
        items.map((company, index) => (
          <Item
            key={company.id}
            testID={`pay-company-${company.publicNo}`}
            leading={<CompanyLogo logo={company.logo} colour={company.colour} size={44} />}
            title={company.name}
            subtitle={`${company.sectorName}، ${t.pay.companyNo(company.publicNo)}`}
            onPress={() => onPick(company)}
            last={index === items.length - 1}
          />
        ))
      )}
    </>
  );
}

type Source = string;

/** مصادر الدفع: حساباتي، وخزائن الشركات اللي لي صلاحية عليها. */
export function usePaySources(withCompanies: boolean): {
  readonly options: readonly {
    readonly value: Source;
    readonly label: string;
    readonly hint: string;
    readonly side: string;
  }[];
  readonly first: Source | null;
  readonly fromOf: (source: Source) => PayFrom;
} {
  const { accounts, account } = useSelectedAccount();
  const companies = useRead('companies', {}, { enabled: withCompanies });
  const mine = (companies.data?.companies ?? []).filter(
    ({ role, status }) => MONEY_ROLES.includes(role) && status === 'active',
  );
  return {
    options: [
      ...accounts
        .filter(({ status }) => status === 'open')
        .map((item) => ({
          value: `me:${item.id}`,
          label: `${t.pay.me}، ${item.name === '' ? accountTypeName(item) : item.name}`,
          hint: maskedNo(item.last4),
          side: money(item.availableMinor, item.currency),
        })),
      ...(withCompanies ? mine : []).map((company) => ({
        value: `company:${company.id}`,
        label: company.name,
        hint: t.treasury.title,
        side: money(company.cashMinor, company.currency),
      })),
    ],
    first: account === undefined ? null : `me:${account.id}`,
    fromOf: (source) => {
      const [kind, id = ''] = source.split(':');
      return kind === 'company' ? { kind: 'company', id } : { kind: 'me', accountId: id };
    },
  };
}

/** الأرقام من عرض الخادم فقط، والتأكيد يرسل نفس المجموع المعروض. */
export function PaySheet({
  from,
  to,
  onBack,
  onClose,
  onPaid,
}: {
  readonly from: PayFrom;
  readonly to: PayTo;
  readonly onBack?: (() => void) | undefined;
  readonly onClose: () => void;
  readonly onPaid?: ((entryId: string | null) => void) | undefined;
}) {
  const act = useAct();
  const body = { from, to };
  const query = usePreview('previewPay', { body });
  const plan = query.isPlaceholderData ? undefined : query.data;
  const confirm = async () => {
    if (plan === undefined) return;
    const paid = await act.run(
      `pay:${JSON.stringify(body)}`,
      (options) => api('pay', { body: { ...body, totalMinor: plan.totalMinor } }, options),
      { touch: PAY_TOUCH, done: t.pay.paid(plan.to.name), inline: true },
    );
    if (paid === undefined) {
      // تغيّر الرصيد أو السعر بين العرض والتأكيد: نجيب الأرقام الجديدة مع السبب.
      void query.refetch();
      return;
    }
    onPaid?.(paid.entryId);
    onClose();
  };
  return (
    <ActionSheet
      open
      testID="pay-sheet"
      title={t.pay.review}
      onClose={onClose}
      busy={act.busy !== null}
      error={act.error ?? (plan === undefined && query.isError ? messageOf(query.error) : null)}
      action={{
        label: t.pay.confirm,
        disabled: plan === undefined,
        onPress: () => void confirm(),
      }}
      {...(onBack === undefined ? {} : { secondary: { label: t.review.edit, onPress: onBack } })}
    >
      {plan === undefined ? (
        query.isError ? null : (
          <Skeleton height={220} />
        )
      ) : (
        <>
          <Item
            leading={<PartyPicture party={plan.to} />}
            title={plan.to.name}
            subtitle={
              plan.to.kind === 'company'
                ? t.pay.companyNo(plan.to.publicNo)
                : t.transfer.playerNo(plan.to.publicNo)
            }
            last
          />
          <Card>
            <Detail label={t.pay.from} value={plan.from.name} />
            <Detail
              testID="pay-amount"
              label={t.pay.receives(plan.to.name)}
              value={money(plan.amountMinor, plan.currency, { decimals: 'always' })}
              strong
            />
            <Detail
              label={t.pay.fee}
              value={plan.feeMinor === '0' ? t.pay.free : money(plan.feeMinor, plan.currency)}
            />
            {plan.charged.ratePpm === null ? null : (
              <Detail label={t.pay.rate} value={factor(Number(plan.charged.ratePpm))} />
            )}
            <Detail
              testID="pay-charged"
              label={t.pay.charged}
              value={money(plan.charged.minor, plan.charged.currency, { decimals: 'always' })}
              strong
            />
            <Detail
              label={t.pay.after}
              value={money(plan.balanceAfterMinor, plan.charged.currency)}
              last={plan.note === null && plan.mandateLeftMinor === null}
            />
            {plan.mandateLeftMinor === null ? null : (
              <Detail
                label={t.pay.mandateLeft}
                value={money(plan.mandateLeftMinor, plan.currency)}
                last={plan.note === null}
              />
            )}
            {plan.note === null ? null : <Detail label={t.pay.note} value={plan.note} last />}
          </Card>
          <Txt v="label" w="semibold" c="greenLink" center>
            {t.pay.nothingYet}
          </Txt>
        </>
      )}
    </ActionSheet>
  );
}

type Target =
  | { readonly kind: 'company'; readonly company: CompanyCardDto }
  | { readonly kind: 'player'; readonly player: FoundPlayer };

/** مسار الدفع كامل في نافذة وحدة: المستفيد، ثم المبلغ والسبب، ثم المراجعة. */
export function SendMoneySheet({
  treasury,
  onClose,
}: {
  /** الدفع من خزينة شركة بعينها. بدونها يكون من حسابي ولشركة فقط. */
  readonly treasury?: { readonly id: string; readonly currency: CurrencyCode } | undefined;
  readonly onClose: () => void;
}) {
  const [kind, setKind] = useState<Target['kind']>(treasury === undefined ? 'company' : 'player');
  const [target, setTarget] = useState<Target | null>(null);
  if (target !== null) {
    return (
      <SendForm
        target={target}
        treasury={treasury}
        onBack={() => setTarget(null)}
        onClose={onClose}
      />
    );
  }
  return (
    <ActionSheet
      open
      testID="send-money"
      title={treasury === undefined ? t.pay.toCompany : t.treasury.send}
      onClose={onClose}
    >
      {treasury === undefined ? null : (
        <Segments
          label={t.treasury.to}
          value={kind}
          onChange={setKind}
          options={[
            { value: 'player', label: t.pay.toPlayer },
            { value: 'company', label: t.pay.toFirm },
          ]}
        />
      )}
      {kind === 'company' ? (
        <CompanyFinder
          except={treasury?.id}
          onPick={(company) => setTarget({ kind: 'company', company })}
        />
      ) : (
        <PlayerSearch onPick={(player) => setTarget({ kind: 'player', player })} />
      )}
      {treasury === undefined ? null : (
        <Txt v="label" c="inkSoft">
          {t.treasury.rules}
        </Txt>
      )}
    </ActionSheet>
  );
}

function SendForm({
  target,
  treasury,
  onBack,
  onClose,
}: {
  readonly target: Target;
  readonly treasury?: { readonly id: string; readonly currency: CurrencyCode } | undefined;
  readonly onBack: () => void;
  readonly onClose: () => void;
}) {
  const sources = usePaySources(false);
  const [source, setSource] = useState<string | null>(null);
  const currency =
    treasury?.currency ?? (target.kind === 'company' ? target.company.currency : 'SAR');
  const amount = useAmount(currency);
  const [note, setNote] = useState('');
  const [reviewing, setReviewing] = useState(false);
  const chosen = source ?? sources.first;
  const from: PayFrom | null =
    treasury !== undefined
      ? { kind: 'company', id: treasury.id }
      : chosen === null
        ? null
        : sources.fromOf(chosen);
  const name = target.kind === 'company' ? target.company.name : target.player.displayName;
  if (reviewing && from !== null && amount.minor !== null) {
    const common = { amountMinor: amount.minor.toString(), note: note.trim() || null };
    return (
      <PaySheet
        from={from}
        to={
          target.kind === 'company'
            ? { kind: 'company', id: target.company.id, ...common }
            : { kind: 'player', publicNo: target.player.publicNo, ...common }
        }
        onBack={() => setReviewing(false)}
        onClose={onClose}
      />
    );
  }
  return (
    <ActionSheet
      open
      testID="send-form"
      title={name}
      onClose={onClose}
      action={{
        label: t.pay.review,
        disabled: amount.minor === null || from === null,
        onPress: () => setReviewing(true),
      }}
      secondary={{ label: t.common.back, onPress: onBack }}
    >
      <MoneyField
        testID="pay-value"
        label={t.pay.amount}
        input={amount}
        presets={[100_00n, 1_000_00n, 10_000_00n].map((minor) => ({
          minor,
          label: formatMinor(minor, currency, { decimals: 'auto' }),
        }))}
      />
      <Field
        testID="pay-note"
        label={t.pay.note}
        hint={t.pay.noteHint}
        value={note}
        onChangeText={setNote}
        maxLength={80}
      />
      {treasury !== undefined || sources.options.length < 2 ? null : (
        <Options
          testID="pay-source"
          label={t.pay.from}
          value={chosen}
          onChange={setSource}
          options={sources.options}
        />
      )}
    </ActionSheet>
  );
}
