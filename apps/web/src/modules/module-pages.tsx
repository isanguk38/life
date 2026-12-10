'use client';

import type { ComponentType } from 'react';
import type { ModuleKey } from '@life-os/contracts';
import { FinancePage } from './finance/finance-page';
import { FoodPage } from './food/food-page';
import { InventoryPage } from './inventory/inventory-page';
import { ShoppingPage } from './shopping/shopping-page';
import { SpacePage } from './space/space-page';

/** 구현된(available) 모듈의 실제 화면. 새 모듈은 docs/MODULE_SYSTEM.md §5 절차에 따라 여기에 추가한다 */
export const MODULE_PAGES: Partial<Record<ModuleKey, ComponentType>> = {
  finance: FinancePage,
  space: SpacePage,
  inventory: InventoryPage,
  food: FoodPage,
  shopping: ShoppingPage,
};
