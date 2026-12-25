import type { ReferralDto } from '@sumu/contracts';
import { toLatinDigits } from '@sumu/economy';
import { space } from '@sumu/ui';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { shareText } from '../../../features/copy.ts';
import { PersonRow } from '../../../features/posts.tsx';
import { STORE_TOUCH } from '../../../features/store.tsx';
import { useAct } from '../../../features/useAct.ts';
import { api } from '../../../lib/api.ts';
import { useServerNow } from '../../../lib/clock.ts';
import { money, when } from '../../../lib/format.ts';
import { useRead } from '../../../lib/queries.ts';
import { isPast } from '../../../lib/time-left.ts';
import { t } from '../../../strings/index.ts';
import { Button } from '../../../ui/Button.tsx';
import { Face } from '../../../ui/Face.tsx';
import { Field } from '../../../ui/Field.tsx';
import { Hero, HeroText } from '../../../ui/Hero.tsx';
import { Item } from '../../../ui/Item.tsx';
import { Load } from '../../../ui/Load.tsx';
import { Progress } from '../../../ui/Progress.tsx';
import { Card, Section } from '../../../ui/Rows.tsx';
import { Screen } from '../../../ui/Screen.tsx';
import { Empty } from '../../../ui/States.tsx';
import { Txt } from '../../../ui/Txt.tsx';

/** دعوة الأصدقاء: رمزك هو رقمك، والمكافأة بعد ما يشتغل صديقك فعلاً. */
export default function ReferralScreen() {
  const query = useRead('referral', {});
  return (
    <Screen
      testID="referral"
      title={t.store.referral}
      fallback="/store"
      onRefresh={() => void query.refetch()}
      refreshing={query.isRefetching}
    >
      <Load query={query}>{(data) => <Body data={data} />}</Load>
    </Screen>
  );
}

function Body({ data }: { readonly data: ReferralDto }) {
  const router = useRouter();
  const now = useServerNow();
  const reward = money(data.rewardMinor, data.currency);
  return (
    <View style={styles.body}>
      <Hero label={t.store.code}>
        <View style={styles.code}>
          <Txt testID="my-code" w="bold" c="offWhite" latin style={styles.digits}>
            {data.code}
          </Txt>
        </View>
        <HeroText>{t.store.codeHint}</HeroText>
        <Button
          testID="share-code"
          kind="light"
          icon="share"
          label={t.store.share}
          onPress={() => void shareText(t.store.shareText(data.code))}
        />
      </Hero>
      <Txt>{t.store.how(money(data.needMinor, data.currency), reward)}</Txt>
      {data.inviter === null ? (
        data.enterUntil !== null && !isPast(data.enterUntil, now) ? (
          <Enter until={when(data.enterUntil, now)} />
        ) : null
      ) : (
        <Section title={t.store.invitedBy}>
          <Card>
            <PersonRow
              player={data.inviter}
              onPress={() =>
                router.push({
                  pathname: '/community/player/[no]',
                  params: { no: data.inviter?.publicNo ?? '' },
                })
              }
              last
            />
          </Card>
        </Section>
      )}
      <Section title={t.store.friends}>
        {data.invited.length === 0 ? (
          <Empty icon="gift" title={t.store.noFriends} body={t.store.referralBody(reward)} />
        ) : (
          <>
            <Card>
              {data.invited.map(({ player, state, progressPpm }, index) => (
                <Item
                  key={player.publicNo}
                  leading={<Face player={player} size={44} />}
                  title={player.displayName}
                  subtitle={t.store.friendState[state]}
                  onPress={() =>
                    router.push({
                      pathname: '/community/player/[no]',
                      params: { no: player.publicNo },
                    })
                  }
                  last={index === data.invited.length - 1}
                >
                  {state === 'waiting' ? (
                    <Progress value={progressPpm / 1_000_000} label={player.displayName} />
                  ) : null}
                </Item>
              ))}
            </Card>
            <Txt v="label" c="inkSoft">
              {t.store.count(data.rewarded, data.max)}
            </Txt>
          </>
        )}
      </Section>
    </View>
  );
}

function Enter({ until }: { readonly until: string }) {
  const act = useAct();
  const [code, setCode] = useState('');
  return (
    <Section title={t.store.enter}>
      <Field
        testID="friend-code"
        label={t.store.enterLabel}
        hint={t.store.enterHint(until)}
        error={act.error ?? undefined}
        value={code}
        onChangeText={(text) => {
          act.clear();
          setCode(toLatinDigits(text).replace(/\D/g, '').slice(0, 7));
        }}
        keyboardType="number-pad"
        maxLength={7}
        latin
      />
      <Button
        testID="enter-code"
        kind="secondary"
        label={t.store.enterAction}
        busy={act.busy !== null}
        disabled={code.length !== 7}
        onPress={() =>
          void act.run('useReferral', () => api('useReferral', { body: { code } }), {
            touch: STORE_TOUCH,
            done: t.store.entered,
            inline: true,
          })
        }
      />
    </Section>
  );
}

const styles = StyleSheet.create({
  body: { gap: space.lg, paddingTop: space.sm },
  code: { direction: 'ltr', alignItems: 'center' },
  digits: { fontSize: 38, lineHeight: 52, letterSpacing: 3 },
});
