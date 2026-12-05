import { redirect } from 'next/navigation';

/** Alias: preferences live on the settings page. */
export default function PreferencesPage() {
  redirect('/settings');
}
