import { PageStatus } from '@/components/PageStatus';

export default function NotFound() {
  return (
    <PageStatus>
      <span className="mono">Ошибка 404</span>
      <h1>Страница не найдена</h1>
      <p className="ash">Проверьте адрес или найдите турнир в афише.</p>
      <a className="pill" href="/events">К афише</a>
    </PageStatus>
  );
}
