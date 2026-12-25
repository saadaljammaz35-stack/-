import type { HomeDto } from '@sumu/contracts';
import { type AudioPlayer, createAudioPlayer, setAudioModeAsync } from 'expo-audio';
import { AppState } from 'react-native';
import { queryClient } from './query.ts';

const SOURCES = {
  salary: require('../../assets/sounds/salary.wav') as number,
  deal: require('../../assets/sounds/deal.wav') as number,
};
export type Sound = keyof typeof SOURCES;

const players = new Map<Sound, AudioPlayer>();
let ready: Promise<void> | null = null;

/**
 * صوت قصير للراتب والصفقات فقط (القسم 36). يحترم وضع الصامت، وما يقطع صوت تطبيق ثاني،
 * ولا يطلع والتطبيق في الخلفية. الصوت زيادة: فشله ما يوقف شي.
 */
export function play(sound: Sound): void {
  const phone = queryClient.getQueryData<HomeDto>(['home'])?.phone;
  if (phone?.sounds !== true || AppState.currentState === 'background') return;
  void start(sound).catch(() => undefined);
}

async function start(sound: Sound): Promise<void> {
  ready ??= setAudioModeAsync({
    playsInSilentMode: false,
    interruptionMode: 'mixWithOthers',
    shouldPlayInBackground: false,
  });
  await ready;
  let player = players.get(sound);
  if (player === undefined) {
    player = createAudioPlayer(SOURCES[sound]);
    players.set(sound, player);
  }
  await player.seekTo(0);
  player.play();
}
