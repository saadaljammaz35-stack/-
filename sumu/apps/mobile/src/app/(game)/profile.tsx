import type { AvatarKeyDto, MeDto } from '@sumu/contracts';
import { DisplayName } from '@sumu/contracts';
import { colors, radius, space } from '@sumu/ui';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { AvatarPicker } from '../../features/AvatarPicker.tsx';
import { copyText } from '../../features/copy.ts';
import { useHidden, useToggleHidden } from '../../features/phone.ts';
import { api, messageOf } from '../../lib/api.ts';
import { dateOnly } from '../../lib/format.ts';
import { refresh, useAccounts, useHome } from '../../lib/queries.ts';
import { setMe } from '../../lib/session.ts';
import { showToast } from '../../lib/toast.ts';
import { t } from '../../strings/index.ts';
import { AvatarImage } from '../../ui/Avatar.tsx';
import { Button } from '../../ui/Button.tsx';
import { Field } from '../../ui/Field.tsx';
import { Icon } from '../../ui/Icon.tsx';
import { IconButton } from '../../ui/IconButton.tsx';
import { useLayout } from '../../ui/layout.ts';
import { Logo } from '../../ui/Logo.tsx';
import { Money } from '../../ui/Money.tsx';
import { Press } from '../../ui/Press.tsx';
import { Card, Detail, ToggleRow } from '../../ui/Rows.tsx';
import { Screen } from '../../ui/Screen.tsx';
import { Sheet } from '../../ui/Sheet.tsx';
import { Txt } from '../../ui/Txt.tsx';

/** الهوية والملف: بطاقة لاعب افتراضية، ثم ثروته وبياناته داخل اللعبة. */
export default function Profile() {
  const home = useHome().data;
  const accounts = useAccounts().data?.accounts;
  const hidden = useHidden();
  const toggle = useToggleHidden();
  const [editing, setEditing] = useState(false);
  if (home === undefined) return null;
  const { character, city, job } = home;
  const wealth = (accounts ?? [home.account])
    .filter(({ currency }) => currency === home.account.currency)
    .reduce((total, account) => total + BigInt(account.ledgerMinor), 0n);

  return (
    <Screen testID="profile" title={t.profile.title} fallback="/">
      <View style={styles.content}>
        <View style={styles.card}>
          <View style={styles.cardHead}>
            <Logo width={74} on="green" />
            <Txt v="label" w="semibold" style={styles.cardKind}>
              {t.profile.card}
            </Txt>
          </View>
          <View style={styles.person}>
            <View style={styles.photo}>
              <AvatarImage avatar={character.avatar} size={82} />
            </View>
            <View style={styles.names}>
              <Txt testID="profile-name" v="title" w="bold" style={styles.name}>
                {character.displayName}
              </Txt>
              <Txt style={styles.sub}>{`${city.name}، ${city.countryName}`}</Txt>
            </View>
          </View>
          <Press
            testID="copy-public-no"
            accessibilityLabel={`${t.profile.publicNo}، ${character.publicNo}، ${t.common.copy}`}
            onPress={() => void copyText(character.publicNo, t.profile.copied)}
            style={styles.number}
          >
            <View style={styles.numberRow}>
              <View style={styles.names}>
                <Txt v="caption" style={styles.sub}>
                  {t.profile.publicNo}
                </Txt>
                <Txt testID="public-no" w="bold" latin style={styles.publicNo}>
                  {character.publicNo}
                </Txt>
              </View>
              <Icon name="copy" size={21} color="#CFE7D8" />
            </View>
          </Press>
          <Txt v="caption" style={styles.sub}>
            {t.profile.virtual}
          </Txt>
        </View>

        <Card tone="mint">
          <View style={styles.wealth}>
            <View style={styles.wealthHead}>
              <Txt c="inkSoft">{t.profile.wealth}</Txt>
              <IconButton
                icon={hidden ? 'eyeOff' : 'eye'}
                label={hidden ? t.home.show : t.home.hide}
                onPress={toggle}
                size={22}
              />
            </View>
            <Money
              testID="wealth"
              minor={wealth.toString()}
              currency={home.account.currency}
              hidden={hidden}
              size={28}
              spokenLabel={t.profile.wealth}
            />
            <Txt v="caption" c="inkSoft">
              {t.profile.wealthNote}
            </Txt>
          </View>
        </Card>

        <Card>
          <Detail label={t.profile.job} value={job?.title ?? t.profile.noJob} />
          <Detail label={t.profile.experience} value={String(character.experience)} />
          <Detail label={t.profile.storyAge} value={t.create.years(character.storyAge)} />
          <Detail
            label={t.profile.difficulty}
            value={t.create.difficulties[character.difficulty].title}
          />
          <Detail label={t.profile.joined} value={dateOnly(character.createdAt)} last />
        </Card>

        <Card>
          <ToggleRow
            testID="searchable"
            title={t.profile.searchable}
            subtitle={t.profile.searchableHint}
            value={character.searchable}
            onChange={(searchable) =>
              void save({ searchable }).catch((cause: unknown) =>
                showToast({ tone: 'warning', title: messageOf(cause) }),
              )
            }
            last
          />
        </Card>
        <Button
          testID="edit-profile"
          kind="secondary"
          icon="person"
          label={t.profile.edit}
          onPress={() => setEditing(true)}
        />
      </View>
      <EditSheet
        open={editing}
        name={character.displayName}
        avatar={character.avatar}
        onClose={() => setEditing(false)}
      />
    </Screen>
  );
}

type ProfileChange = {
  readonly displayName?: string;
  readonly avatar?: AvatarKeyDto;
  readonly searchable?: boolean;
};

async function save(change: ProfileChange): Promise<MeDto> {
  const me = await api('updateProfile', { body: change });
  await setMe(me);
  await refresh('profile');
  return me;
}

function EditSheet({
  open,
  name,
  avatar,
  onClose,
}: {
  readonly open: boolean;
  readonly name: string;
  readonly avatar: AvatarKeyDto;
  readonly onClose: () => void;
}) {
  return (
    <Sheet open={open} title={t.profile.editTitle} onClose={onClose} testID="edit-profile-sheet">
      <EditForm key={String(open)} name={name} avatar={avatar} onClose={onClose} />
    </Sheet>
  );
}

function EditForm({
  name,
  avatar,
  onClose,
}: {
  readonly name: string;
  readonly avatar: AvatarKeyDto;
  readonly onClose: () => void;
}) {
  const { width } = useLayout();
  const [displayName, setDisplayName] = useState(name);
  const [picked, setPicked] = useState(avatar);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    if (!DisplayName.safeParse(displayName).success) {
      setError(t.create.nameInvalid);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await save({ displayName, avatar: picked });
      showToast({ tone: 'success', title: t.profile.saved });
      onClose();
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Field
        testID="edit-name"
        label={t.create.nameLabel}
        value={displayName}
        onChangeText={setDisplayName}
        maxLength={40}
        autoCorrect={false}
        error={error}
      />
      <AvatarPicker value={picked} width={width - 40} onChange={setPicked} />
      <Button
        testID="save-profile"
        label={t.common.save}
        busy={busy}
        onPress={() => void submit()}
      />
    </>
  );
}

const styles = StyleSheet.create({
  content: { gap: space.lg, paddingTop: space.sm },
  card: {
    borderRadius: radius.card,
    backgroundColor: colors.greenDarker,
    paddingHorizontal: 20,
    paddingVertical: 18,
    gap: space.lg,
  },
  cardHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  cardKind: { color: '#CFE7D8' },
  person: { flexDirection: 'row', alignItems: 'center', gap: 15 },
  photo: {
    borderRadius: 48,
    borderWidth: 3,
    borderColor: 'rgba(255,255,255,0.22)',
  },
  names: { flex: 1 },
  name: { color: colors.surface },
  sub: { color: '#CFE7D8' },
  number: {
    borderRadius: 14,
    backgroundColor: 'rgba(255,255,255,0.09)',
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  numberRow: { flexDirection: 'row', alignItems: 'center' },
  publicNo: { color: colors.surface, fontSize: 20, lineHeight: 30 },
  wealth: { paddingVertical: 14, gap: 2 },
  wealthHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
});
