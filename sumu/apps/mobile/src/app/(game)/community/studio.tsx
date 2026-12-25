import type { CampaignDto, StudioDto } from '@sumu/contracts';
import { colors, space } from '@sumu/ui';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { NoteSheet } from '../../../features/NoteSheet.tsx';
import { PostCard, SOCIAL_TOUCH } from '../../../features/posts.tsx';
import { useAct } from '../../../features/useAct.ts';
import { api } from '../../../lib/api.ts';
import { useServerNow } from '../../../lib/clock.ts';
import { dayLabel, money, when } from '../../../lib/format.ts';
import { useRead } from '../../../lib/queries.ts';
import { leftUntil } from '../../../lib/time-left.ts';
import { t } from '../../../strings/index.ts';
import { Button } from '../../../ui/Button.tsx';
import { Icon } from '../../../ui/Icon.tsx';
import { Item } from '../../../ui/Item.tsx';
import { Load } from '../../../ui/Load.tsx';
import { Notice } from '../../../ui/Notice.tsx';
import { Progress } from '../../../ui/Progress.tsx';
import { Card, NavRow, Section } from '../../../ui/Rows.tsx';
import { Screen } from '../../../ui/Screen.tsx';
import { Empty } from '../../../ui/States.tsx';
import { Stats } from '../../../ui/Stats.tsx';
import { Tag, Tags } from '../../../ui/Tag.tsx';
import { Txt } from '../../../ui/Txt.tsx';

const TONE = { asked: 'gold', active: 'mint', done: 'gray', refused: 'red' } as const;

/** أداء الحساب: المتابعون والتفاعل والتوثيق والأرباح والإعلانات. */
export default function Studio() {
  const query = useRead('studio', {});
  return (
    <Screen
      testID="studio"
      title={t.studio.title}
      fallback="/community"
      onRefresh={() => void query.refetch()}
      refreshing={query.isRefetching}
    >
      <Load query={query}>
        {(data) => (
          <View style={styles.body}>
            <Stats
              items={[
                {
                  label: t.studio.followers,
                  value: String(data.followers),
                  hint: t.studio.newFollowers(data.newFollowers),
                  icon: 'users',
                },
                { label: t.studio.posts, value: String(data.posts), icon: 'edit' },
                {
                  label: t.studio.engaged,
                  value: String(data.engaged),
                  hint: t.studio.engagedHint,
                  icon: 'heart',
                },
              ]}
            />
            <Campaigns items={data.campaigns} />
            <Creator data={data} />
            <Verification data={data} />
            {data.top.length === 0 ? null : (
              <Section title={t.studio.top}>
                <View style={styles.list}>
                  {data.top.map((post) => (
                    <PostCard key={post.id} post={post} />
                  ))}
                </View>
              </Section>
            )}
          </View>
        )}
      </Load>
    </Screen>
  );
}

function Campaigns({ items }: { readonly items: readonly CampaignDto[] }) {
  return (
    <Section title={t.studio.ads}>
      {items.length === 0 ? (
        <Empty icon="megaphone" title={t.studio.noAds} body={t.studio.noAdsBody} />
      ) : (
        <View style={styles.list}>
          {items.map((item) => (
            <CampaignCard key={item.id} item={item} />
          ))}
        </View>
      )}
    </Section>
  );
}

function CampaignCard({ item }: { readonly item: CampaignDto }) {
  const router = useRouter();
  const act = useAct();
  const now = useServerNow();
  const [budget, spent] = [Number(item.budgetMinor), Number(item.spentMinor)];
  const answer = (accept: boolean) =>
    void act.run(
      `campaign:${item.id}:${accept}`,
      (options) => api('answerCampaign', { params: { id: item.id }, body: { accept } }, options),
      {
        touch: [...SOCIAL_TOUCH, 'balance'],
        done: accept ? t.studio.accepted : t.studio.refused,
      },
    );
  const stop = () =>
    void act.run(
      `campaign:${item.id}:stop`,
      (options) => api('stopCampaign', { params: { id: item.id } }, options),
      { touch: [...SOCIAL_TOUCH, 'balance'], done: t.studio.stopped },
    );
  return (
    <Card testID={`campaign-${item.reference}`}>
      <View style={styles.campaign}>
        <Tags>
          <Tag text={t.community.sponsored[item.label]} tone="gold" icon="megaphone" />
          <Tag text={t.studio.status[item.status]} tone={TONE[item.status]} />
          {item.status === 'active' || item.status === 'asked' ? (
            <Txt v="caption" c="inkSoft">
              {t.community.pollLeft(leftUntil(item.endsAt, now))}
            </Txt>
          ) : null}
        </Tags>
        <Txt w="semibold" c="inkStrong" numberOfLines={2}>
          {item.excerpt}
        </Txt>
        {item.status === 'asked' && item.side === 'author' ? (
          <>
            <Txt v="label" c="ink">
              {t.studio.asks(item.payer, money(item.budgetMinor, item.currency))}
            </Txt>
            <Button
              testID="accept-sponsor"
              label={t.studio.accept}
              busy={act.busy === `campaign:${item.id}:true`}
              disabled={act.busy !== null}
              onPress={() => answer(true)}
            />
            <Button
              kind="secondary"
              label={t.studio.refuse}
              busy={act.busy === `campaign:${item.id}:false`}
              disabled={act.busy !== null}
              onPress={() => answer(false)}
            />
          </>
        ) : (
          <>
            <Progress
              value={budget === 0 ? 0 : spent / budget}
              label={t.studio.spent(
                money(item.spentMinor, item.currency),
                money(item.budgetMinor, item.currency),
              )}
            />
            <Txt v="label" c="inkSoft">
              {`${t.studio.spent(
                money(item.spentMinor, item.currency),
                money(item.budgetMinor, item.currency),
              )}\n${t.studio.reach(item.reach)}، ${t.studio.acted(item.engaged)}`}
            </Txt>
          </>
        )}
        <NavRow
          icon="chat"
          title={t.community.post}
          onPress={() =>
            router.push({ pathname: '/community/post/[id]', params: { id: item.postId } })
          }
          last={!(item.side === 'payer' && item.status === 'active')}
        />
        {item.side === 'payer' && item.status === 'active' ? (
          <Button
            testID="stop-campaign"
            kind="quiet"
            label={t.studio.stop}
            busy={act.busy !== null}
            onPress={stop}
          />
        ) : null}
      </View>
    </Card>
  );
}

function Creator({ data }: { readonly data: StudioDto }) {
  const now = useServerNow();
  const { creator, earnings } = data;
  return (
    <Section title={t.studio.creator}>
      <Card>
        <View style={styles.needs}>
          <Txt w="bold" c="inkStrong">
            {creator.eligible ? t.studio.eligible : t.studio.notEligible}
          </Txt>
          {creator.needs.map((need) => (
            <View key={need.text} style={styles.need}>
              <Icon
                name={need.done ? 'check' : 'clock'}
                size={18}
                color={need.done ? colors.positive : colors.inkFaint}
                weight={2.4}
              />
              <Txt v="label" c={need.done ? 'ink' : 'inkSoft'} style={styles.shrink}>
                {need.text}
              </Txt>
            </View>
          ))}
          <Txt v="label" c="inkSoft">
            {`${creator.explain}\n${t.studio.payAt(when(creator.payAt, now))}`}
          </Txt>
        </View>
      </Card>
      <Card>
        {earnings.length === 0 ? (
          <Txt c="inkSoft" style={styles.pad}>
            {t.studio.noEarnings}
          </Txt>
        ) : (
          earnings.map((row, index) => (
            <Item
              key={`${row.day}-${row.source}`}
              icon="coins"
              title={t.studio.source[row.source]}
              subtitle={`${dayLabel(row.day, now)}، ${t.studio.acted(row.engaged)}`}
              minor={row.amountMinor}
              currency={row.currency}
              last={index === earnings.length - 1}
            />
          ))
        )}
      </Card>
    </Section>
  );
}

function Verification({ data }: { readonly data: StudioDto }) {
  const [asking, setAsking] = useState(false);
  const { verified, status, decision } = data.verification;
  return (
    <Section title={t.studio.verification}>
      {verified ? (
        <Notice tone="success" text={t.studio.verified} />
      ) : (
        <>
          <Txt v="label" c="inkSoft">
            {t.studio.verifyBody}
          </Txt>
          {status === null ? null : (
            <Notice
              tone={status === 'open' ? 'info' : 'warning'}
              title={t.studio.verifyStatus[status]}
              {...(decision === null ? {} : { text: decision })}
            />
          )}
          {status === 'open' ? null : (
            <Button
              testID="ask-verify"
              kind="secondary"
              label={t.studio.askVerify}
              onPress={() => setAsking(true)}
            />
          )}
        </>
      )}
      {asking ? (
        <NoteSheet
          title={t.studio.askVerify}
          hint={t.studio.verifyHint}
          min={10}
          onClose={() => setAsking(false)}
          onSend={(act, note) =>
            act.run(
              `verify:${note}`,
              (options) => api('requestVerification', { body: { note } }, options),
              { touch: SOCIAL_TOUCH, done: t.studio.verifySent, inline: true },
            )
          }
        />
      ) : null}
    </Section>
  );
}

const styles = StyleSheet.create({
  body: { gap: space.xl, paddingTop: space.sm },
  list: { gap: 12 },
  campaign: { gap: 9, paddingVertical: 12 },
  needs: { gap: 9, paddingVertical: 12 },
  need: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  shrink: { flexShrink: 1 },
  pad: { paddingVertical: 14 },
});
