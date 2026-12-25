import type { PostDto, StudioDto } from '@sumu/contracts';
import { reachFor } from '@sumu/economy';
import { space } from '@sumu/ui';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { MoneyField, useAmount } from '../../../features/MoneyField.tsx';
import { authorName, PostText, SOCIAL_TOUCH } from '../../../features/posts.tsx';
import { useAct } from '../../../features/useAct.ts';
import { api } from '../../../lib/api.ts';
import { counted, money } from '../../../lib/format.ts';
import { useRead } from '../../../lib/queries.ts';
import { t } from '../../../strings/index.ts';
import { Button } from '../../../ui/Button.tsx';
import { Load } from '../../../ui/Load.tsx';
import { Notice } from '../../../ui/Notice.tsx';
import { Options } from '../../../ui/Options.tsx';
import { Card } from '../../../ui/Rows.tsx';
import { Screen } from '../../../ui/Screen.tsx';
import { Segments } from '../../../ui/Segments.tsx';
import { Txt } from '../../../ui/Txt.tsx';

/** إعلان لمنشوري، أو عرض رعاية لمنشور صاحبه يقبل الرعاية. */
export default function CampaignScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const post = useRead('post', { params: { id }, query: {} });
  const studio = useRead('studio', {});
  return (
    <Screen
      testID="campaign"
      title={post.data?.post.mine === false ? t.studio.sponsorTitle : t.studio.promote}
      fallback="/community"
    >
      <Load query={post}>
        {(item) => <Load query={studio}>{({ ad }) => <Form post={item.post} ad={ad} />}</Load>}
      </Load>
    </Screen>
  );
}

function Form({ post, ad }: { readonly post: PostDto; readonly ad: StudioDto['ad'] }) {
  const router = useRouter();
  const act = useAct();
  const settings = useRead('socialSettings', {});
  const [days, setDays] = useState(ad.days[1] ?? ad.days[0] ?? 3);
  const [payer, setPayer] = useState('me');
  const amount = useAmount(ad.currency);
  const minor = amount.minor;
  const [min, max] = [BigInt(ad.minBudgetMinor), BigInt(ad.maxBudgetMinor)];
  const fits = minor !== null && minor >= min && minor <= max;
  const pages = settings.data?.pages ?? [];
  const start = async () => {
    if (minor === null) return;
    const body = {
      postId: post.id,
      budgetMinor: minor.toString(),
      days,
      ...(payer === 'me' ? {} : { companyId: payer }),
    };
    const done = await act.run(
      `campaign:${JSON.stringify(body)}`,
      (options) => api('startCampaign', { body }, options),
      {
        touch: [...SOCIAL_TOUCH, 'balance'],
        done: post.mine ? t.studio.started : t.studio.offered,
        inline: true,
      },
    );
    if (done !== undefined) router.replace('/community/studio');
  };
  return (
    <View style={{ gap: space.lg, paddingTop: space.sm }}>
      <Card tone="mint">
        <View style={{ gap: 4, paddingVertical: 12 }}>
          <Txt v="label" w="bold" c="inkStrong">
            {authorName(post.author)}
          </Txt>
          <PostText body={post.body} />
        </View>
      </Card>
      <MoneyField
        testID="budget"
        label={t.studio.budget}
        input={amount}
        hint={
          fits
            ? t.studio.expect(
                Number(reachFor(minor, BigInt(ad.reachMinor))).toLocaleString('en-US'),
              )
            : `${money(ad.minBudgetMinor, ad.currency)} - ${money(ad.maxBudgetMinor, ad.currency)}`
        }
        problem={minor !== null && !fits ? t.studio.budget : null}
        presets={[{ minor: min }, { minor: min * 5n }, { minor: min * 25n }]}
      />
      <Segments<string>
        label={t.studio.days}
        value={String(days)}
        onChange={(value) => setDays(Number(value))}
        options={ad.days.map((value) => ({
          value: String(value),
          label: counted(value, t.studio.day),
        }))}
      />
      {pages.length === 0 ? null : (
        <Options<string>
          label={t.studio.payFrom}
          testID="payer"
          value={payer}
          onChange={setPayer}
          options={[
            { value: 'me', label: t.studio.myAccount },
            ...pages.map((page) => ({ value: page.id, label: page.name })),
          ]}
        />
      )}
      <Notice text={`${t.studio.price(money(ad.reachMinor, ad.currency))} ${t.studio.label}`} />
      {act.error === null ? null : <Notice tone="danger" text={act.error} />}
      <Button
        testID="start-campaign"
        icon="megaphone"
        label={post.mine ? t.studio.start : t.studio.offerSponsor}
        disabled={!fits}
        busy={act.busy !== null}
        onPress={() => void start()}
      />
    </View>
  );
}
