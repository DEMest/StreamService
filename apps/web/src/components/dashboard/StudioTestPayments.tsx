'use client';

import { useEffect, useRef } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { api, sessionVersion, type ApiSchemas } from '@/lib/api';
import { statusKey } from './assistant/useStudioSessions';
import { subscriptionEnd } from './secretary/secretary';

const path = '/v1/org/test-payments';
type Product = ApiSchemas['TestProductDto']['product'];

export function StudioTestPayments({ orgId }: { orgId: string }) {
  const block = useRef<HTMLElement>(null);
  const client = useQueryClient();
  const payments = useQuery({
    queryKey: ['studio-test-payments', orgId],
    queryFn: ({ signal }) => api.post<ApiSchemas['TestPaymentsDto']>(path + '/check', undefined, { signal }),
    retry: false, gcTime: 0,
    refetchInterval: ({ state }) => state.status === 'success' && state.dataUpdateCount < 6 &&
      state.data?.products.some(p => p.status === 'pending') ? 10_000 : false,
  });
  const { data } = payments;
  const assistant = data?.products.some(p => p.product === 'assistant' && p.status === 'succeeded');
  useEffect(() => {
    if (assistant) void client.invalidateQueries({ queryKey: statusKey(orgId) });
  }, [assistant, client, orgId]);
  useEffect(() => {
    if (!payments.isPending && window.location.hash === '#test-payments') block.current?.scrollIntoView();
  }, [payments.isPending]);

  const checkout = useMutation({
    mutationFn: async (product: Product) => {
      const session = sessionVersion();
      const result = await api.post<ApiSchemas['TestCheckoutDto']>(path, { product, expectedOrgId: orgId });
      if (session !== sessionVersion() || !block.current) return;
      if (result.confirmationUrl) window.location.assign(result.confirmationUrl);
      else await payments.refetch();
    },
  });
  const pending = data?.products.some(p => p.status === 'pending');
  return <section ref={block} id="test-payments" aria-labelledby="test-payments-title"
    className="mt-8 scroll-mt-6 space-y-4 border-t border-studio-line pt-6">
    <div>
      <h3 id="test-payments-title" className="text-xl font-semibold">Тестовая оплата через ЮKassa</h3>
      <p className="mt-1 text-sm text-studio-muted">
        Деньги не спишутся. Используйте только <a className="underline" target="_blank" rel="noreferrer"
          href="https://yookassa.ru/developers/payment-acceptance/testing-and-going-live/testing">тестовую карту ЮKassa</a>.
      </p>
    </div>
    {payments.isPending && <p role="status">Проверяем подключения…</p>}
    {payments.isError && <p role="alert">Не удалось проверить оплату. Попробуйте ещё раз.</p>}
    {data && <div className="studio-org-settings" aria-live="polite">
      {data.products.map(({ product, status, validUntil }) => {
        const isChat = product === 'assistant';
        const title = isChat ? 'ИИ-помощник Студии' : 'Борцовское табло «Секретарь»';
        const label = status === 'pending' ? 'Продолжить оплату' : `Проверить за ${data.amountRub} ₽`;
        const busy = checkout.isPending && checkout.variables === product;
        return <div key={product} className="flex flex-col items-start gap-2">
          <h4 className="font-semibold">{title}</h4>
          <p className="text-sm text-studio-muted">{isChat
            ? 'Чат для подготовки турниров и поиска по Справке.'
            : `Греко-римская борьба на ${data.secretaryDays} дней без автопродления.`}</p>
          {isChat && !data.assistantConfigured && <p className="text-sm text-studio-warning">
            Модель не настроена. Чат пока недоступен.
          </p>}
          {status === 'succeeded' ? <>
            <p className="font-medium text-studio-success">
              {validUntil ? `Подключено по ${subscriptionEnd(validUntil)}` : 'Тестовый платёж прошёл'}
            </p>
            {!isChat && <p className="text-sm">В разделе <Link href="/dashboard/events" className="underline">«Турниры»</Link>
              {' '}откройте «Секретарь» и нажмите «Включить профиль».</p>}
            {isChat && data.assistantConfigured && <p className="text-sm">Откройте помощника кнопкой со звёздочкой в Студии.</p>}
          </> : <>
            {status === 'canceled' && <p className="text-sm">Платёж отменён. Можно попробовать снова.</p>}
            {status === 'pending' && <p className="text-sm">Ждём подтверждения ЮKassa.</p>}
            <button type="button" className="studio-action mt-auto disabled:opacity-50" aria-label={label + ' · ' + title}
              disabled={checkout.isPending || payments.isError} onClick={() => checkout.mutate(product)}>
              {busy ? 'Открываем ЮKassa…' : label}
            </button>
          </>}
          {checkout.isError && checkout.variables === product &&
            <p role="alert">Не удалось открыть ЮKassa. Повторите попытку.</p>}
        </div>;
      })}
    </div>}
    {(pending || payments.isError) && <button type="button" className="studio-button"
      disabled={payments.isFetching || checkout.isPending} onClick={() => void payments.refetch()}>
      {payments.isFetching ? 'Проверяем…' : 'Проверить оплату'}
    </button>}
  </section>;
}
