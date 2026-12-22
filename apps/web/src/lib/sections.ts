/**
 * Кому принадлежит закрытый раздел сайта. Один список на три места, которые
 * иначе разъезжаются молча: гвард в `middleware.ts`, редирект после входа в
 * `app/login/page.tsx` и главная кнопка шапки в `components/Header.tsx`.
 *
 * Разъезд тут не падает, а тихо портит вход: если login отправит человека в
 * раздел, который middleware для его роли не признаёт, тот немедленно
 * развернёт его обратно — и получится редирект по кругу вместо кабинета.
 *
 * Дублирует `@Roles(...)` на бэкенде намеренно: гвард вернёт 403 на запросы к
 * API, но страницу это не остановит — админ организации до сих пор мог открыть
 * /admin и смотреть на пустой каркас, который сыплет 403 в консоль. Роль
 * решается здесь, до рендера.
 *
 * Порядок массива задаёт приоритет поиска префикса: `/admin/ads` обязан стоять
 * раньше `/admin`, иначе рекламный менеджер упрётся в правило раздела
 * организаций, куда ему нельзя.
 *
 * `home` помечает, чей это раздел по умолчанию. Вычислить дом из одних `roles`
 * не выйдет — у /admin/ads их две, и обе имеют на раздел полное право.
 */
export interface Section {
  path: string;
  roles: string[];
  home?: string;
  exact?: RegExp;
}

// Пульт доступен и секретарю ковра, и исполнителю турнира.
// Назначение и доступ к конкретным данным проверяет API при каждом запросе.
export const secretarySection = {
  path: '/dashboard/events/:eventId/secretary',
  roles: ['org_admin', 'account'],
  exact: /^\/dashboard\/events\/(?!new\/)[A-Za-z0-9_-]{1,128}\/secretary$/,
};

export function secretaryUrl(eventId: string): string {
  return secretarySection.path.replace(':eventId', encodeURIComponent(eventId));
}

export const SECTIONS: Section[] = [
  { path: '/admin/ads', roles: ['superadmin', 'ad_manager'], home: 'ad_manager' },
  { path: '/admin', roles: ['superadmin'], home: 'superadmin' },
  secretarySection,
  {
    path: '/dashboard/events', roles: ['org_admin', 'account'],
    exact: /^\/dashboard\/events(?:\/(?!new$)[A-Za-z0-9_-]{1,128})?$/,
  },
  { path: '/dashboard/scoreboard', roles: ['org_admin', 'account'], exact: /^\/dashboard\/scoreboard$/ },
  { path: '/dashboard/channels', roles: ['account'], exact: /^\/dashboard\/channels$/ },
  { path: '/dashboard/streams/:id', roles: ['org_admin', 'account'], exact: /^\/dashboard\/streams\/[A-Za-z0-9_-]{1,128}$/ },
  { path: '/dashboard', roles: ['org_admin'], home: 'org_admin' },
];

/**
 * Раздел, которому принадлежит путь.
 *
 * Сравнение по границе сегмента, а не голым `startsWith`: иначе будущий
 * `/admin/adsettings` попал бы под правило `/admin/ads` и открылся бы
 * рекламному менеджеру — молча, без единой ошибки. Сейчас таких маршрутов нет,
 * но цена ошибки здесь — чужой раздел у чужой роли.
 */
export function sectionFor(pathname: string): Section | null {
  return SECTIONS.find((s) => s.exact
    ? s.exact.test(pathname)
    : pathname === s.path || pathname.startsWith(`${s.path}/`)) ?? null;
}

export function isAdminPath(pathname: string): boolean {
  return pathname === '/admin' || pathname.startsWith('/admin/');
}

/**
 * Основной раздел роли внутри кабинета. С сайта в него переходят через профиль.
 * При отказе в доступе middleware отдельно проверяет, можно ли покидать
 * панель, поскольку на основном домене может быть другая сессия.
 *
 * Неизвестная роль получает «/» — публичную главную, а не чей-то кабинет.
 */
export function homeForRole(role: string): string {
  return SECTIONS.find((s) => s.home === role)?.path ?? '/';
}

// Только эти страницы можно открыть по ссылке из публичного профиля.
// Доступ к каждой из них определяет та же таблица, что и в middleware.
export const panelPages = [
  { path: '/admin', label: 'Управление организациями' },
  { path: '/admin/requests', label: 'Заявки' },
  { path: '/admin/feedback', label: 'Обратная связь' },
  { path: '/admin/capacity', label: 'Ёмкость сервера' },
  { path: '/admin/ads', label: 'Управление рекламой' },
];

export function panelHref(path: string) {
  return '/profile/panel?to=' + path;
}

export const studioEvents = { id: 'events', href: '/dashboard/events', title: 'Турниры' };
export const organizerSections = [
  { id: 'streams', href: '/dashboard', title: 'Каналы' },
  studioEvents,
  { id: 'access', href: '/dashboard/access', title: 'Доступы' },
  { id: 'help', href: '/dashboard/help', title: 'Справка' },
];
