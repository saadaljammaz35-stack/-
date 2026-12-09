import * as ScreenCapture from 'expo-screen-capture';
import { useEffect, useState } from 'react';
import { Platform, Switch, useWindowDimensions, View } from 'react-native';

import { api, errorCodeOf, type CardSecrets, type CardSettings } from '@/api';
import { Badge, Button, Card, EmptyState, ErrorState, ListItem, Screen, Segmented, Skeleton, Text } from '@/components/ui';
import { LimitBar } from '@/features/cards/LimitBar';
import { PaymentCard } from '@/features/cards/PaymentCard';
import { useCards, useUpdateCard } from '@/features/queries';
import { PinConfirmSheet } from '@/features/security/PinConfirmSheet';
import { useI18n } from '@/i18n';
import { useTheme } from '@/theme/ThemeProvider';

const REVEAL_SECONDS = 30;

export default function CardsScreen() {
  const { t } = useI18n();
  const { colors, spacing } = useTheme();
  const { width } = useWindowDimensions();
  const query = useCards();
  const update = useUpdateCard();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [revealed, setRevealed] = useState<{ secrets: CardSecrets; until: number } | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [error, setError] = useState<string | null>(null);

  const secondsLeft = revealed ? Math.max(0, Math.ceil((revealed.until - now) / 1000)) : 0;
  const secrets = secondsLeft > 0 ? revealed!.secrets : null;
  const hide = () => setRevealed(null);

  const cards = query.data ?? [];
  const card = cards.find((c) => c.id === selectedId) ?? cards[0];

  // Card details disappear on their own, and can't be screenshotted while shown.
  const showing = secrets !== null;
  useEffect(() => {
    if (!showing) return;
    if (Platform.OS !== 'web') void ScreenCapture.preventScreenCaptureAsync('card-details');
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => {
      clearInterval(timer);
      if (Platform.OS !== 'web') void ScreenCapture.allowScreenCaptureAsync('card-details');
    };
  }, [showing]);

  const reveal = async () => {
    setConfirming(false);
    if (!card) return;
    try {
      const result = await api.cards.revealSecrets(card.id);
      const at = Date.now();
      setNow(at);
      setRevealed({ secrets: result, until: at + REVEAL_SECONDS * 1000 });
    } catch (e) {
      setError(t(`errors.${errorCodeOf(e)}`));
    }
  };

  const toggleSetting = (key: keyof CardSettings, value: boolean) => {
    if (!card) return;
    setError(null);
    update.mutate(
      { id: card.id, settings: { [key]: value } },
      { onError: (e) => setError(t(`errors.${errorCodeOf(e)}`)) },
    );
  };

  const cardWidth = Math.min(width - spacing.xl * 2, 380);

  return (
    <Screen scroll edges={['top']} onRefresh={() => void query.refetch()} refreshing={query.isRefetching}>
      <View style={{ gap: spacing.xl }}>
        <Text variant="title">{t('cards.title')}</Text>

        {query.isPending ? (
          <Skeleton height={cardWidth / 1.586} radius={22} />
        ) : query.isError ? (
          <ErrorState error={query.error} onRetry={() => void query.refetch()} />
        ) : !card ? (
          <EmptyState icon="card-outline" title={t('cards.empty')} body={t('cards.emptyBody')} />
        ) : (
          <>
            {cards.length > 1 ? (
              <Segmented
                value={card.id}
                onChange={(id) => {
                  hide();
                  setSelectedId(id);
                }}
                options={cards.map((c) => ({
                  value: c.id,
                  label: `${t(c.kind === 'virtual' ? 'cards.virtual' : 'cards.physical')} ••${c.last4}`,
                }))}
              />
            ) : null}

            <PaymentCard card={card} secrets={secrets} width={cardWidth} />

            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
              <Badge label={t(card.status === 'active' ? 'cards.active' : 'cards.frozen')} tone={card.status === 'active' ? 'success' : 'warning'} />
              {secrets ? (
                <Text variant="caption" color="textMuted" tabular>
                  {t('cards.autoHide', { seconds: secondsLeft })}
                </Text>
              ) : null}
            </View>

            {card.status === 'frozen' ? (
              <View style={{ backgroundColor: colors.warningSoft, borderRadius: 12, padding: spacing.md }}>
                <Text variant="label" color="warning">
                  {t('cards.frozenNote')}
                </Text>
              </View>
            ) : null}

            <View style={{ flexDirection: 'row', gap: spacing.sm }}>
              <Button
                style={{ flex: 1 }}
                size="md"
                variant="secondary"
                icon={secrets ? 'eye-off-outline' : 'eye-outline'}
                label={secrets ? t('cards.hideDetails') : t('cards.showDetails')}
                onPress={() => (secrets ? hide() : setConfirming(true))}
              />
              <Button
                style={{ flex: 1 }}
                size="md"
                variant={card.status === 'active' ? 'danger' : 'primary'}
                icon={card.status === 'active' ? 'snow-outline' : 'sunny-outline'}
                label={card.status === 'active' ? t('cards.freeze') : t('cards.unfreeze')}
                onPress={() => {
                  setError(null);
                  update.mutate(
                    { id: card.id, status: card.status === 'active' ? 'frozen' : 'active' },
                    { onError: (e) => setError(t(`errors.${errorCodeOf(e)}`)) },
                  );
                }}
              />
            </View>

            {error ? (
              <Text variant="label" color="danger" align="center">
                {error}
              </Text>
            ) : null}

            <Card padded={false} style={{ paddingHorizontal: spacing.lg }}>
              <Text variant="label" color="textMuted" style={{ paddingTop: spacing.lg }}>
                {t('cards.controls')}
              </Text>
              {(
                [
                  ['onlinePayments', 'globe-outline', t('cards.online')],
                  ['contactless', 'wifi-outline', t('cards.contactless')],
                  ['international', 'airplane-outline', t('cards.international')],
                ] as const
              ).map(([key, icon, label], index) => (
                <ListItem
                  key={key}
                  icon={icon}
                  title={label}
                  divider={index < 2}
                  trailing={
                    <Switch
                      accessibilityLabel={label}
                      value={card.settings[key]}
                      onValueChange={(value) => toggleSetting(key, value)}
                      disabled={card.status === 'frozen'}
                      trackColor={{ true: colors.primary, false: colors.border }}
                      thumbColor="#FFFFFF"
                    />
                  }
                />
              ))}
            </Card>

            <Card style={{ gap: spacing.lg }}>
              <Text variant="label" color="textMuted">
                {t('cards.limits')}
              </Text>
              <LimitBar label={t('cards.daily')} spent={card.limits.spentTodayMinor} limit={card.limits.dailyMinor} />
              <LimitBar label={t('cards.monthly')} spent={card.limits.spentMonthMinor} limit={card.limits.monthlyMinor} />
            </Card>
          </>
        )}
      </View>

      <PinConfirmSheet visible={confirming} onCancel={() => setConfirming(false)} onConfirmed={() => void reveal()} />
    </Screen>
  );
}
