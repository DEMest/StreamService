import { useQuery } from '@tanstack/react-query';
import { api, type ApiSchemas } from '@/lib/api';

export function useMeQuery(enabled = true) {
  return useQuery({
    queryKey: ['me'],
    enabled,
    queryFn: ({ signal }) => api.get<ApiSchemas['CurrentUserDto']>('/v1/auth/me', { signal }),
    retry: false,
  });
}

export function useMe(enabled = true) {
  const { data, isError } = useMeQuery(enabled);
  return isError ? undefined : data;
}
