// ملف مولّد من design/art/build.ts (pnpm art). لا يُعدّل باليد.
import type { AvatarKeyDto, ModuleId, Wallpaper } from '@sumu/contracts';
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
  projects: require('../../assets/icons/projects.webp'),
  credit: require('../../assets/icons/credit.webp'),
  trader_tools: require('../../assets/icons/trader_tools.webp'),
  notes: require('../../assets/icons/notes.webp'),
  games: require('../../assets/icons/games.webp'),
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
  store: require('../../assets/icons/store.webp'),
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

export const goodPictures: Readonly<Record<string, ImageSourcePropType>> = {
  coffee: require('../../assets/goods/coffee.webp'),
  dates: require('../../assets/goods/dates.webp'),
  rice: require('../../assets/goods/rice.webp'),
  chicken: require('../../assets/goods/chicken.webp'),
  water: require('../../assets/goods/water.webp'),
  chocolate: require('../../assets/goods/chocolate.webp'),
  honey: require('../../assets/goods/honey.webp'),
  vegetables: require('../../assets/goods/vegetables.webp'),
  perfume: require('../../assets/goods/perfume.webp'),
  oud: require('../../assets/goods/oud.webp'),
  thobe: require('../../assets/goods/thobe.webp'),
  abaya: require('../../assets/goods/abaya.webp'),
  shoes: require('../../assets/goods/shoes.webp'),
  headphones: require('../../assets/goods/headphones.webp'),
  phone: require('../../assets/goods/phone.webp'),
  laptop: require('../../assets/goods/laptop.webp'),
  tv: require('../../assets/goods/tv.webp'),
  coffee_set: require('../../assets/goods/coffee_set.webp'),
  sofa: require('../../assets/goods/sofa.webp'),
  carpet: require('../../assets/goods/carpet.webp'),
  watch: require('../../assets/goods/watch.webp'),
  gold_bar: require('../../assets/goods/gold_bar.webp'),
  painting: require('../../assets/goods/painting.webp'),
  dagger: require('../../assets/goods/dagger.webp'),
  falcon: require('../../assets/goods/falcon.webp'),
  diamond: require('../../assets/goods/diamond.webp'),
  camel: require('../../assets/goods/camel.webp'),
  seeds: require('../../assets/goods/seeds.webp'),
  wheat: require('../../assets/goods/wheat.webp'),
  cocoa: require('../../assets/goods/cocoa.webp'),
  cotton: require('../../assets/goods/cotton.webp'),
  leather: require('../../assets/goods/leather.webp'),
  wood: require('../../assets/goods/wood.webp'),
  plastic: require('../../assets/goods/plastic.webp'),
  glass: require('../../assets/goods/glass.webp'),
  chips: require('../../assets/goods/chips.webp'),
  steel: require('../../assets/goods/steel.webp'),
  cement: require('../../assets/goods/cement.webp'),
  fuel: require('../../assets/goods/fuel.webp'),
  medical: require('../../assets/goods/medical.webp'),
  books: require('../../assets/goods/books.webp'),
  linen: require('../../assets/goods/linen.webp'),
  spares: require('../../assets/goods/spares.webp'),
};

export const propertyPictures: Readonly<Record<string, ImageSourcePropType>> = {
  studio: require('../../assets/property/studio.webp'),
  apartment: require('../../assets/property/apartment.webp'),
  villa: require('../../assets/property/villa.webp'),
  shop: require('../../assets/property/shop.webp'),
  office: require('../../assets/property/office.webp'),
  warehouse: require('../../assets/property/warehouse.webp'),
  factory: require('../../assets/property/factory.webp'),
  farm: require('../../assets/property/farm.webp'),
  land: require('../../assets/property/land.webp'),
  quarter: require('../../assets/property/quarter.webp'),
  building: require('../../assets/property/building.webp'),
  hotel: require('../../assets/property/hotel.webp'),
  tower: require('../../assets/property/tower.webp'),
  palace: require('../../assets/property/palace.webp'),
};

export const cityPictures: Readonly<Record<string, ImageSourcePropType>> = {
  riyadh: require('../../assets/cities/riyadh.webp'),
  jeddah: require('../../assets/cities/jeddah.webp'),
  dammam: require('../../assets/cities/dammam.webp'),
  dubai: require('../../assets/cities/dubai.webp'),
  london: require('../../assets/cities/london.webp'),
};

export const vehiclePictures: Readonly<Record<string, ImageSourcePropType>> = {
  car: require('../../assets/vehicles/car.webp'),
  suv: require('../../assets/vehicles/suv.webp'),
  sport: require('../../assets/vehicles/sport.webp'),
  luxury: require('../../assets/vehicles/luxury.webp'),
  pickup: require('../../assets/vehicles/pickup.webp'),
  truck: require('../../assets/vehicles/truck.webp'),
  yacht: require('../../assets/vehicles/yacht.webp'),
  jet: require('../../assets/vehicles/jet.webp'),
  plane: require('../../assets/vehicles/plane.webp'),
};

/** deep لشاشة القفل، وlight شفافة خلف تطبيقات الرئيسية. */
export const wallpaperArt: Readonly<
  Record<Wallpaper, { readonly deep: ImageSourcePropType; readonly light: ImageSourcePropType }>
> = {
  riyadh: {
    deep: require('../../assets/wallpapers/riyadh_deep.webp'),
    light: require('../../assets/wallpapers/riyadh_light.webp'),
  },
  dunes: {
    deep: require('../../assets/wallpapers/dunes_deep.webp'),
    light: require('../../assets/wallpapers/dunes_light.webp'),
  },
  palms: {
    deep: require('../../assets/wallpapers/palms_deep.webp'),
    light: require('../../assets/wallpapers/palms_light.webp'),
  },
  sadu: {
    deep: require('../../assets/wallpapers/sadu_deep.webp'),
    light: require('../../assets/wallpapers/sadu_light.webp'),
  },
  stars: {
    deep: require('../../assets/wallpapers/stars_deep.webp'),
    light: require('../../assets/wallpapers/stars_light.webp'),
  },
};

export const cardArt = {
  bank: require('../../assets/images/bank-card.webp') as ImageSourcePropType,
  transfer: require('../../assets/images/transfer-strip.webp') as ImageSourcePropType,
  home: require('../../assets/images/home-card.webp') as ImageSourcePropType,
};

/** بطاقات المتجر: نفس الرسم بلون المقتنى. */
export const cardLooks: Readonly<
  Record<string, { readonly bank: ImageSourcePropType; readonly home: ImageSourcePropType }>
> = {
  card_night: {
    bank: require('../../assets/images/bank-card_night.webp'),
    home: require('../../assets/images/home-card_night.webp'),
  },
  card_coffee: {
    bank: require('../../assets/images/bank-card_coffee.webp'),
    home: require('../../assets/images/home-card_coffee.webp'),
  },
  card_slate: {
    bank: require('../../assets/images/bank-card_slate.webp'),
    home: require('../../assets/images/home-card_slate.webp'),
  },
  card_wine: {
    bank: require('../../assets/images/bank-card_wine.webp'),
    home: require('../../assets/images/home-card_wine.webp'),
  },
  card_royal: {
    bank: require('../../assets/images/bank-card_royal.webp'),
    home: require('../../assets/images/home-card_royal.webp'),
  },
};
