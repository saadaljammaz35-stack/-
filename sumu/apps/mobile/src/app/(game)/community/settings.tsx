import type { SocialSettingsDto } from '@sumu/contracts';
import { space } from '@sumu/ui';
import { useState } from 'react';
import { View } from 'react-native';
import { SOCIAL_TOUCH } from '../../../features/posts.tsx';
import { useAct } from '../../../features/useAct.ts';
import { api } from '../../../lib/api.ts';
import { useRead } from '../../../lib/queries.ts';
import { t } from '../../../strings/index.ts';
import { Button } from '../../../ui/Button.tsx';
import { Field } from '../../../ui/Field.tsx';
import { Load } from '../../../ui/Load.tsx';
import { Notice } from '../../../ui/Notice.tsx';
import { Options } from '../../../ui/Options.tsx';
import { Section } from '../../../ui/Rows.tsx';
import { Screen } from '../../../ui/Screen.tsx';

export default function CommunitySettings() {
  const query = useRead('socialSettings', {});
  return (
    <Screen testID="social-settings" title={t.community.settings} fallback="/community">
      <Load query={query}>{(data) => <Form key={data.bio} data={data} />}</Load>
    </Screen>
  );
}

function Form({ data }: { readonly data: SocialSettingsDto }) {
  const act = useAct();
  const [bio, setBio] = useState(data.bio);
  const save = (body: { bio?: string; messagePolicy?: SocialSettingsDto['messagePolicy'] }) =>
    void act.run('social-settings', () => api('updateSocial', { body }), {
      touch: SOCIAL_TOUCH,
      done: t.community.saved,
      inline: true,
    });
  return (
    <View style={{ gap: space.xl, paddingTop: space.sm }}>
      <View style={{ gap: space.md }}>
        <Field
          testID="bio"
          label={t.community.bio}
          hint={t.community.bioHint}
          value={bio}
          onChangeText={setBio}
          maxLength={data.limits.bio}
          multiline
        />
        <Button
          testID="save-bio"
          label={t.common.save}
          busy={act.busy !== null}
          disabled={bio.trim() === data.bio}
          onPress={() => save({ bio: bio.trim() })}
        />
        {act.error === null ? null : <Notice tone="danger" text={act.error} />}
      </View>
      <Section title={t.community.whoWrites}>
        <Options<SocialSettingsDto['messagePolicy']>
          label={t.community.whoWrites}
          testID="policy"
          value={data.messagePolicy}
          onChange={(messagePolicy) => save({ messagePolicy })}
          options={data.policies.map((policy) => ({
            value: policy.id as SocialSettingsDto['messagePolicy'],
            label: policy.name,
            hint: policy.about,
          }))}
        />
      </Section>
    </View>
  );
}
