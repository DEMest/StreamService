'use client';

import { useEffect, useState } from 'react';

// Связь может пропасть между опросами. До нового снимка нельзя принимать
// команды на старый эфир или счёт, даже если браузер уже вернулся в сеть.
export function useStudioOffline(refetch: () => Promise<unknown>) {
  const [offline, setOffline] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    let version = 0;
    function lost() {
      version++;
      setOffline(true);
    }
    function reconnect() {
      const current = ++version;
      void refetch().then(() => {
        if (version === current) setOffline(false);
      });
    }
    if (globalThis.navigator?.onLine === false) lost();
    window.addEventListener('offline', lost);
    window.addEventListener('online', reconnect);
    return () => {
      version++;
      window.removeEventListener('offline', lost);
      window.removeEventListener('online', reconnect);
    };
  }, [refetch]);

  return offline;
}
