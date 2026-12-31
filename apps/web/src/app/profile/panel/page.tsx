import { redirect } from 'next/navigation';
import { panelPages } from '@/lib/sections';
import { OpenPanel } from './OpenPanel';

export const metadata = { title: 'Кабинет', robots: { index: false, follow: false } };

export default function PanelPage({ searchParams }: { searchParams: { to?: string } }) {
  const page = panelPages.find(({ path }) => path === searchParams.to);
  if (!page) redirect('/profile');
  // На локальном стенде сайт и кабинеты доступны на одном имени.
  if (!process.env.SITE_URL?.startsWith('https://')) redirect(page.path);
  return <OpenPanel path={page.path} />;
}
