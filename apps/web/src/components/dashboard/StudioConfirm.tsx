'use client';

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';

type Confirm = (message: string, action?: string, signal?: AbortSignal) => Promise<boolean>;
const Confirmation = createContext<Confirm>(async message => window.confirm(message));

export function StudioConfirmProvider({ children }: { children: ReactNode }) {
  const [question, setQuestion] = useState<{ message: string; action: string }>();
  const dialog = useRef<HTMLDialogElement>(null);
  const resolve = useRef<(accepted: boolean) => void>();

  const finish = useCallback((accepted: boolean) => {
    dialog.current?.close();
    setQuestion(undefined);
    resolve.current?.(accepted);
    resolve.current = undefined;
  }, []);

  const ask = useCallback<Confirm>((message, action = 'Подтвердить', signal) => {
    if (resolve.current || signal?.aborted) return Promise.resolve(false);
    if (typeof HTMLDialogElement === 'undefined') return Promise.resolve(window.confirm(message));
    return new Promise<boolean>(done => {
      const cancel = () => finish(false);
      signal?.addEventListener('abort', cancel, { once: true });
      resolve.current = ok => {
        signal?.removeEventListener('abort', cancel);
        done(ok);
      };
      setQuestion({ message, action });
    });
  }, [finish]);

  useEffect(() => {
    if (question) dialog.current?.showModal();
  }, [question]);

  return <Confirmation.Provider value={ask}>
    {children}
    {question && <dialog ref={dialog} className="studio-modal studio-confirm" aria-labelledby="studio-question"
      onCancel={event => { event.preventDefault(); finish(false); }}
      onClick={event => { if (event.target === event.currentTarget) finish(false); }}>
      <div>
        <p id="studio-question">{question.message}</p>
        <div>
          <button type="button" onClick={() => finish(false)}>Отмена</button>
          <button type="button" onClick={() => finish(true)}>{question.action}</button>
        </div>
      </div>
    </dialog>}
  </Confirmation.Provider>;
}

// При уходе со страницы закрываем вопрос, даже если layout Студии остался на месте.
export function useStudioConfirm(revision?: number | string) {
  const ask = useContext(Confirmation);
  const owner = useRef<AbortController>();
  useEffect(() => {
    owner.current = new AbortController();
    return () => owner.current?.abort();
  }, [revision]);
  return useCallback((message: string, action?: string) =>
    ask(message, action, owner.current?.signal), [ask]);
}
