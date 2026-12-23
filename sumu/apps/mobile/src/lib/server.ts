import Constants from 'expo-constants';
import { Platform } from 'react-native';
import { readJson, writeJson, forget } from './storage.ts';
import { createStore } from './store.ts';

const KEY = 'sumu.server';
const API_PORT = 4800;

export const channel = process.env.EXPO_PUBLIC_SUMU_CHANNEL ?? 'development';
/** تغيير عنوان الخادم من داخل التطبيق لنسخ التجربة في الجوال فقط. نسخة النشر مثبتة، والويب من نفس خادمه. */
export const canChooseServer = channel !== 'production' && Platform.OS !== 'web';

function detect(): string {
  const configured = process.env.EXPO_PUBLIC_SUMU_API;
  if (configured) return configured.replace(/\/+$/, '');
  if (Platform.OS === 'web') {
    const { protocol, hostname, port, origin } = window.location;
    // خادم Expo للتطوير يقدّم الواجهة من 8081، والواجهة البرمجية على نفس الجهاز بمنفذها.
    return port === '8081' ? `${protocol}//${hostname}:${API_PORT}` : origin;
  }
  const host = Constants.expoConfig?.hostUri?.split(':')[0];
  return host ? `http://${host}:${API_PORT}` : '';
}

export const server = createStore<string>(detect());

/** يقبل «192.168.1.20» أو العنوان الكامل، ويكمل الناقص. */
export function normalizeServer(input: string): string | null {
  const text = input.trim().replace(/\/+$/, '');
  if (text === '') return null;
  const withScheme = /^https?:\/\//i.test(text) ? text : `http://${text}`;
  const match = /^(https?):\/\/([a-z0-9.-]+|\[[0-9a-f:]+\])(?::(\d{2,5}))?$/i.exec(withScheme);
  if (match === null) return null;
  const [, scheme = 'http', host = '', port] = match;
  const local = scheme.toLowerCase() === 'http' && port === undefined;
  return `${scheme.toLowerCase()}://${host.toLowerCase()}${port ? `:${port}` : local ? `:${API_PORT}` : ''}`;
}

export async function loadServer(): Promise<void> {
  if (!canChooseServer) return;
  const saved = await readJson<string>(KEY);
  if (saved !== null) server.set(saved);
}

export async function chooseServer(url: string): Promise<void> {
  server.set(url);
  await writeJson(KEY, url);
}

export async function resetServer(): Promise<void> {
  server.set(detect());
  await forget(KEY);
}
