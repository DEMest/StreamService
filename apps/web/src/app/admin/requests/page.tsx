'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { api } from '@/lib/api';
import { PublicLayout } from '@/components/PublicLayout';
import { ArrowLeft, Envelope, Phone } from '@phosphor-icons/react';
import { AdminStatus } from '../AdminStatus';
import { InboxItem } from '../InboxItem';

interface ContactRequest {
  id: string;
  org: string;
  name: string;
  email: string;
  phone: string | null;
  message: string | null;
  status: 'new' | 'processed' | string;
  consentAt: string | null;
  consentVersion: string | null;
  createdAt: string;
}

const STATUS_LABEL: Record<string, string> = {
  new: 'Новая',
  processed: 'Обработана',
};

export default function AdminRequestsPage() {
  const qc = useQueryClient();

  const { data: requests, isPending, error, refetch } = useQuery({
    queryKey: ['admin-contact-requests'],
    queryFn: () => api.get<ContactRequest[]>('/v1/admin/contact-requests'),
  });

  const statusMutation = useMutation({
    mutationFn: ({ id, status }: { id: string; status: string }) =>
      api.patch(`/v1/admin/contact-requests/${id}`, { status }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['admin-contact-requests'] }),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => api.delete(`/v1/admin/contact-requests/${id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['admin-contact-requests'] }),
  });

  return (
    <PublicLayout>
      <div>
        <Link prefetch={false} href="/admin" className="studio-back">
          <ArrowLeft size={17} /> К организациям
        </Link>

        <div className="studio-heading">
          <h1>Заявки на подключение</h1>
          <span className="studio-meta">Всего: {requests?.length ?? 0}</span>
        </div>

        <AdminStatus pending={isPending} error={error} retry={refetch}>
          {requests?.length === 0 && 'Заявок пока нет'}
        </AdminStatus>

        <div className="admin-list">
          {requests?.map(r => (
            <InboxItem key={r.id} item={r} title={r.org} status={STATUS_LABEL[r.status] ?? r.status}
              action="Отметить обработанной" question="Удалить заявку?"
              onToggle={() => statusMutation.mutate({ id: r.id, status: r.status === 'new' ? 'processed' : 'new' })}
              onRemove={() => deleteMutation.mutate(r.id)}
              error={(statusMutation.variables?.id === r.id ? statusMutation.error : null)
                ?? (deleteMutation.variables === r.id ? deleteMutation.error : null)}>
              <div className="flex flex-wrap items-center gap-x-6 gap-y-1">
                <span>{r.name}</span>
                <a href={`mailto:${r.email}`} className="admin-link flex items-center gap-2">
                  <Envelope size={17} /> {r.email}
                </a>
                {r.phone && (
                  <a href={`tel:${r.phone}`} className="admin-link flex items-center gap-2">
                    <Phone size={17} /> {r.phone}
                  </a>
                )}
              </div>
              {r.message && <p className="admin-message">{r.message}</p>}
            </InboxItem>
          ))}
        </div>
      </div>
    </PublicLayout>
  );
}
