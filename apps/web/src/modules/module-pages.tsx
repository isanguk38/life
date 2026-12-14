'use client';

import type { ComponentType } from 'react';
import type { ModuleKey } from '@life-os/contracts';
import { AutomationPage } from './automation/automation-page';
import { CalendarPage } from './calendar/calendar-page';
import { FinancePage } from './finance/finance-page';
import { FoodPage } from './food/food-page';
import { InventoryPage } from './inventory/inventory-page';
import { MaintenancePage } from './maintenance/maintenance-page';
import { ShoppingPage } from './shopping/shopping-page';
import { SpacePage } from './space/space-page';
import { SubscriptionPage } from './subscription/subscription-page';
import { TasksPage } from './tasks/tasks-page';
import { FamilyPage } from './family/family-page';
import { QrPage } from './qr/qr-page';
import { HealthPage } from './health/health-page';
import { VehiclePage } from './vehicle/vehicle-page';
import { DocumentsPage } from './documents/documents-page';
import { CustomPage } from './custom/custom-page';

/** 구현된(available) 모듈의 실제 화면. 새 모듈은 docs/MODULE_SYSTEM.md §5 절차에 따라 여기에 추가한다 */
export const MODULE_PAGES: Partial<Record<ModuleKey, ComponentType>> = {
  finance: FinancePage,
  space: SpacePage,
  inventory: InventoryPage,
  food: FoodPage,
  shopping: ShoppingPage,
  subscription: SubscriptionPage,
  calendar: CalendarPage,
  tasks: TasksPage,
  maintenance: MaintenancePage,
  automation: AutomationPage,
  family: FamilyPage,
  qr: QrPage,
  health: HealthPage,
  vehicle: VehiclePage,
  documents: DocumentsPage,
  custom: CustomPage,
};
