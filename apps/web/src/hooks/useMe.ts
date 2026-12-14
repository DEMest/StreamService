import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';

interface Me { sub: string; role: string; orgSlug?: string }

export function useMe() {
  const { data, isError } = useQuery({
    queryKey: ['me'],
    queryFn: () => api.get<Me>('/v1/auth/me'),
    retry: false,
  });
  return isError ? undefined : data;
}
