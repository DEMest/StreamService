'use client';

import { createContext, useContext } from 'react';
import { Sparkle } from '@phosphor-icons/react';

export type StudioShop = { orgId: string; organization?: string };
export const PluginContext = createContext<{
  shop?: StudioShop;
  open: boolean;
  show: () => void;
} | null>(null);

export function useStudioShop() {
  return useContext(PluginContext)?.shop;
}

export function StudioPluginTools() {
  const assistant = useContext(PluginContext);
  if (!assistant) return null;
  return <button type="button" className="studio-chat-toggle" aria-label="Открыть ИИ-помощника"
    aria-haspopup="dialog" aria-expanded={assistant.open} aria-controls={assistant.open ? 'studio-chat' : undefined}
    title="ИИ-помощник" onClick={assistant.show}>
    <Sparkle size={23} weight="fill" aria-hidden />
  </button>;
}
