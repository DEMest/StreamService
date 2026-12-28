import type { Metadata } from 'next';
import './studio.css';
import { DashboardLayout } from '@/components/DashboardLayout';
import './assistant.css';
import './plugins.css';
import { StudioPlugins } from '@/components/dashboard/assistant/StudioPlugins';

/**
 * Кабинет организации за авторизацией — в индексе ему делать нечего.
 * Дублирует Disallow из robots.txt: robots.txt запрещает обход, мета-тег
 * страхует случаи, когда краулер пришёл по внешней ссылке.
 */
export const metadata: Metadata = {
  title: 'Студия',
  robots: { index: false, follow: false },
};

export default function StudioLayout({ children }: { children: React.ReactNode }) {
  return <StudioPlugins><DashboardLayout>{children}</DashboardLayout></StudioPlugins>;
}
