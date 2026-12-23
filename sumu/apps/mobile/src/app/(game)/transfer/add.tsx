import type { BeneficiaryDto } from '@sumu/contracts';
import { colors, space } from '@sumu/ui';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { BeneficiarySheet } from '../../../features/BeneficiarySheet.tsx';
import { NewBeneficiarySheet } from '../../../features/NewBeneficiarySheet.tsx';
import { beneficiaryName } from '../../../features/names.ts';
import { type FoundPlayer, PlayerSearch } from '../../../features/PlayerSearch.tsx';
import { api } from '../../../lib/api.ts';
import { useBack } from '../../../lib/nav.ts';
import { useBeneficiaries } from '../../../lib/queries.ts';
import { editDraft } from '../../../lib/transfer.ts';
import { t } from '../../../strings/index.ts';
import { LetterCircle } from '../../../ui/Avatar.tsx';
import { NavRow, Section } from '../../../ui/Rows.tsx';
import { Screen } from '../../../ui/Screen.tsx';
import { Empty, LoadError, Loading } from '../../../ui/States.tsx';
import { Txt } from '../../../ui/Txt.tsx';

/** إضافة مستفيد وإدارة المحفوظين: بحث، ثم معاينة الحساب والاسم، ثم حفظ (القسم 8). */
export default function Beneficiaries() {
  const { from, publicNo } = useLocalSearchParams<{ from?: string; publicNo?: string }>();
  const router = useRouter();
  const back = useBack('/transfer');
  const query = useBeneficiaries();
  const [found, setFound] = useState<FoundPlayer | null>(null);
  const [managed, setManaged] = useState<BeneficiaryDto | null>(null);
  const people = query.data?.beneficiaries ?? [];
  const picking = from === 'transfer';

  // جاي من بحث شاشة التحويل: نكمل بمعاينة اللاعب نفسه بلا بحث ثاني.
  useEffect(() => {
    if (publicNo === undefined) return;
    void api('searchPlayers', { query: { q: publicNo } })
      .then(({ players }) => setFound(players.find((item) => item.publicNo === publicNo) ?? null))
      .catch(() => undefined);
  }, [publicNo]);

  const choose = (id: string) => {
    editDraft({ beneficiaryId: id });
    if (picking) back();
    else router.push('/transfer');
  };

  return (
    <Screen
      testID="beneficiaries"
      title={picking ? t.addBeneficiary.title : t.transfer.allBeneficiaries}
      fallback="/transfer"
      background={colors.bankPaper}
    >
      <View style={styles.content}>
        <Section title={t.addBeneficiary.searchTitle}>
          <PlayerSearch
            onPick={(player) => {
              const saved = people.find(({ id }) => id === player.beneficiaryId);
              if (saved === undefined) setFound(player);
              else setManaged(saved);
            }}
          />
        </Section>
        <Section title={t.transfer.allBeneficiaries}>
          {query.data === undefined ? (
            query.isError ? (
              <LoadError error={query.error} onRetry={() => void query.refetch()} />
            ) : (
              <Loading />
            )
          ) : people.length === 0 ? (
            <Empty icon="person" title={t.addBeneficiary.empty} body={t.transfer.noBeneficiaries} />
          ) : (
            <View>
              {people.map((person, index) => (
                <NavRow
                  key={person.id}
                  testID={`saved-${person.player.publicNo}`}
                  leading={
                    <LetterCircle
                      name={beneficiaryName(person)}
                      avatar={person.player.avatar}
                      size={42}
                    />
                  }
                  title={beneficiaryName(person)}
                  subtitle={`${person.player.publicNo} • ${person.player.cityName}`}
                  {...(person.available ? {} : { value: t.transfer.unavailable })}
                  onPress={() => setManaged(person)}
                  last={index === people.length - 1}
                />
              ))}
            </View>
          )}
        </Section>
        <Txt v="label" c="inkFaint" center>
          {t.addBeneficiary.privacy}
        </Txt>
      </View>
      <NewBeneficiarySheet
        player={found}
        onClose={() => setFound(null)}
        onSaved={(id) => {
          setFound(null);
          if (picking) choose(id);
        }}
      />
      <BeneficiarySheet
        person={managed}
        onClose={() => setManaged(null)}
        onChoose={(id) => {
          setManaged(null);
          choose(id);
        }}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({ content: { gap: space.xl, paddingTop: space.sm } });
