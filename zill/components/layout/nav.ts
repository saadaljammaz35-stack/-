import { Activity, FlaskConical, Home, Info, LayoutDashboard, Map as MapIcon, Navigation, Route, Settings, Droplets } from 'lucide-react';
import type { MessageKey } from '@/locales/ar';

export const NAV: { href: string; key: MessageKey; icon: typeof Home; mobile?: boolean }[] = [
  { href: '/', key: 'nav.home', icon: Home, mobile: true },
  { href: '/map', key: 'nav.map', icon: MapIcon, mobile: true },
  { href: '/routes', key: 'nav.routes', icon: Route, mobile: true },
  { href: '/navigate', key: 'nav.navigate', icon: Navigation },
  { href: '/services', key: 'nav.services', icon: Droplets },
  { href: '/settings', key: 'nav.settings', icon: Settings, mobile: true },
  { href: '/control', key: 'nav.control', icon: LayoutDashboard },
  { href: '/research', key: 'nav.research', icon: FlaskConical },
  { href: '/about', key: 'nav.about', icon: Info },
  { href: '/status', key: 'nav.status', icon: Activity },
];

export function isActive(path: string, href: string): boolean {
  return href === '/' ? path === '/' : path === href || path.startsWith(`${href}/`);
}
