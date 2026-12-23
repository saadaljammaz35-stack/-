import type { StatementEntryDto } from '@sumu/contracts';
import { colors } from '@sumu/ui';
import { useRouter } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { spokenMoney, when } from '../lib/format.ts';
import { t } from '../strings/index.ts';
import { Icon } from '../ui/Icon.tsx';
import { useLayout } from '../ui/layout.ts';
import { Money } from '../ui/Money.tsx';
import { Press } from '../ui/Press.tsx';
import { Txt } from '../ui/Txt.tsx';
import { entryIcon, entryTitle } from './entries.ts';

interface EntryRowProps {
  readonly entry: StatementEntryDto;
  readonly hidden: boolean;
  readonly now: Date;
  /** الوقت يظهر في الكشف الكامل، وتكتفي الرئيسية بالاسم كما في الصورة 04. */
  readonly showTime?: boolean;
  readonly last?: boolean;
}

/** صف عملية: يفتح تفاصيلها ومرجعها. الوارد أخضر بإشارة موجبة، والصادر بلون النص. */
export function EntryRow({ entry, hidden, now, showTime = false, last = false }: EntryRowProps) {
  const router = useRouter();
  const { cramped } = useLayout();
  const incoming = !entry.amountMinor.startsWith('-');
  const title = entryTitle(entry);
  const time = when(entry.occurredAt, now);
  const value = (
    <Money
      minor={entry.amountMinor}
      currency={entry.currency}
      sign="always"
      hidden={hidden}
      size={19.5}
      showCurrency={false}
      color={incoming ? colors.positive : colors.inkStrong}
    />
  );
  return (
    <Press
      testID="entry-row"
      onPress={() => router.push({ pathname: '/bank/transactions/[id]', params: { id: entry.id } })}
      accessibilityLabel={`${title}، ${
        hidden ? t.common.hiddenSpoken : spokenMoney(entry.amountMinor, entry.currency)
      }، ${time}`}
      style={[styles.row, !last && styles.line]}
    >
      <View style={styles.inner}>
        <View style={styles.circle}>
          <Icon name={entryIcon(entry.kind)} size={25} color={colors.greenDarker} weight={1.8} />
        </View>
        <View style={styles.text}>
          <Txt w="semibold" c="inkStrong" numberOfLines={2} style={styles.title}>
            {title}
          </Txt>
          {showTime ? (
            <Txt v="label" c="inkSoft">
              {time}
            </Txt>
          ) : null}
          {cramped ? value : null}
        </View>
        {cramped ? null : value}
      </View>
    </Press>
  );
}

const styles = StyleSheet.create({
  row: { minHeight: 53, paddingVertical: 6 },
  line: { borderBottomWidth: 1, borderBottomColor: colors.lineWarm },
  inner: { flexDirection: 'row', alignItems: 'center', gap: 13 },
  circle: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: colors.mintRow,
    alignItems: 'center',
    justifyContent: 'center',
  },
  text: { flex: 1 },
  title: { fontSize: 16.5 },
});
