import { router } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';

import { errorCodeOf } from '@/api';
import { Badge, Button, Screen, Text, TextField } from '@/components/ui';
import { useCreateBeneficiary } from '@/features/queries';
import { useI18n } from '@/i18n';
import { bankForIban, formatIban, normalizeIban, validateSaudiIban } from '@/lib/iban';
import { useTheme } from '@/theme/ThemeProvider';

export default function NewBeneficiaryScreen() {
  const { t, lang } = useI18n();
  const { spacing } = useTheme();
  const create = useCreateBeneficiary();
  const [name, setName] = useState('');
  const [iban, setIban] = useState('');
  const [touched, setTouched] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);

  const ibanCheck = validateSaudiIban(iban);
  const nameError = touched && !name.trim() ? t('beneficiary.nameRequired') : null;
  const ibanError = touched && !ibanCheck.ok ? t(`beneficiary.ibanErrors.${ibanCheck.error}`) : null;
  const bank = ibanCheck.ok ? bankForIban(ibanCheck.iban) : undefined;

  const submit = () => {
    setTouched(true);
    setServerError(null);
    if (!name.trim() || !ibanCheck.ok) return;
    create.mutate(
      { name: name.trim(), iban: ibanCheck.iban },
      {
        onSuccess: (beneficiary) => {
          router.dismiss();
          router.push({ pathname: '/transfer/amount', params: { beneficiaryId: beneficiary.id } });
        },
        onError: (error) => setServerError(t(`errors.${errorCodeOf(error)}`)),
      },
    );
  };

  return (
    <Screen
      scroll
      edges={['bottom']}
      footer={
        <>
          {serverError ? (
            <Text variant="label" color="danger" align="center" accessibilityLiveRegion="assertive">
              {serverError}
            </Text>
          ) : null}
          <Button label={t('beneficiary.save')} onPress={submit} loading={create.isPending} testID="beneficiary-save" />
        </>
      }
    >
      <View style={{ gap: spacing.xl }}>
        <TextField
          label={t('beneficiary.name')}
          value={name}
          onChangeText={setName}
          placeholder={t('beneficiary.namePlaceholder')}
          autoCapitalize="words"
          autoComplete="name"
          maxLength={70}
          error={nameError}
          returnKeyType="next"
        />
        <TextField
          label={t('beneficiary.iban')}
          value={iban.length > 4 ? formatIban(iban) : iban}
          onChangeText={(text) => {
            setIban(normalizeIban(text).slice(0, 24));
            setServerError(null);
          }}
          placeholder="SA00 0000 0000 0000 0000 0000"
          autoCapitalize="characters"
          autoCorrect={false}
          maxLength={29}
          helper={t('beneficiary.ibanHelp')}
          error={ibanError}
          returnKeyType="done"
          onSubmitEditing={submit}
        />
        {bank ? <Badge tone="primary" label={lang === 'ar' ? bank.nameAr : bank.nameEn} /> : null}
      </View>
    </Screen>
  );
}
