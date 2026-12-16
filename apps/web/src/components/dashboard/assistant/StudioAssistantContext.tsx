'use client';

import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';

interface Draft {
  id: string;
  title: string;
  editable: boolean;
  dirty: boolean;
  busy: boolean;
}

interface AssistantState {
  draft?: Draft;
  register: (draft?: Draft) => void;
  busy: boolean;
  setBusy: (busy: boolean) => void;
  revisions: Map<string, number>;
  saved: (id: string) => void;
}

const Context = createContext<AssistantState | null>(null);

export function StudioAssistantProvider({ children }: { children: ReactNode }) {
  const [draft, register] = useState<Draft>();
  const [busy, setBusy] = useState(false);
  const [revisions, setRevisions] = useState(new Map<string, number>());
  function saved(id: string) {
    setRevisions(last => new Map(last).set(id, (last.get(id) ?? 0) + 1));
  }
  return <Context.Provider value={{ draft, register, busy, setBusy, revisions, saved }}>
    {children}
  </Context.Provider>;
}

export function useStudioAssistant() {
  const value = useContext(Context);
  if (!value) throw new Error('Панель должна находиться внутри Студии');
  return value;
}

// Страница сообщает панели о доступности редактора и несохранённых правках.
// После перехода панель остаётся в layout, а старая форма больше не участвует в диалоге.
export function useStudioDraft({ id, title, editable, dirty, busy }: Draft): boolean {
  const assistant = useContext(Context);
  const register = assistant?.register;
  useEffect(() => {
    register?.({ id, title, editable, dirty, busy });
    return () => register?.(undefined);
  }, [register, id, title, editable, dirty, busy]);
  return !!assistant?.busy;
}

export function useAssistantBusy() {
  return !!useContext(Context)?.busy;
}

export function useAssistantRevision(eventId: string) {
  return useContext(Context)?.revisions.get(eventId) ?? 0;
}
