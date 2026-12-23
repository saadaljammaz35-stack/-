import type { HomeDto } from '@sumu/contracts';
import { colors, type IconName, radius } from '@sumu/ui';
import { type Href, useRouter } from 'expo-router';
import { type ReactNode, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useSelectedAccount } from '../../../../features/account.ts';
import { AccountSheet } from '../../../../features/AccountSheet.tsx';
import { BankCard, useCardWidth } from '../../../../features/BalanceCards.tsx';
import { EntryRow } from '../../../../features/EntryRow.tsx';
import { useHidden, useToggleHidden } from '../../../../features/phone.ts';
import { preview } from '../../../../features/preview.ts';
import { useServerNow } from '../../../../lib/clock.ts';
import { spokenMoney } from '../../../../lib/format.ts';
import { useHome, useRecentEntries } from '../../../../lib/queries.ts';
import { t } from '../../../../strings/index.ts';
import { Icon } from '../../../../ui/Icon.tsx';
import { IconButton } from '../../../../ui/IconButton.tsx';
import { useLayout } from '../../../../ui/layout.ts';
import { Money } from '../../../../ui/Money.tsx';
import { Press } from '../../../../ui/Press.tsx';
import { Section } from '../../../../ui/Rows.tsx';
import { Screen } from '../../../../ui/Screen.tsx';
import { Empty, LoadError, Skeleton } from '../../../../ui/States.tsx';
import { Txt } from '../../../../ui/Txt.tsx';

export default function BankHome() {
  const router = useRouter();
  const home = useHome().data;
  const { accounts, account, query, choose } = useSelectedAccount();
  const recent = useRecentEntries(account?.id);
  const hidden = useHidden();
  const toggle = useToggleHidden();
  const now = useServerNow();
  const { margin } = useLayout();
  const cardWidth = useCardWidth();
  const [choosing, setChoosing] = useState(false);
  if (home === undefined) return null;

  const demo = home.world.kind === 'demo';
  const entries = recent.data?.items ?? [];

  return (
    <Screen
      testID="bank"
      title={t.bank.title}
      fallback="/"
      background={colors.bankPaper}
      style={styles.flush}
      nav={<View />}
      onRefresh={() => void Promise.all([query.refetch(), recent.refetch()])}
      refreshing={query.isRefetching}
      action={
        <IconButton
          icon="bell"
          label={t.home.openInbox(home.unreadNotifications)}
          dot={home.unreadNotifications > 0}
          onPress={() => router.push('/inbox')}
        />
      }
    >
      <View style={styles.card}>
        {account === undefined ? (
          query.isError ? (
            <LoadError error={query.error} onRetry={() => void query.refetch()} />
          ) : (
            <Skeleton width={cardWidth} height={cardWidth / 1.7} round={radius.card} />
          )
        ) : (
          <BankCard
            account={account}
            hidden={hidden}
            width={cardWidth}
            onToggle={toggle}
            {...(accounts.length > 1 ? { onChoose: () => setChoosing(true) } : {})}
          />
        )}
      </View>
      <View style={[styles.content, { paddingHorizontal: margin }]}>
        <Tiles demo={demo} />
        <SalaryStrip home={home} hidden={hidden} />
        <Section
          title={t.bank.recent}
          action={{
            label: t.common.showAll,
            onPress: () => router.push('/bank/transactions'),
          }}
        />
      </View>
      <View style={[styles.entries, { paddingHorizontal: margin }]}>
        {recent.data === undefined ? (
          recent.isError ? (
            <LoadError error={recent.error} onRetry={() => void recent.refetch()} />
          ) : (
            [0, 1, 2].map((key) => (
              <View key={key} style={styles.skeleton}>
                <Skeleton height={34} />
              </View>
            ))
          )
        ) : entries.length === 0 ? (
          <Empty
            testID="no-entries"
            icon="wallet"
            title={t.bank.noEntries}
            body={t.bank.noEntriesBody}
            action={{ label: t.bank.goTask, onPress: () => router.push('/tasks') }}
          />
        ) : (
          entries.map((entry, index) => (
            <EntryRow
              key={entry.id}
              entry={entry}
              hidden={hidden}
              now={now}
              last={index === entries.length - 1}
            />
          ))
        )}
      </View>
      <AccountSheet
        open={choosing}
        accounts={accounts}
        selected={account?.id}
        hidden={hidden}
        onSelect={choose}
        onClose={() => setChoosing(false)}
      />
    </Screen>
  );
}

const TILE_GAP = 18;
/** الاسم يتعدى مربعه قليلاً داخل الفراغ بين المربعات. */
const LABEL_OVER = 7;

interface Tile {
  readonly id: string;
  readonly label: string;
  readonly icon: IconName;
  readonly href?: Href;
  readonly note?: string;
}

/**
 * الأربعة المعتمدة في الصورة 04 تظهر في عالم العرض. في عالم اللعب تحل المسارات المبنية
 * محل ما لم يُبنَ بعد، حتى لا يضغط اللاعب زراً بلا نتيجة.
 */
function Tiles({ demo }: { readonly demo: boolean }) {
  const router = useRouter();
  const { width, margin, scale } = useLayout();
  const fontSize = Math.max(12.5, 14.5 * Math.min(1.1, scale));
  // «المستفيدون» أطول كلمة هنا، وعرضها نحو 5.8em. ما نكبّر الاسم لين تنقسم كلمته على سطرين.
  const label = (width - margin * 2 - TILE_GAP * 3) / 4 + LABEL_OVER * 2;
  const wordFits = label / (fontSize * 5.8);
  const tiles: readonly Tile[] = demo
    ? [
        { id: 'transfer', label: t.bank.transfer, icon: 'transfer', href: '/transfer' },
        { id: 'cards', label: t.bank.cards, icon: 'card', note: t.bank.notBuilt.cards },
        { id: 'saving', label: t.bank.saving, icon: 'safe', note: t.bank.notBuilt.saving },
        { id: 'manager', label: t.bank.manager, icon: 'bars', note: t.bank.notBuilt.manager },
      ]
    : [
        { id: 'transfer', label: t.bank.transfer, icon: 'transfer', href: '/transfer' },
        { id: 'statement', label: t.bank.statement, icon: 'history', href: '/bank/transactions' },
        { id: 'beneficiaries', label: t.bank.beneficiaries, icon: 'person', href: '/transfer/add' },
        { id: 'transfers', label: t.bank.transfers, icon: 'receipt', href: '/transfer/history' },
      ];
  return (
    <View style={styles.tiles}>
      {tiles.map(({ id, label, icon, href, note }) => (
        <Press
          key={id}
          testID={`bank-tile-${id}`}
          accessibilityLabel={label}
          onPress={() => {
            if (href !== undefined) router.push(href);
            else preview.set({ title: t.preview.title, body: note ?? '' });
          }}
          style={styles.tile}
        >
          <View style={[styles.tileBox, { height: 71 * Math.min(1.2, scale) }]}>
            <Icon name={icon} size={42 * Math.min(1.15, scale)} color={colors.greenDarker} />
          </View>
          <Txt
            w="bold"
            c="inkStrong"
            center
            numberOfLines={2}
            maxFontSizeMultiplier={Math.max(1, Math.min(1.3, wordFits))}
            style={[styles.tileLabel, { fontSize, width: label, maxWidth: label }]}
          >
            {label}
          </Txt>
        </Press>
      ))}
    </View>
  );
}

/** بلا وظيفة: دعوة لتصفح الفرص بلا وعد براتب (القسم 7). */
function SalaryStrip({ home, hidden }: { readonly home: HomeDto; readonly hidden: boolean }) {
  const router = useRouter();
  const { narrow, cramped, fontScale } = useLayout();
  const { nextSalary } = home;
  if (nextSalary === null) {
    const browse = (
      <Txt w="bold" c="greenLink">
        {t.bank.browse}
      </Txt>
    );
    return (
      <Press
        testID="no-job-strip"
        onPress={() => router.push('/start')}
        accessibilityLabel={`${t.bank.noJob} ${t.bank.noJobBody}`}
        style={styles.salary}
      >
        <View style={styles.salaryRow}>
          <StripIcon icon="briefcase" />
          <StripText title={t.bank.noJob} body={t.bank.noJobBody}>
            {cramped ? browse : null}
          </StripText>
          {cramped ? null : browse}
        </View>
      </Press>
    );
  }
  const value = (
    <Money
      minor={nextSalary.amountMinor}
      currency={nextSalary.currency}
      decimals="auto"
      hidden={hidden}
      size={23}
      currencySize={19}
      currencyWeight="bold"
      color={colors.greenDarker}
    />
  );
  return (
    <Press
      testID="salary-strip"
      onPress={() => router.push('/bank/salary')}
      accessibilityLabel={`${t.bank.nextSalary}، ${t.bank.salaryDaily}، ${
        hidden ? t.common.hiddenSpoken : spokenMoney(nextSalary.amountMinor, nextSalary.currency)
      }`}
      style={styles.salary}
    >
      <View style={styles.salaryRow}>
        <StripIcon icon="briefcase" />
        <StripText title={t.bank.nextSalary} body={t.bank.salaryDaily}>
          {cramped ? value : null}
        </StripText>
        {narrow || fontScale > 1.2 ? null : <View style={styles.salaryLine} />}
        {cramped ? null : value}
      </View>
    </Press>
  );
}

function StripIcon({ icon }: { readonly icon: IconName }) {
  return (
    <View style={styles.salaryIcon}>
      <Icon name={icon} size={31} color={colors.greenDarker} />
    </View>
  );
}

function StripText({
  title,
  body,
  children,
}: {
  readonly title: string;
  readonly body: string;
  readonly children?: ReactNode;
}) {
  return (
    <View style={styles.salaryText}>
      <Txt w="bold" c="inkStrong" style={styles.salaryTitle}>
        {title}
      </Txt>
      <Txt v="label" c="inkSoft">
        {body}
      </Txt>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  flush: { paddingHorizontal: 0 },
  card: { alignItems: 'center' },
  content: { gap: 22, paddingTop: 22 },
  tiles: { flexDirection: 'row', gap: TILE_GAP },
  tile: { flex: 1, justifyContent: 'flex-start', gap: 7 },
  tileLabel: { lineHeight: 22, marginHorizontal: -LABEL_OVER },
  tileBox: {
    borderRadius: radius.tile,
    backgroundColor: colors.mintTile,
    alignItems: 'center',
    justifyContent: 'center',
  },
  salary: {
    // الشريط بعرض البطاقة كما في الصورة 04، أعرض من عمود المحتوى.
    marginHorizontal: -8,
    minHeight: 70,
    borderRadius: 16,
    backgroundColor: '#E7F3E9',
    paddingHorizontal: 13,
    paddingVertical: 10,
  },
  salaryRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  salaryIcon: {
    width: 46,
    height: 46,
    borderRadius: 23,
    backgroundColor: colors.mintCircle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  salaryText: { flex: 1 },
  salaryTitle: { fontSize: 16.5 },
  salaryLine: { width: 1, height: 38, backgroundColor: '#C9DDCF', marginEnd: 26 },
  entries: { paddingTop: 2 },
  skeleton: { paddingVertical: 10 },
});
