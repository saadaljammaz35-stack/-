import { AVATARS, type AvatarKeyDto, type CityDto, DisplayName } from '@sumu/contracts';
import { colors, radius, space } from '@sumu/ui';
import * as Crypto from 'expo-crypto';
import { type ReactNode, useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { AvatarPicker } from '../features/AvatarPicker.tsx';
import { api, hasCode, messageOf } from '../lib/api.ts';
import { money } from '../lib/format.ts';
import { useStartOptions } from '../lib/queries.ts';
import { refreshMe, session, setMe, signOut } from '../lib/session.ts';
import { forget, readJson, writeJson } from '../lib/storage.ts';
import { useStore } from '../lib/store.ts';
import { t } from '../strings/index.ts';
import { AvatarImage } from '../ui/Avatar.tsx';
import { Button } from '../ui/Button.tsx';
import { Field } from '../ui/Field.tsx';
import { Icon } from '../ui/Icon.tsx';
import { useLayout } from '../ui/layout.ts';
import { Notice } from '../ui/Notice.tsx';
import { Press } from '../ui/Press.tsx';
import { Card, Detail } from '../ui/Rows.tsx';
import { Screen } from '../ui/Screen.tsx';
import { LoadError, Loading } from '../ui/States.tsx';
import { Txt } from '../ui/Txt.tsx';

type Difficulty = 'easy' | 'medium' | 'hard';
const LEVELS: readonly Difficulty[] = ['easy', 'medium', 'hard'];
const STEPS = 4;

interface Draft {
  readonly step: number;
  readonly displayName: string;
  readonly avatar: AvatarKeyDto;
  readonly cityId: string;
  readonly difficulty: Difficulty;
  /** مرجع ثابت للإنشاء: إعادة المحاولة بعد انقطاع لا تنشئ شخصية ثانية ولا حساباً ثانياً. */
  readonly key: string;
}

export default function CreateCharacter() {
  const userId = useStore(session, (state) =>
    state.status === 'in' ? (state.me?.user.id ?? null) : null,
  );
  const options = useStartOptions();
  const [draft, setDraft] = useState<Draft | null>(null);
  const storageKey = `sumu.create.${userId ?? ''}`;

  useEffect(() => {
    if (userId === null) return;
    void readJson<Draft>(`sumu.create.${userId}`).then((saved) =>
      setDraft(
        saved ?? {
          step: 1,
          displayName: '',
          avatar: AVATARS[0],
          cityId: '',
          difficulty: 'medium',
          key: Crypto.randomUUID(),
        },
      ),
    );
  }, [userId]);

  if (options.isError && options.data === undefined) {
    return (
      <Screen title={t.create.title} back={false}>
        <LoadError error={options.error} onRetry={() => void options.refetch()} />
      </Screen>
    );
  }
  if (draft === null || options.data === undefined) {
    return (
      <Screen title={t.create.title} back={false}>
        <Loading />
      </Screen>
    );
  }
  return (
    <Wizard
      draft={draft}
      cities={options.data.cities}
      onChange={(change) => {
        const next = { ...draft, ...change };
        setDraft(next);
        void writeJson(storageKey, next);
      }}
      onDone={() => forget(storageKey)}
    />
  );
}

interface WizardProps {
  readonly draft: Draft;
  readonly cities: readonly CityDto[];
  readonly onChange: (change: Partial<Draft>) => void;
  readonly onDone: () => Promise<void>;
}

function Wizard({ draft, cities, onChange, onDone }: WizardProps) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { step } = draft;
  const starts = cities.filter((city) => city.startCity);
  const city = starts.find(({ id }) => id === draft.cityId) ?? starts[0];

  const next = () => {
    if (step === 1 && !DisplayName.safeParse(draft.displayName).success) {
      setError(t.create.nameInvalid);
      return;
    }
    setError(null);
    onChange({ step: step + 1, ...(city === undefined ? {} : { cityId: city.id }) });
  };

  const submit = async () => {
    if (city === undefined) return;
    setBusy(true);
    setError(null);
    try {
      const me = await api(
        'createCharacter',
        {
          body: {
            displayName: draft.displayName,
            avatar: draft.avatar,
            cityId: city.id,
            difficulty: draft.difficulty,
          },
        },
        { idempotencyKey: draft.key },
      );
      await onDone();
      await setMe(me);
    } catch (cause) {
      if (hasCode(cause, 'CHARACTER_EXISTS')) {
        await onDone();
        await refreshMe();
        return;
      }
      setBusy(false);
      setError(messageOf(cause));
      if (hasCode(cause, 'NAME_NOT_ALLOWED')) onChange({ step: 1, key: Crypto.randomUUID() });
    }
  };

  return (
    <Screen
      testID={`create-step-${step}`}
      title={t.create.title}
      back={
        step === 1
          ? false
          : () => {
              setError(null);
              onChange({ step: step - 1 });
            }
      }
      footer={
        <>
          {error === null ? null : <Notice tone="danger" text={error} testID="create-error" />}
          {step < STEPS ? (
            <Button testID="create-next" label={t.common.next} onPress={next} />
          ) : (
            <Button
              testID="create-submit"
              label={t.create.submit}
              busy={busy}
              onPress={() => void submit()}
            />
          )}
        </>
      }
    >
      <Progress step={step} />
      {step === 1 ? <NameStep draft={draft} onChange={onChange} onSubmit={next} /> : null}
      {step === 2 ? <CityStep cities={cities} selected={city?.id} onChange={onChange} /> : null}
      {step === 3 ? <DifficultyStep draft={draft} onChange={onChange} /> : null}
      {step === 4 && city !== undefined ? <ReviewStep draft={draft} city={city} /> : null}
    </Screen>
  );
}

function Progress({ step }: { readonly step: number }) {
  return (
    <View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={t.create.step(step, STEPS)}
      style={styles.progress}
    >
      {Array.from({ length: STEPS }, (_, index) => (
        <View key={index} style={[styles.segment, index < step && styles.segmentDone]} />
      ))}
    </View>
  );
}

function Heading({ title, body }: { readonly title: string; readonly body: string }) {
  return (
    <View style={styles.heading}>
      <Txt v="title" w="bold" c="inkStrong" accessibilityRole="header">
        {title}
      </Txt>
      <Txt c="inkSoft">{body}</Txt>
    </View>
  );
}

type StepProps = { readonly draft: Draft; readonly onChange: (change: Partial<Draft>) => void };

function NameStep({ draft, onChange, onSubmit }: StepProps & { readonly onSubmit: () => void }) {
  const { width, margin } = useLayout();
  return (
    <View style={styles.step}>
      <Heading title={t.create.nameTitle} body={t.create.nameBody} />
      <Field
        testID="display-name"
        label={t.create.nameLabel}
        value={draft.displayName}
        onChangeText={(displayName) => onChange({ displayName })}
        placeholder={t.create.namePlaceholder}
        maxLength={40}
        autoCorrect={false}
        returnKeyType="next"
        onSubmitEditing={onSubmit}
      />
      <Txt w="bold" c="inkStrong" accessibilityRole="header" style={styles.subheading}>
        {t.create.avatarTitle}
      </Txt>
      <AvatarPicker
        value={draft.avatar}
        width={width - margin * 2}
        onChange={(avatar) => onChange({ avatar })}
      />
    </View>
  );
}

function CityStep({
  cities,
  selected,
  onChange,
}: {
  readonly cities: readonly CityDto[];
  readonly selected: string | undefined;
  readonly onChange: (change: Partial<Draft>) => void;
}) {
  return (
    <View style={styles.step}>
      <Heading title={t.create.cityTitle} body={t.create.cityBody} />
      <View
        accessibilityRole="radiogroup"
        accessibilityLabel={t.create.cityTitle}
        style={styles.list}
      >
        {cities.map((city) => (
          <Option
            key={city.id}
            testID={`city-${city.id}`}
            title={`${city.name}، ${city.countryName}`}
            selected={city.id === selected}
            note={city.startCity ? undefined : t.create.notYet}
            disabled={!city.startCity}
            onPress={() => onChange({ cityId: city.id })}
          >
            <Txt v="label" c="inkSoft">
              {t.create.living}: {t.create.perDay(money(city.livingCostDailyMinor, city.currency))}
            </Txt>
            <Txt v="label" c="inkSoft">
              {t.create.opportunities}: {city.opportunities}
            </Txt>
          </Option>
        ))}
      </View>
    </View>
  );
}

function DifficultyStep({ draft, onChange }: StepProps) {
  return (
    <View style={styles.step}>
      <Heading title={t.create.difficultyTitle} body={t.create.difficultyBody} />
      <View
        accessibilityRole="radiogroup"
        accessibilityLabel={t.create.difficultyTitle}
        style={styles.list}
      >
        {LEVELS.map((level) => (
          <Option
            key={level}
            testID={`difficulty-${level}`}
            title={t.create.difficulties[level].title}
            selected={level === draft.difficulty}
            onPress={() => onChange({ difficulty: level })}
          >
            <Txt v="label" c="inkSoft">
              {t.create.difficulties[level].body}
            </Txt>
          </Option>
        ))}
      </View>
    </View>
  );
}

function ReviewStep({ draft, city }: { readonly draft: Draft; readonly city: CityDto }) {
  return (
    <View style={styles.step}>
      <View style={styles.reviewHead}>
        <AvatarImage avatar={draft.avatar} size={92} />
        <Txt v="title" w="bold" c="inkStrong" center accessibilityRole="header">
          {draft.displayName.trim()}
        </Txt>
      </View>
      <Card>
        <Detail label={t.create.city} value={`${city.name}، ${city.countryName}`} />
        <Detail label={t.create.difficulty} value={t.create.difficulties[draft.difficulty].title} />
        <Detail label={t.create.storyAge} value={t.create.years(18)} />
        <Detail label={t.create.startBalance} value={money('0', city.currency)} strong last />
      </Card>
      <Notice icon="card" text={t.create.includes} />
      <Button kind="quiet" label={t.connecting.signOut} onPress={() => void signOut()} />
    </View>
  );
}

function Option({
  title,
  note,
  selected,
  disabled = false,
  onPress,
  children,
  testID,
}: {
  readonly title: string;
  readonly note?: string | undefined;
  readonly selected: boolean;
  readonly disabled?: boolean;
  readonly onPress: () => void;
  readonly children: ReactNode;
  readonly testID: string;
}) {
  return (
    <Press
      testID={testID}
      accessibilityRole="radio"
      accessibilityState={{ checked: selected, selected, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[styles.option, selected && styles.optionSelected, disabled && styles.optionOff]}
    >
      <View style={styles.optionRow}>
        <View style={styles.optionText}>
          <View style={styles.optionTitle}>
            <Txt w="bold" c="inkStrong">
              {title}
            </Txt>
            {note === undefined ? null : (
              <Txt v="caption" w="semibold" c="warning" style={styles.tag}>
                {note}
              </Txt>
            )}
          </View>
          {children}
        </View>
        <View style={[styles.radio, selected && styles.radioOn]}>
          {selected ? <Icon name="check" size={15} color={colors.surface} weight={2.6} /> : null}
        </View>
      </View>
    </Press>
  );
}

const styles = StyleSheet.create({
  progress: { flexDirection: 'row', gap: 6, paddingVertical: space.sm },
  segment: { flex: 1, height: 5, borderRadius: 3, backgroundColor: colors.line },
  segmentDone: { backgroundColor: colors.green },
  step: { gap: space.lg, paddingTop: space.md },
  heading: { gap: space.xs },
  subheading: { fontSize: 17, marginTop: space.xs },
  list: { gap: space.md },
  option: {
    borderWidth: 1,
    borderColor: colors.fieldBorder,
    borderRadius: radius.tile,
    backgroundColor: colors.surface,
    padding: 15,
  },
  optionSelected: {
    borderWidth: 2,
    borderColor: colors.greenDarker,
    backgroundColor: '#EFF8F2',
    padding: 14,
  },
  optionOff: { backgroundColor: 'transparent', borderStyle: 'dashed' },
  optionRow: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  optionText: { flex: 1, gap: 2 },
  optionTitle: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  tag: {
    backgroundColor: colors.warningSoft,
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 1,
    overflow: 'hidden',
  },
  radio: {
    width: 26,
    height: 26,
    borderRadius: 13,
    borderWidth: 1.5,
    borderColor: colors.fieldBorder,
    alignItems: 'center',
    justifyContent: 'center',
  },
  radioOn: { backgroundColor: colors.green, borderColor: colors.green },
  reviewHead: { alignItems: 'center', gap: space.sm },
});
