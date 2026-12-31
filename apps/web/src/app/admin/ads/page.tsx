'use client';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { api } from '@/lib/api';
import { AdminStatus } from '../AdminStatus';
import { RemoveButton } from '../RemoveButton';
import { useMe } from '@/hooks/useMe';
import { PublicLayout } from '@/components/PublicLayout';
import { StudioCrop } from '@/components/dashboard/StudioCrop';
import { readImageSize } from '@/lib/crop';
import { adGradient, adInitials } from '@/lib/ad-fallback';
import type { AdminAd, AdStats } from '@/lib/types';
import {
  ArrowLeft, Megaphone, Plus, PencilSimple, ChartBar, X, Image as ImageIcon,
  Pause, Play,
} from '@phosphor-icons/react';

const API_BASE = process.env.NEXT_PUBLIC_API_URL ?? '/api';

/**
 * Ожидаемый размер под плейсмент — стандартные IAB-форматы (рекламодатели
 * присылают готовые баннеры под них). Присланный баннер не всегда будет
 * ровно нужного соотношения, поэтому при загрузке админ сам выбирает область
 * через ImageCropModal — то же окно, что у превью организации/стрима, но со
 * своим соотношением сторон под плейсмент. После этого сервер только
 * вписывает результат без дальнейшей обрезки (fit: contain, см. AdsService),
 * а на публичных страницах баннер просто масштабируется с сохранением
 * пропорций внутри своего блока — одинаково на телефоне и на десктопе.
 * `outputWidth`/`outputHeight` должны совпадать с PLACEMENT_IMAGE_SIZE в
 * apps/api/src/ads/ads.service.ts.
 */
const AD_IMAGE_SPECS: Record<'watch' | 'catalog', {
  aspect: number; outputWidth: number; outputHeight: number; label: string; description: string;
}> = {
  watch: {
    aspect: 300 / 250,
    outputWidth: 300,
    outputHeight: 250,
    label: '300 × 250 px (Medium Rectangle)',
    description: 'Небольшой почти квадратный баннер для оверлея поверх видео — выберите область 300×250.',
  },
  catalog: {
    aspect: 728 / 90,
    outputWidth: 728,
    outputHeight: 90,
    label: '728 × 90 px (Leaderboard)',
    description: 'Широкая полоса над списком трансляций — выберите область 728×90.',
  },
};

interface AdFormValues {
  title: string;
  subtitle: string;
  targetUrl: string;
}

const EMPTY_FORM: AdFormValues = { title: '', subtitle: '', targetUrl: '' };

export default function AdminAdsPage() {
  const qc = useQueryClient();
  const [showCreate, setShowCreate] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [statsId, setStatsId] = useState<string | null>(null);

  const { data: ads, isPending, error, refetch } = useQuery({
    queryKey: ['admin-ads'],
    queryFn: () => api.get<AdminAd[]>('/v1/admin/ads'),
  });

  const me = useMe();
  const invalidate = () => qc.invalidateQueries({ queryKey: ['admin-ads'] });

  const createMutation = useMutation({
    mutationFn: (data: AdFormValues) =>
      api.post<AdminAd>('/v1/admin/ads', { ...data, subtitle: data.subtitle || undefined }),
    onSuccess: () => { setShowCreate(false); invalidate(); },
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, data }: { id: string; data: Partial<AdFormValues> & { isActive?: boolean } }) =>
      api.patch(`/v1/admin/ads/${id}`, data),
    onSuccess: invalidate,
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => api.delete(`/v1/admin/ads/${id}`),
    onSuccess: invalidate,
  });

  return (
    <PublicLayout>
      <div>
        {me?.role === 'superadmin' && (
          <Link prefetch={false} href="/admin" className="studio-back">
            <ArrowLeft size={17} /> К организациям
          </Link>
        )}

        <div className="studio-heading">
          <h1>Реклама</h1>
          <button onClick={() => setShowCreate(v => !v)} className="studio-action" aria-expanded={showCreate}>
            <Plus size={19} weight="bold" /> Новое объявление
          </button>
        </div>

        {showCreate && (
          <AdForm
            initial={EMPTY_FORM}
            pending={createMutation.isPending}
            error={createMutation.error?.message}
            onCancel={() => setShowCreate(false)}
            onSubmit={(data) => createMutation.mutate(data)}
            submitLabel="Создать"
          />
        )}

        <AdminStatus pending={isPending} error={error} retry={refetch}>
          {ads?.length === 0 && <><Megaphone size={28} />Объявлений пока нет</>}
        </AdminStatus>

        <div className="admin-list">
          {ads?.map((ad) => (
            <AdRow
              key={ad.id}
              ad={ad}
              editing={editingId === ad.id}
              statsOpen={statsId === ad.id}
              onToggleEdit={() => setEditingId(editingId === ad.id ? null : ad.id)}
              onToggleStats={() => setStatsId(statsId === ad.id ? null : ad.id)}
              onSaveEdit={data => updateMutation.mutate({ id: ad.id, data }, {
                onSuccess: () => setEditingId(current => current === ad.id ? null : current),
              })}
              pending={updateMutation.variables?.id === ad.id && updateMutation.isPending}
              error={(updateMutation.variables?.id === ad.id && updateMutation.error?.message)
                || (deleteMutation.variables === ad.id && deleteMutation.error?.message) || undefined}
              onToggleActive={() => updateMutation.mutate({ id: ad.id, data: { isActive: !ad.isActive } })}
              onDelete={() => deleteMutation.mutate(ad.id)}
              onImagesChanged={invalidate}
            />
          ))}
        </div>
      </div>
    </PublicLayout>
  );
}

// ─── Строка объявления ──────────────────────────────────────────────────────

function AdRow({
  ad,
  editing,
  statsOpen,
  pending,
  error,
  onToggleEdit,
  onToggleStats,
  onSaveEdit,
  onToggleActive,
  onDelete,
  onImagesChanged,
}: {
  ad: AdminAd;
  editing: boolean;
  statsOpen: boolean;
  pending: boolean;
  error?: string;
  onToggleEdit: () => void;
  onToggleStats: () => void;
  onSaveEdit: (data: AdFormValues) => void;
  onToggleActive: () => void;
  onDelete: () => void;
  onImagesChanged: () => void;
}) {
  return (
    <article className="studio-panel">
      <div className="admin-row mb-4">
        <div className="flex items-center gap-3 min-w-0">
          <div
            className="w-16 h-14 rounded-2xl shrink-0 flex items-center justify-center text-white font-bold overflow-hidden bg-studio-inset"
            style={ad.imagePathWatch ? undefined : { background: adGradient(ad.id) }}
          >
            {ad.imagePathWatch ? (
              <img src={`${API_BASE}/v1/public/ads/${ad.id}/image/watch`} alt="" className="w-full h-full object-contain" />
            ) : adInitials(ad.title)}
          </div>
          <div className="min-w-0">
            <h2 className="admin-name">{ad.title}</h2>
            <a href={ad.targetUrl} target="_blank" rel="noreferrer" className="admin-link text-sm">
              {ad.targetUrl}
            </a>
          </div>
        </div>
        <span className={ad.isActive ? 'admin-tag active' : 'admin-tag'}>
          {ad.isActive ? 'Показывается' : 'На паузе'}
        </span>
      </div>

      {ad.subtitle && <p className="text-sm text-studio-muted mb-4">{ad.subtitle}</p>}

      <div className="admin-creatives">
        <AdImageSlot ad={ad} placement="watch" label="Баннер для плеера" onChanged={onImagesChanged} />
        <AdImageSlot ad={ad} placement="catalog" label="Баннер для каталога" onChanged={onImagesChanged} />
      </div>

      {editing && (
        <AdForm
          initial={{ title: ad.title, subtitle: ad.subtitle ?? '', targetUrl: ad.targetUrl }}
          onCancel={onToggleEdit}
          onSubmit={onSaveEdit}
          pending={pending}
          submitLabel="Сохранить"
        />
      )}

      {statsOpen && <AdStatsPanel adId={ad.id} />}

      {error && <p role="alert" className="my-3">{error}</p>}
      <div className="admin-actions">
        <button
          onClick={onToggleActive}
          disabled={pending}
          title={ad.isActive ? 'Скрыть от зрителей, не удаляя — можно будет включить снова в любой момент' : 'Показывать зрителям снова'}
          className={ad.isActive ? 'studio-button' : 'studio-action'}
        >
          {ad.isActive ? <Pause size={17} /> : <Play size={17} />}
          {ad.isActive ? 'Приостановить' : 'Возобновить показ'}
        </button>
        <button onClick={onToggleStats} aria-expanded={statsOpen} className="studio-button">
          <ChartBar size={18} /> Статистика
        </button>
        <button onClick={onToggleEdit} aria-expanded={editing} className="studio-button">
          <PencilSimple size={18} /> {editing ? 'Отменить' : 'Изменить'}
        </button>
        <RemoveButton
          onRemove={onDelete}
          label="Удалить навсегда"
          question={`Удалить «${ad.title}» вместе с картинками безвозвратно?\n\nЕсли рекламодатель может вернуться позже — используйте «Приостановить» вместо удаления.`}
          title="Удаляет объявление и обе картинки безвозвратно — для временной остановки используйте «Приостановить»"
        />
      </div>
    </article>
  );
}

// ─── Картинка под конкретный плейсмент ──────────────────────────────────────

function AdImageSlot({
  ad,
  placement,
  label,
  onChanged,
}: {
  ad: AdminAd;
  placement: 'watch' | 'catalog';
  label: string;
  onChanged: () => void;
}) {
  const hasImage = placement === 'watch' ? !!ad.imagePathWatch : !!ad.imagePathCatalog;
  const [bump, setBump] = useState(0);
  const [cropFile, setCropFile] = useState<File | null>(null);
  const spec = AD_IMAGE_SPECS[placement];

  const uploadMutation = useMutation({
    mutationFn: async (file: File) => {
      const form = new FormData();
      form.append('file', file);
      const res = await fetch(`${API_BASE}/v1/admin/ads/${ad.id}/image/${placement}`, {
        method: 'POST',
        body: form,
        credentials: 'include',
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({ message: 'Не удалось загрузить' }));
        throw new Error(err.message ?? 'Не удалось загрузить');
      }
      return res.json();
    },
    onSuccess: () => { setBump(Date.now()); onChanged(); },
  });

  const deleteMutation = useMutation({
    mutationFn: () => api.delete(`/v1/admin/ads/${ad.id}/image/${placement}`),
    onSuccess: onChanged,
  });

  return (
    <div className="admin-creative">
      <div className="flex items-center justify-between gap-2 min-h-11">
        <div><h3 className="font-semibold text-lg">{label}</h3><span className="text-xs text-studio-muted">{spec.label}</span></div>
        {hasImage && (
          <button
            onClick={() => deleteMutation.mutate()}
            aria-label={`Удалить изображение · ${label}`}
            className="studio-copy text-studio-danger"
          >
            <X size={19} />
          </button>
        )}
      </div>

      {hasImage ? (
        <img
          src={`${API_BASE}/v1/public/ads/${ad.id}/image/${placement}?t=${bump}`}
          alt=""
          // object-contain, не cover: это готовый баннер рекламодателя, обрезать
          // его в превью нельзя — иначе админ не увидит, что реально уйдёт зрителю.
          className="admin-preview object-contain"
          style={{ aspectRatio: spec.aspect }}
        />
      ) : (
        <div
          className="admin-preview border border-dashed border-studio-control flex items-center justify-center"
          style={{ aspectRatio: spec.aspect }}
        >
          <ImageIcon size={26} className="text-studio-muted" />
        </div>
      )}

      <input
        type="file"
        aria-label={label}
        accept="image/jpeg,image/png,image/webp,image/gif"
        onChange={async (e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (!file) return;

          if (file.type === 'image/gif') {
            // GIF — сразу на сервер: canvas-кроппер умеет только один кадр,
            // а обрезать анимацию по кадрам мы не беремся (см. AdsService).
            uploadMutation.mutate(file);
            return;
          }

          try {
            const { width, height } = await readImageSize(file);
            if (width / height >= spec.aspect) {
              // Баннер уже не уже целевого соотношения — кроп не нужен,
              // сервер только слегка подожмёт высоту (fit: contain), без
              // пустых полей по бокам, как было бы с квадратным/портретным.
              uploadMutation.mutate(file);
            } else {
              setCropFile(file);
            }
          } catch {
            // Не смогли прочитать размеры (битый файл и т.п.) — пусть кроп
            // сам покажет ошибку, хуже он в этом случае не сделает.
            setCropFile(file);
          }
        }}
        className="w-full"
      />
      {uploadMutation.isPending && <p className="text-xs text-studio-muted" role="status">Загрузка...</p>}
      {uploadMutation.isError && <p className="text-xs" role="alert">{uploadMutation.error.message}</p>}
      {deleteMutation.isError && <p className="text-xs" role="alert">{deleteMutation.error.message}</p>}
      <p className="text-xs text-studio-muted">
        {hasImage ? spec.label : `Готовый баннер ${spec.label}. Без картинки — градиент с инициалами.`}
        {' '}Достаточно широкий баннер загрузится сразу, более квадратный или вертикальный — попросим выбрать область.
        GIF — всегда сразу, без кропа: подготовьте нужный размер заранее.
      </p>

      {cropFile && (
        <StudioCrop
          file={cropFile}
          title={label}
          aspect={spec.aspect}
          outputWidth={spec.outputWidth}
          outputHeight={spec.outputHeight}
          description={spec.description}
          onCancel={() => setCropFile(null)}
          onApply={(cropped) => { setCropFile(null); uploadMutation.mutate(cropped); }}
        />
      )}
    </div>
  );
}

// ─── Форма создания/редактирования ──────────────────────────────────────────

function AdForm({
  initial,
  pending,
  error,
  submitLabel,
  onCancel,
  onSubmit,
}: {
  initial: AdFormValues;
  pending?: boolean;
  error?: string;
  submitLabel: string;
  onCancel: () => void;
  onSubmit: (data: AdFormValues) => void;
}) {
  const [values, setValues] = useState(initial);

  return (
    <form
      onSubmit={(e) => { e.preventDefault(); onSubmit(values); }}
      className="studio-panel admin-form"
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <label>Заголовок
          <input value={values.title} onChange={e => setValues(v => ({ ...v, title: e.target.value }))}
            placeholder="Заголовок" required />
        </label>
        <label>Ссылка рекламодателя
          <input type="url" value={values.targetUrl} onChange={e => setValues(v => ({ ...v, targetUrl: e.target.value }))}
            placeholder="https://ссылка-рекламодателя.ru" required />
        </label>
      </div>
      <label>Заметка для себя (необязательно, зрителям не показывается — весь текст уже в баннере)
        <input value={values.subtitle} onChange={e => setValues(v => ({ ...v, subtitle: e.target.value }))} />
      </label>
      {error && <p role="alert">{error}</p>}
      <div className="admin-actions">
        <button type="button" onClick={onCancel} className="studio-button">Отмена</button>
        <button type="submit" disabled={pending} className="studio-action disabled:opacity-50">
          {submitLabel}
        </button>
      </div>
    </form>
  );
}

// ─── Статистика назойливости ────────────────────────────────────────────────

function AdStatsPanel({ adId }: { adId: string }) {
  const { data: stats, isPending, error, refetch } = useQuery({
    queryKey: ['admin-ads-stats', adId],
    queryFn: () => api.get<AdStats>(`/v1/admin/ads/${adId}/stats`),
  });

  if (!stats) return <AdminStatus pending={isPending} error={error} retry={refetch} />;

  const reasonEntries = Object.entries(stats.reasons);

  return (
    <div className="bg-studio-inset rounded-2xl p-4 mb-5 flex flex-col gap-3">
      <div className="grid sm:grid-cols-3 gap-3 text-center">
        <Stat label="Показов" value={stats.impressions} />
        <Stat label="Закрыто" value={stats.dismissed} />
        <Stat label="Навязчивость" value={`${Math.round(stats.dismissRate * 100)}%`} />
      </div>
      {(reasonEntries.length > 0 || stats.dismissTimeout > 0 || stats.dismissNoReason > 0) && (
        <div className="flex flex-wrap gap-1.5 pt-2 border-t border-studio-line">
          {reasonEntries.map(([reason, count]) => (
            <span key={reason} className="text-xs text-studio-body bg-white px-3 py-1 rounded-full">
              {reason} · {count}
            </span>
          ))}
          {stats.dismissNoReason > 0 && (
            <span className="text-xs text-studio-body bg-white px-3 py-1 rounded-full">
              Без причины · {stats.dismissNoReason}
            </span>
          )}
          {stats.dismissTimeout > 0 && (
            <span className="text-xs text-studio-body bg-white px-3 py-1 rounded-full">
              Досмотрели до конца · {stats.dismissTimeout}
            </span>
          )}
        </div>
      )}
      {stats.impressions === 0 && (
        <p className="text-xs text-studio-muted">Показов ещё не было — данные появятся после первого выхода в ротацию.</p>
      )}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string | number }) {
  return (
    <div>
      <div className="text-3xl tracking-tight font-semibold tabular-nums">{value}</div>
      <div className="text-xs text-studio-muted">{label}</div>
    </div>
  );
}
