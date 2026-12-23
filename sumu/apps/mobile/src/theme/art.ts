// ملف مولّد من design/art/build.ts (pnpm art). لا يُعدّل باليد.
import type { AvatarKeyDto, ModuleId } from '@sumu/contracts';
import type { ImageSourcePropType } from 'react-native';

export const appIcons: Readonly<Record<ModuleId, ImageSourcePropType>> = {
  city_market: require('../../assets/icons/city_market.webp'),
  real_estate: require('../../assets/icons/real_estate.webp'),
  aviation: require('../../assets/icons/aviation.webp'),
  main_bank: require('../../assets/icons/main_bank.webp'),
  identity: require('../../assets/icons/identity.webp'),
  contracts: require('../../assets/icons/contracts.webp'),
  documents: require('../../assets/icons/documents.webp'),
  stocks: require('../../assets/icons/stocks.webp'),
  storefront: require('../../assets/icons/storefront.webp'),
  company_hub: require('../../assets/icons/company_hub.webp'),
  shipments: require('../../assets/icons/shipments.webp'),
  second_bank: require('../../assets/icons/second_bank.webp'),
  health: require('../../assets/icons/health.webp'),
  news: require('../../assets/icons/news.webp'),
  hospitality: require('../../assets/icons/hospitality.webp'),
  booking: require('../../assets/icons/booking.webp'),
  road_transport: require('../../assets/icons/road_transport.webp'),
  rival_airline: require('../../assets/icons/rival_airline.webp'),
  telecom: require('../../assets/icons/telecom.webp'),
  delivery: require('../../assets/icons/delivery.webp'),
  groceries: require('../../assets/icons/groceries.webp'),
  extra_account: require('../../assets/icons/extra_account.webp'),
  portfolio: require('../../assets/icons/portfolio.webp'),
  installments: require('../../assets/icons/installments.webp'),
  tasks: require('../../assets/icons/tasks.webp'),
  jobs: require('../../assets/icons/jobs.webp'),
  study: require('../../assets/icons/study.webp'),
  freelance: require('../../assets/icons/freelance.webp'),
  auctions: require('../../assets/icons/auctions.webp'),
  garage: require('../../assets/icons/garage.webp'),
  government: require('../../assets/icons/government.webp'),
  courts: require('../../assets/icons/courts.webp'),
  contests: require('../../assets/icons/contests.webp'),
  leaders: require('../../assets/icons/leaders.webp'),
  community: require('../../assets/icons/community.webp'),
  messages: require('../../assets/icons/messages.webp'),
  clubs: require('../../assets/icons/clubs.webp'),
  membership: require('../../assets/icons/membership.webp'),
  transactions: require('../../assets/icons/transactions.webp'),
  notifications: require('../../assets/icons/notifications.webp'),
  settings: require('../../assets/icons/settings.webp'),
};

export const avatarArt: Readonly<Record<AvatarKeyDto, ImageSourcePropType>> = {
  falcon: require('../../assets/avatars/falcon.webp'),
  palm: require('../../assets/avatars/palm.webp'),
  dallah: require('../../assets/avatars/dallah.webp'),
  tower: require('../../assets/avatars/tower.webp'),
  camel: require('../../assets/avatars/camel.webp'),
  tent: require('../../assets/avatars/tent.webp'),
  star: require('../../assets/avatars/star.webp'),
  wave: require('../../assets/avatars/wave.webp'),
};

export const cardArt = {
  bank: require('../../assets/images/bank-card.webp') as ImageSourcePropType,
  transfer: require('../../assets/images/transfer-strip.webp') as ImageSourcePropType,
  home: require('../../assets/images/home-card.webp') as ImageSourcePropType,
};
