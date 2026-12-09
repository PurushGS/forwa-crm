import {
  BadgeIndianRupee,
  Box,
  Briefcase,
  Building2,
  CalendarDays,
  CreditCard,
  GraduationCap,
  Handshake,
  Megaphone,
  Phone,
  ShoppingBag,
  Target,
  Ticket,
  UserRound,
  Users,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";

const ICONS: Record<string, LucideIcon> = {
  user: UserRound,
  users: Users,
  lead: UserRound,
  target: Target,
  handshake: Handshake,
  opportunity: Target,
  briefcase: Briefcase,
  building: Building2,
  company: Building2,
  "credit-card": CreditCard,
  payment: CreditCard,
  money: BadgeIndianRupee,
  cohort: GraduationCap,
  graduation: GraduationCap,
  calendar: CalendarDays,
  phone: Phone,
  megaphone: Megaphone,
  ticket: Ticket,
  bag: ShoppingBag,
  box: Box,
};

export const OBJECT_ICON_NAMES = Object.keys(ICONS);

const TONE: Record<string, string> = {
  slate: "text-stone-500",
  teal: "text-teal-600 dark:text-teal-400",
  blue: "text-sky-600 dark:text-sky-400",
  indigo: "text-indigo-600 dark:text-indigo-400",
  violet: "text-violet-600 dark:text-violet-400",
  pink: "text-pink-600 dark:text-pink-400",
  red: "text-red-600 dark:text-red-400",
  orange: "text-orange-600 dark:text-orange-400",
  amber: "text-amber-600 dark:text-amber-400",
  green: "text-emerald-600 dark:text-emerald-400",
  purple: "text-violet-600 dark:text-violet-400",
  yellow: "text-amber-600 dark:text-amber-400",
};

export function ObjectIcon({ icon, color, className }: { icon?: string; color?: string; className?: string }) {
  const Icon = ICONS[icon ?? ""] ?? Box;
  return <Icon className={cn("size-4 shrink-0", TONE[color ?? ""] ?? TONE.slate, className)} />;
}
