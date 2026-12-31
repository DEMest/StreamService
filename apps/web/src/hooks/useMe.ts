import { useQuery } from '@tanstack/react-query';
import { api, retryRateLimitedRead, type ApiSchemas } from '@/lib/api';

export function useMeQuery(enabled = true, refetchInterval: number | false = false) {
  return useQuery({
    queryKey: ['me'],
    enabled,
    refetchInterval,
    queryFn: ({ signal }) => api.get<ApiSchemas['CurrentUserDto']>('/v1/auth/me', { signal }),
    retry: retryRateLimitedRead,
  });
}

export function useMe(enabled = true) {
  const { data, isError } = useMeQuery(enabled);
  return isError ? undefined : data;
}
