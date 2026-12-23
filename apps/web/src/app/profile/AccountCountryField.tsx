import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api, type ApiSchemas } from '@/lib/api';

function useCountries() {
  return useQuery({
    queryKey: ['account-id-countries'],
    queryFn: ({ signal }) => api.get<ApiSchemas['AccountIdOptionsDto']>('/v1/auth/id-countries', { signal }),
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: false,
  });
}

function CountrySource({ data }: { data?: ApiSchemas['AccountIdOptionsDto'] }) {
  if (!data?.suggestedCountry || data.countrySource !== 'db-ip') return null;
  return <> Данные о стране — <a href="https://db-ip.com/" rel="noreferrer" className="underline">DB-IP</a>.</>;
}

export function RegistrationCountryHint() {
  const { data } = useCountries();
  const suggested = data?.countries.find(item => item.code === data.suggestedCountry);
  return <p className="text-sm">
    {suggested && `По вашему подключению определили страну — ${suggested.name}. `}
    При подтверждении почты можно выбрать страну для номера профиля или не указывать её.
    <CountrySource data={data} />
  </p>;
}

export function AccountCountryField({ transfer = false }: { transfer?: boolean }) {
  const { data, isError, isPending, refetch } = useCountries();
  const [selected, setSelected] = useState<string>();
  const deadline = transfer && data?.deadline ? new Date(data.deadline) : undefined;
  const expired = deadline && deadline.getTime() <= Date.now();
  return <div className="space-y-2 text-sm">
    {deadline && <p>{expired ? 'Срок выбора страны истёк. Номер будет начинаться с 000.' :
      `Выберите страну до ${deadline.toLocaleString('ru-RU', { dateStyle: 'long', timeStyle: 'short' })}. После этого номер выдадим с кодом 000.`}</p>}
    <label className="block space-y-1.5">
      <span className="font-medium">Страна для номера профиля</span>
      <select className="w-full min-h-11 px-3" name="countryCode" required
        value={expired ? '000' : selected ?? data?.suggestedCountry ?? ''}
        onChange={event => setSelected(event.target.value)}>
        {!expired && <option value="" disabled>{isPending ? 'Загружаем страны…' : 'Выберите страну'}</option>}
        <option value="000">Не указывать · 000</option>
        {!expired && data?.countries.map(({ code, name }) => <option key={code} value={code}>{name} · {code}</option>)}
      </select>
    </label>
    {isError && <p role="alert">Не удалось загрузить страны.{' '}
      <button type="button" className="min-h-11 underline" onClick={() => void refetch()}>Повторить</button>
    </p>}
    {!expired && data?.suggestedCountry && selected === undefined &&
      <p>Проверьте подсказку по IP. В поездке или с VPN страна может отличаться.<CountrySource data={data} /></p>}
    <p>Код страны и год регистрации будут видны в ссылке на профиль. После выдачи изменить номер нельзя.</p>
  </div>;
}
