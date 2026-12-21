import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { CONFIG, loadConfig } from './config.js';
import { DbService } from './db/db.service.js';
import { AuthGuard } from './common/auth.guard.js';
import { AllExceptionsFilter } from './common/exception.filter.js';
import { SessionsService } from './common/sessions.service.js';
import { AuthController } from './modules/auth/auth.controller.js';
import { AuthService } from './modules/auth/auth.service.js';
import { OtpService } from './modules/auth/otp.service.js';
import { BillingController } from './modules/billing/billing.controller.js';
import { BillingService } from './modules/billing/billing.service.js';
import { PlansService } from './modules/billing/plans.service.js';
import { CatalogController } from './modules/catalog/catalog.controller.js';
import { CatalogService } from './modules/catalog/catalog.service.js';
import { DevController } from './modules/dev/dev.controller.js';
import { DevicesController } from './modules/devices/devices.controller.js';
import { DevicesService } from './modules/devices/devices.service.js';
import { KitchenController } from './modules/kitchen/kitchen.controller.js';
import { KitchenService } from './modules/kitchen/kitchen.service.js';
import { LifecycleService } from './modules/lifecycle/lifecycle.service.js';
import { NotificationsService } from './modules/notifications/notifications.service.js';
import { OnboardingController } from './modules/onboarding/onboarding.controller.js';
import { OnboardingService } from './modules/onboarding/onboarding.service.js';
import { OnlineOrdersService } from './modules/orders/online-orders.service.js';
import { OrdersController, StoreController } from './modules/orders/orders.controller.js';
import { OrdersService } from './modules/orders/orders.service.js';
import { OsController } from './modules/os/os.controller.js';
import { OsService } from './modules/os/os.service.js';
import { MockPaymentProvider } from './modules/payments/mock-provider.js';
import { WebhooksService } from './modules/payments/webhooks.service.js';
import { PosController } from './modules/pos/pos.controller.js';
import { ShiftsService } from './modules/pos/shifts.service.js';
import { RealtimeController } from './modules/realtime/realtime.controller.js';
import { RealtimeService } from './modules/realtime/realtime.service.js';
import { ReportsController } from './modules/reports/reports.controller.js';
import { ReportsService } from './modules/reports/reports.service.js';
import { SettingsService } from './modules/settings/settings.service.js';
import { StorageService } from './modules/storage/storage.service.js';
import { SyncService } from './modules/sync/sync.service.js';
import { InvitationsController, StaffController } from './modules/staff/staff.controller.js';
import { StaffService } from './modules/staff/staff.service.js';
import { GiftCardsController, GiftCardsPublicController } from './modules/gift-cards/gift-cards.controller.js';
import { GiftCardsService } from './modules/gift-cards/gift-cards.service.js';
import { BookingsController, BookingsPublicController } from './modules/bookings/bookings.controller.js';
import { BookingsService } from './modules/bookings/bookings.service.js';
import { PartnersController, PartnersOsController } from './modules/partners/partners.controller.js';
import { PartnersService } from './modules/partners/partners.service.js';
import { CameraAgentController, CamerasController, CamerasOsController } from './modules/cameras/cameras.controller.js';
import { CamerasService } from './modules/cameras/cameras.service.js';
import { PayablesController, PurchaseOrdersController, PurchaseReceiptsController, SuppliersController } from './modules/purchasing/purchasing.controller.js';
import { SuppliersService } from './modules/purchasing/suppliers.service.js';
import { PurchaseOrdersService } from './modules/purchasing/purchase-orders.service.js';
import { PayablesService } from './modules/purchasing/payables.service.js';
import { ExpensesController } from './modules/expenses/expenses.controller.js';
import { ExpensesService } from './modules/expenses/expenses.service.js';
import { HealthController } from './health.controller.js';

/**
 * تسنّد — وحدة واحدة (Modular Monolith): الوحدات منفصلة منطقيًا بمجلدات وخدمات، وتعمل في عملية واحدة.
 */
@Module({
  controllers: [
    HealthController,
    AuthController,
    BillingController,
    OnboardingController,
    CatalogController,
    PosController,
    OrdersController,
    StoreController,
    KitchenController,
    DevicesController,
    RealtimeController,
    ReportsController,
    OsController,
    StaffController,
    InvitationsController,
    GiftCardsController,
    GiftCardsPublicController,
    BookingsController,
    BookingsPublicController,
    PartnersController,
    PartnersOsController,
    CamerasController,
    CameraAgentController,
    CamerasOsController,
    SuppliersController,
    PurchaseOrdersController,
    PurchaseReceiptsController,
    PayablesController,
    ExpensesController,
    DevController,
  ],
  providers: [
    { provide: CONFIG, useFactory: () => loadConfig() },
    DbService,
    SessionsService,
    { provide: APP_GUARD, useClass: AuthGuard },
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
    SettingsService,
    NotificationsService,
    StorageService,
    OtpService,
    AuthService,
    PlansService,
    BillingService,
    MockPaymentProvider,
    WebhooksService,
    OnboardingService,
    CatalogService,
    ShiftsService,
    OrdersService,
    OnlineOrdersService,
    KitchenService,
    DevicesService,
    RealtimeService,
    SyncService,
    ReportsService,
    LifecycleService,
    OsService,
    StaffService,
    GiftCardsService,
    BookingsService,
    PartnersService,
    CamerasService,
    SuppliersService,
    PurchaseOrdersService,
    PayablesService,
    ExpensesService,
  ],
})
export class AppModule {}
