import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { Alert, FlatList, Platform, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import type { Beneficiary } from '@/api';
import { Avatar, Button, EmptyState, ErrorState, Icon, ListItem, Skeleton, Text, TextField } from '@/components/ui';
import { useBeneficiaries, useRemoveBeneficiary } from '@/features/queries';
import { useI18n } from '@/i18n';
import { ltr } from '@/lib/bidi';
import { bankForIban, maskIban, normalizeIban } from '@/lib/iban';
import { useTheme } from '@/theme/ThemeProvider';

export default function PaymentsScreen() {
  const { t, lang } = useI18n();
  const { colors, spacing } = useTheme();
  const query = useBeneficiaries();
  const remove = useRemoveBeneficiary();
  const [search, setSearch] = useState('');

  const items = useMemo(() => {
    const term = search.trim().toLowerCase();
    const list = query.data ?? [];
    if (!term) return list;
    const ibanTerm = normalizeIban(term);
    return list.filter((b) => b.name.toLowerCase().includes(term) || b.iban.includes(ibanTerm));
  }, [query.data, search]);

  const confirmDelete = (beneficiary: Beneficiary) => {
    const go = () => remove.mutate(beneficiary.id);
    const body = t('transfer.deleteBody', { name: beneficiary.name });
    if (Platform.OS === 'web') {
      if (window.confirm(body)) go();
      return;
    }
    Alert.alert(t('transfer.deleteTitle'), body, [
      { text: t('common.cancel'), style: 'cancel' },
      { text: t('common.delete'), style: 'destructive', onPress: go },
    ]);
  };

  const subtitle = (b: Beneficiary) => {
    const bank = bankForIban(b.iban);
    const bankName = bank ? (lang === 'ar' ? bank.nameAr : bank.nameEn) : t('beneficiary.unknownBank');
    return `${bankName} · ${ltr(maskIban(b.iban))}`;
  };

  return (
    <SafeAreaView edges={['top']} style={[styles.flex, { backgroundColor: colors.background }]}>
      <FlatList
        data={query.isPending || query.isError ? [] : items}
        keyExtractor={(b) => b.id}
        contentContainerStyle={{ padding: spacing.xl, gap: 0, flexGrow: 1 }}
        keyboardShouldPersistTaps="handled"
        ListHeaderComponent={
          <View style={{ gap: spacing.lg, marginBottom: spacing.md }}>
            <Text variant="title">{t('transfer.title')}</Text>
            <Button
              label={t('transfer.newBeneficiary')}
              icon="person-add-outline"
              variant="secondary"
              onPress={() => router.push('/beneficiaries/new')}
            />
            {(query.data?.length ?? 0) > 3 ? (
              <TextField
                label={t('transfer.beneficiaries')}
                value={search}
                onChangeText={setSearch}
                placeholder={t('transfer.search')}
                leading={<Icon name="search" size={18} color="textSubtle" />}
                autoCorrect={false}
                returnKeyType="search"
              />
            ) : (
              <Text variant="heading">{t('transfer.beneficiaries')}</Text>
            )}
          </View>
        }
        renderItem={({ item, index }) => (
          <ListItem
            title={item.name}
            subtitle={subtitle(item)}
            leading={<Avatar name={item.name} />}
            chevron
            divider={index < items.length - 1}
            onPress={() => router.push({ pathname: '/transfer/amount', params: { beneficiaryId: item.id } })}
            onLongPress={() => confirmDelete(item)}
          />
        )}
        ListEmptyComponent={
          query.isPending ? (
            <View style={{ gap: spacing.lg }}>
              {[0, 1, 2].map((i) => (
                <Skeleton key={i} height={48} />
              ))}
            </View>
          ) : query.isError ? (
            <ErrorState error={query.error} onRetry={() => void query.refetch()} />
          ) : search ? (
            <EmptyState icon="search" title={t('transfer.noResults')} />
          ) : (
            <EmptyState icon="people-outline" title={t('transfer.noBeneficiaries')} body={t('transfer.noBeneficiariesBody')} />
          )
        }
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({ flex: { flex: 1 } });
