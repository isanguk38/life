import {
  Calendar,
  Car,
  FileText,
  HeartPulse,
  House,
  LayoutDashboard,
  ListChecks,
  type LucideIcon,
  Package,
  QrCode,
  Refrigerator,
  Repeat,
  ShoppingCart,
  Square,
  Users,
  Wallet,
  Workflow,
  Wrench,
} from 'lucide-react';

/** 모듈 매니페스트의 icon 이름 → Lucide 컴포넌트. 새 모듈 아이콘은 여기에 추가한다. */
const ICONS: Record<string, LucideIcon> = {
  'layout-dashboard': LayoutDashboard,
  wallet: Wallet,
  repeat: Repeat,
  house: House,
  package: Package,
  refrigerator: Refrigerator,
  'shopping-cart': ShoppingCart,
  calendar: Calendar,
  'list-checks': ListChecks,
  wrench: Wrench,
  workflow: Workflow,
  users: Users,
  'qr-code': QrCode,
  'heart-pulse': HeartPulse,
  car: Car,
  'file-text': FileText,
};

export function ModuleIcon({ name, className }: { name: string; className?: string }) {
  const Icon = ICONS[name] ?? Square;
  return <Icon className={className} strokeWidth={1.75} aria-hidden />;
}
