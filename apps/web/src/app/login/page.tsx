import { headers } from 'next/headers';
import { LoginView } from './LoginView';

export default function LoginPage() {
  // На служебных доменах доступен только вход сотрудников. Права проверяют middleware и API.
  const host = headers().get('host')?.toLowerCase();
  const panel = host?.startsWith('admin.') ? 'admin' : host?.startsWith('ads.') ? 'ads' : null;
  return <LoginView panel={panel} />;
}
