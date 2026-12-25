import type { PlayerCardDto } from '@sumu/contracts';
import { space } from '@sumu/ui';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { PlayerSearch } from '../../../features/PlayerSearch.tsx';
import { useAct } from '../../../features/useAct.ts';
import { api } from '../../../lib/api.ts';
import { t } from '../../../strings/index.ts';
import { Button } from '../../../ui/Button.tsx';
import { Face } from '../../../ui/Face.tsx';
import { Field } from '../../../ui/Field.tsx';
import { IconButton } from '../../../ui/IconButton.tsx';
import { Item } from '../../../ui/Item.tsx';
import { Notice } from '../../../ui/Notice.tsx';
import { Card, Section } from '../../../ui/Rows.tsx';
import { Screen } from '../../../ui/Screen.tsx';
import { Segments } from '../../../ui/Segments.tsx';

type Mode = 'direct' | 'group';

/** محادثة مع لاعب، أو مجموعة، أو إضافة أعضاء لمجموعة موجودة. */
export default function NewMessage() {
  const router = useRouter();
  const act = useAct();
  const { addTo } = useLocalSearchParams<{ addTo?: string }>();
  const [mode, setMode] = useState<Mode>(addTo === undefined ? 'direct' : 'group');
  const [name, setName] = useState('');
  const [members, setMembers] = useState<readonly PlayerCardDto[]>([]);

  const open = (id: string) => router.replace({ pathname: '/messages/[id]', params: { id } });
  const pick = async (player: PlayerCardDto) => {
    if (mode === 'group') {
      setMembers((all) =>
        all.some((item) => item.publicNo === player.publicNo) ? all : [...all, player],
      );
      return;
    }
    const thread = await act.run(
      'direct',
      () => api('openDirect', { body: { publicNo: player.publicNo } }),
      { inline: true },
    );
    if (thread !== undefined) open(thread.id);
  };
  const numbers = members.map((player) => player.publicNo);
  const finish = async () => {
    if (addTo !== undefined) {
      const added = await act.run(
        'members',
        () => api('changeMembers', { params: { id: addTo }, body: { add: numbers } }),
        { touch: ['message'], done: t.messages.added, inline: true },
      );
      if (added !== undefined) router.back();
      return;
    }
    const group = await act.run(
      `group:${name.trim()}:${numbers.join()}`,
      (options) => api('createGroup', { body: { name: name.trim(), members: numbers } }, options),
      { touch: ['message'], inline: true },
    );
    if (group !== undefined) open(group.id);
  };

  return (
    <Screen
      testID="new-message"
      title={addTo === undefined ? t.messages.new : t.messages.addMembers}
      fallback="/messages"
      footer={
        mode === 'group' ? (
          <Button
            testID="create-group"
            label={addTo === undefined ? t.messages.create : t.messages.addMembers}
            busy={act.busy !== null}
            disabled={members.length === 0 || (addTo === undefined && name.trim().length < 2)}
            onPress={() => void finish()}
          />
        ) : undefined
      }
    >
      <View style={{ gap: space.lg, paddingTop: space.sm }}>
        {addTo === undefined ? (
          <Segments<Mode>
            label={t.messages.new}
            value={mode}
            onChange={setMode}
            options={[
              { value: 'direct', label: t.messages.new },
              { value: 'group', label: t.messages.newGroup },
            ]}
          />
        ) : null}
        {mode === 'group' && addTo === undefined ? (
          <Field
            testID="group-name"
            label={t.messages.groupName}
            hint={t.messages.groupHint}
            value={name}
            onChangeText={setName}
            maxLength={40}
          />
        ) : null}
        {act.error === null ? null : <Notice tone="danger" text={act.error} />}
        <Section title={mode === 'group' ? t.messages.addMembers : t.messages.to}>
          <PlayerSearch onPick={(player) => void pick(player)} />
        </Section>
        {mode === 'group' && members.length > 0 ? (
          <Section title={t.messages.membersCount(members.length)}>
            <Card>
              {members.map((player, index) => (
                <Item
                  key={player.publicNo}
                  leading={<Face player={player} size={40} />}
                  title={player.displayName}
                  subtitle={player.cityName}
                  trailing={
                    <IconButton
                      icon="close"
                      size={18}
                      label={t.common.remove}
                      onPress={() => setMembers((all) => all.filter((item) => item !== player))}
                    />
                  }
                  last={index === members.length - 1}
                />
              ))}
            </Card>
          </Section>
        ) : null}
      </View>
    </Screen>
  );
}
