'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';
import { api } from '@/lib/api';
import { PublicLayout } from '@/components/PublicLayout';
import { ArrowLeft, Link as LinkIcon, Monitor, VideoCamera, At } from '@phosphor-icons/react';
import { AdminStatus } from '../AdminStatus';
import { InboxItem } from '../InboxItem';

interface Feedback {
  id: string;
  topic: string;
  message: string;
  contact: string | null;
  pageUrl: string | null;
  orgSlug: string | null;
  streamSlug: string | null;
  userAgent: string | null;
  status: 'new' | 'processed' | string;
  consentAt: string | null;
  consentVersion: string | null;
  createdAt: string;
}

const STATUS_LABEL: Record<string, string> = {
  new: 'Новое',
  processed: 'Разобрано',
};

type Filter = 'new' | 'all';

/** Контакт кликабелен только если это похоже на почту — телеграм даём текстом. */
function contactHref(contact: string): string | null {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact) ? `mailto:${contact}` : null;
}

export default function AdminFeedbackPage() {
  const qc = useQueryClient();
  const [filter, setFilter] = useState<Filter>('new');

  const { data: items, isPending, error, refetch } = useQuery({
    queryKey: ['admin-feedback', filter],
    queryFn: () =>
      api.get<Feedback[]>(`/v1/admin/feedback${filter === 'new' ? '?status=new' : ''}`),
  });

  function invalidate() {
    qc.invalidateQueries({ queryKey: ['admin-feedback'] });
  }

  const statusMutation = useMutation({
    mutationFn: ({ id, status }: { id: string; status: string }) =>
      api.patch(`/v1/admin/feedback/${id}`, { status }),
    onSuccess: invalidate,
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => api.delete(`/v1/admin/feedback/${id}`),
    onSuccess: invalidate,
  });

  return (
    <PublicLayout>
      <div>
        <Link prefetch={false} href="/admin" className="studio-back">
          <ArrowLeft size={17} /> К организациям
        </Link>

        <div className="studio-heading">
          <h1>Обратная связь</h1>
          <div className="studio-segment">
            {(['new', 'all'] as Filter[]).map(f => (
              <button key={f} type="button" aria-pressed={filter === f} onClick={() => setFilter(f)}>
                {f === 'new' ? 'Новые' : 'Все'}
              </button>
            ))}
          </div>
        </div>

        <AdminStatus pending={isPending} error={error} retry={refetch}>
          {items?.length === 0 && (filter === 'new' ? 'Новых обращений нет' : 'Обращений пока нет')}
        </AdminStatus>

        <div className="admin-list">
          {items?.map(f => {
            const stream = [f.orgSlug, f.streamSlug].filter(Boolean).join(' / ');
            const href = f.contact ? contactHref(f.contact) : null;

            return (
              <InboxItem key={f.id} item={f} title={f.topic} status={STATUS_LABEL[f.status] ?? f.status}
                action="Отметить разобранным" question="Удалить обращение?"
                onToggle={() => statusMutation.mutate({ id: f.id, status: f.status === 'new' ? 'processed' : 'new' })}
                onRemove={() => deleteMutation.mutate(f.id)}
                error={(statusMutation.variables?.id === f.id ? statusMutation.error : null)
                  ?? (deleteMutation.variables === f.id ? deleteMutation.error : null)}>
                <p className="admin-message">{f.message}</p>
                <div className="grid gap-2 text-sm text-studio-muted">
                  {f.contact && (
                    <div className="flex items-center gap-2 min-w-0">
                      <At size={17} className="shrink-0" />
                      {href ? <a href={href} className="admin-link">{f.contact}</a> : <span>{f.contact}</span>}
                    </div>
                  )}
                  {stream && (
                    <div className="flex items-center gap-2 min-w-0">
                      <VideoCamera size={17} className="shrink-0" />
                      <span className="font-mono">{stream}</span>
                    </div>
                  )}
                  {f.pageUrl && (
                    <div className="flex items-center gap-2 min-w-0">
                      <LinkIcon size={17} className="shrink-0" />
                      <a href={f.pageUrl} target="_blank" rel="noreferrer" className="admin-link">{f.pageUrl}</a>
                    </div>
                  )}
                  {f.userAgent && (
                    <div className="flex items-start gap-2 min-w-0">
                      <Monitor size={17} className="shrink-0" />
                      <span className="font-mono text-xs">{f.userAgent}</span>
                    </div>
                  )}
                </div>
              </InboxItem>
            );
          })}
        </div>
      </div>
    </PublicLayout>
  );
}
