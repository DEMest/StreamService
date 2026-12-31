import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api, sessionVersion } from '@/lib/api';

export function useEngagementMutation<T>(
  url: string, remove: boolean, keys: string[][], update: (result: T) => void | Promise<void>,
) {
  const client = useQueryClient();
  const mutation = useMutation({
    mutationFn: async (version: number) => {
      // Отложенное в офлайне действие и ответ старого аккаунта не принадлежат новой сессии.
      if (version !== sessionVersion()) return;
      const result = remove ? await api.delete<T>(url) : await api.put<T>(url);
      if (version !== sessionVersion()) return;

      // Опрос ковров и fetchNextPage могут вернуть снимок до сохранения отметки.
      await Promise.all(keys.map(queryKey => client.cancelQueries({ queryKey })));
      if (version !== sessionVersion()) return;
      for (const queryKey of keys) {
        // Если за время записи открыли другой экран, возобновляем его первую загрузку.
        void client.refetchQueries({ queryKey, type: 'active', predicate: query => query.state.data === undefined });
      }
      await update(result);
    },
  });

  const current = mutation.variables === sessionVersion();
  return {
    submit: () => mutation.mutate(sessionVersion()),
    isPending: current && mutation.isPending,
    error: current ? mutation.error : null,
    reset: mutation.reset,
  };
}
