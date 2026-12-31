'use client';

import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, CheckCircle, LockSimple } from '@phosphor-icons/react';
import { api, ApiRequestError, sessionVersion, type ApiSchemas } from '@/lib/api';
import type { StudioShop } from './assistant/StudioPluginTools';
import { statusKey } from './assistant/useStudioSessions';
import { subscriptionEnd } from './secretary/secretary';
import { useStudioConfirm } from './StudioConfirm';

const path = '/v1/org/test-payments';
type Plan = ApiSchemas['TestPlanDto'];
type Order = ApiSchemas['TestProductDto'];
type Props = StudioShop & {
  open: boolean; busy?: boolean; dirty?: boolean; onBack?: () => void; subscribed?: boolean;
  returning?: boolean;
} & (
  | { product: 'assistant'; eventId?: never; entry?: never; currentUntil?: string }
  | { product: 'secretary'; eventId: string; entry: 'integration' | 'secretary'; currentUntil?: never }
);

function TestNote() {
  return <p className="studio-pay-note">Тестовая оплата через ЮKassa · Без автопродления<br />
    Деньги не спишутся. Используйте <a target="_blank" rel="noreferrer"
      href="https://yookassa.ru/developers/payment-acceptance/testing-and-going-live/testing#test-bank-card">тестовую карту</a>.
  </p>;
}

function answers(value: number) {
  const form = new Intl.PluralRules('ru').select(value);
  return value + (form === 'one' ? ' ответ' : form === 'few' ? ' ответа' : ' ответов');
}

function renewal(order: Order | undefined, plan: Plan) {
  if (!order?.validUntil) return;
  const until = new Date(order.validUntil);
  const next = new Date(until);
  next.setUTCDate(next.getUTCDate() + plan.days);
  const date = (d: Date) => plan.product === 'secretary' ? subscriptionEnd(d.toISOString()) :
    d.toLocaleString('ru-RU', { dateStyle: 'short', timeStyle: 'short' });
  const remaining = order.answersRemaining;
  return {
    current: date(until), next: date(next),
    ...(remaining !== undefined && plan.answers && {
      balance: answers(remaining), total: answers(remaining + plan.answers),
    }),
  };
}

function Receipt({ organization, plan, estimate }: {
  organization?: string; plan: Plan; estimate: ReturnType<typeof renewal>;
}) {
  return <div className="studio-receipt">
    <p><LockSimple size={16} aria-hidden />Тестовая оплата · ЮKassa</p>
    <h3>{plan.product === 'assistant' ? 'ИИ-помощник' : 'Борцовское табло'}</h3>
    <dl>
      {organization && <div><dt>Организация</dt><dd>{organization}</dd></div>}
      <div><dt>{estimate ? 'Продление' : 'Доступ'}</dt><dd>{plan.days + ' дней'}</dd></div>
      <div><dt>В пакете</dt><dd>{plan.answers ? plan.answers + ' ответов' : 'Все турниры'}</dd></div>
      {estimate?.total && <div><dt>С учётом остатка</dt><dd>{estimate.total}</dd></div>}
      {estimate && <div><dt>{plan.answers ? 'Доступ до' : 'Доступ по'}</dt><dd>{estimate.next}</dd></div>}
      <div><dt>К оплате</dt><dd>{plan.amountRub + ' ₽'}</dd></div>
    </dl>
    <TestNote />
  </div>;
}

function ChoosePlan({ plans, chosen, onSelect }: {
  plans: Plan[]; chosen: Plan; onSelect: (id: Plan['id']) => void;
}) {
  if (chosen.product === 'secretary') return <div className="studio-board-price">
    <span>{chosen.days + ' дней'}</span><b>{chosen.amountRub + ' ₽'}</b>
  </div>;
  return <div role="group" aria-label="Срок доступа к ИИ-помощнику" className="studio-plans">
    {plans.map(plan => <button type="button" key={plan.id} aria-pressed={chosen.id === plan.id}
      aria-label={plan.days + ' дней · ' + plan.amountRub + ' ₽ · ' + plan.answers + ' ответов'}
      onClick={() => onSelect(plan.id)}>
      <CheckCircle size={20} weight="fill" aria-hidden />
      <strong>{plan.days + ' дней'}</strong>
      <b>{plan.amountRub + ' ₽'}</b>
      <span>{plan.answers + ' ответов'}</span>
    </button>)}
  </div>;
}

function useCheckout({ orgId, product, open, dirty, eventId, entry, subscribed, returning, currentUntil }: Props) {
  const confirm = useStudioConfirm();
  const client = useQueryClient();
  const active = useRef(false);
  useEffect(() => {
    active.current = open;
    return () => { active.current = false; };
  }, [open]);
  const payments = useQuery({
    queryKey: ['studio-test-payments', orgId],
    queryFn: ({ signal }) => api.post<ApiSchemas['TestPaymentsDto']>(path + '/check', undefined, { signal }),
    enabled: open, retry: false, gcTime: 0,
    refetchInterval: ({ state }) => state.status === 'success' && state.dataUpdateCount < 6 &&
      state.data?.products.some(p => p.status === 'pending') ? 10_000 : false,
  });
  const order = payments.data?.products.find(item => item.product === product);
  const [waiting, setWaiting] = useState(false);
  useEffect(() => { if (order?.status === 'pending') setWaiting(true); }, [order?.status]);
  // При продлении последний успешный платёж — исходный пакет, пока не изменилась дата.
  const paid = order?.status === 'succeeded' && (!subscribed || returning || waiting ||
    (!!currentUntil && order.validUntil !== currentUntil));
  useEffect(() => {
    if (!paid) return;
    void client.invalidateQueries({ queryKey: statusKey(orgId) });
    if (product === 'secretary') {
      for (const key of ['secretary-access', 'secretary-board', 'studio-scoreboard', 'studio-event', 'studio-bridge']) {
        void client.invalidateQueries({ queryKey: [key, eventId] });
      }
    }
  }, [client, orgId, paid, product, eventId]);

  const checkout = useMutation({
    retry: false,
    mutationFn: async ({ planId, renewFrom }: { planId: Plan['id']; renewFrom?: string }) => {
      const session = sessionVersion();
      if (dirty && !await confirm('Перед оплатой вы покинете Студию. Несохранённые правки будут потеряны.', 'Продолжить')) return;
      if (!active.current || session !== sessionVersion()) return;
      const body: ApiSchemas['TestPaymentInputDto'] = {
        product, planId, expectedOrgId: orgId, ...(eventId && { eventId, entry }),
        ...(renewFrom && { renewFrom }),
      };
      const result = await api.post<ApiSchemas['TestCheckoutDto']>(path, body);
      if (!active.current || session !== sessionVersion()) return;
      if (result.confirmationUrl) window.location.assign(result.confirmationUrl);
      else {
        setWaiting(true);
        await payments.refetch();
      }
    },
    onError: error => {
      if (error instanceof ApiRequestError && error.status === 409) void payments.refetch();
    },
  });
  return { payments, order, paid, checkout };
}

export function StudioTestPayments(props: Props) {
  const { product, organization, busy, onBack, subscribed } = props;
  const [picked, pick] = useState<Plan['id']>('assistant-month');
  const [review, setReview] = useState<{ renewFrom?: string }>();
  const { payments, order, paid, checkout } = useCheckout(props);
  const plans = payments.data?.plans?.filter(plan => plan.product === product) ?? [];
  const pending = order?.status === 'pending';
  const selected = pending ? plans.find(plan => plan.id === order.planId)
    : plans.find(plan => plan.id === picked) ?? plans[0];
  const checking = payments.isFetching || checkout.isPending;
  const history = onBack && <button className="studio-pay-back" type="button" onClick={onBack}>
    {order?.answersRemaining ? 'Вернуться в чат' : 'Вернуться к истории'}
  </button>;
  const recheck = <button type="button" className="studio-pay-back" disabled={checking} onClick={() => void payments.refetch()}>
    {payments.isFetching ? 'Проверяем…' : 'Проверить оплату'}
  </button>;

  if (payments.isPending) return <><p role="status">{payments.isPaused ? 'Ждём подключения к сети…' : 'Проверяем подключение…'}</p>{history}</>;
  if (payments.isError) return <div className="studio-pay-actions">
    <p role="alert">Не удалось проверить оплату. Попробуйте ещё раз.</p>{recheck}{history}
  </div>;
  if (paid) return <p role="status" className="studio-connected">
    <CheckCircle size={21} weight="fill" aria-hidden />
    {product === 'secretary' ? 'Оплата подтверждена. «Секретарь» и UWW доступны' +
      (order?.validUntil ? ' по ' + subscriptionEnd(order.validUntil) : '') + '.'
      : payments.data.assistantConfigured ? 'Оплата подтверждена. Открываем чат…'
        : 'Оплата подтверждена. Модель пока не настроена.'}
  </p>;
  if (!selected) return <><p role="alert">Тарифы временно недоступны. Обновите страницу.</p>{history}</>;

  const estimate = renewal(order, selected);
  const changed = review && review.renewFrom !== order?.validUntil && !pending;
  return <div className="studio-pay-actions">
    {changed && <p role="status">Срок доступа изменился. Проверьте обновлённые условия.</p>}
    {subscribed && !estimate && <p className="studio-existing">Доступ уже есть. Тестовая оплата не сократит его срок.</p>}
    {order?.status === 'canceled' && <p role="status">Платёж отменён. Можно попробовать снова.</p>}
    {product === 'assistant' && !payments.data.assistantConfigured &&
      <p className="studio-existing">Модель не настроена. Пока можно проверить только оплату.</p>}
    {(review && !changed) || pending ? <>
      <Receipt plan={selected} organization={organization} estimate={estimate} />
      {pending && <p role="status">Ждём подтверждения ЮKassa.</p>}
      {checkout.isError && <p role="alert">Не удалось открыть ЮKassa. Повторите попытку.</p>}
      <button type="button" className="studio-buy" disabled={checking || busy}
        onClick={() => checkout.mutate({ planId: selected.id, renewFrom: order?.validUntil })}>
        {checkout.isPending ? 'Открываем ЮKassa…' : pending ? 'Продолжить оплату' : 'Перейти в ЮKassa'}
        <ArrowRight size={19} aria-hidden />
      </button>
      {pending ? recheck : <button type="button" className="studio-pay-back" disabled={checking}
        onClick={() => { checkout.reset(); setReview(undefined); }}>Вернуться без оплаты</button>}
    </> : <>
      {product === 'assistant' && <h3 className="studio-plan-title"><LockSimple size={18} weight="bold" aria-hidden />
        {estimate ? 'Продлить ИИ-помощника' : onBack ? 'Новый пакет ответов' : 'Доступ для всей организации'}
      </h3>}
      <ChoosePlan plans={plans} chosen={selected} onSelect={pick} />
      {estimate && <div className="studio-renewal" aria-live="polite">
        <div><span>Сейчас</span>{estimate.balance && <strong>{estimate.balance}</strong>}
          <span>{estimate.current}</span></div>
        <ArrowRight size={18} weight="bold" aria-hidden />
        <div><span>После оплаты</span>{estimate.total && <strong>{estimate.total}</strong>}
          <span>{estimate.next}</span></div>
        {estimate.total && <p>Ответы прибавятся сразу, а дни — к текущему сроку.</p>}
      </div>}
      <button type="button" className="studio-buy" onClick={() => { checkout.reset(); setReview({ renewFrom: order?.validUntil }); }}>
        {(estimate ? 'Продлить за ' : 'Купить за ') + selected.amountRub + ' ₽'}<ArrowRight size={19} weight="bold" aria-hidden />
      </button>
      <TestNote />
    </>}
    {(!review || changed || pending) && history}
  </div>;
}
