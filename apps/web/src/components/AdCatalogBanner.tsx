'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { AdFrame } from './AdFrame';
import { API_BASE, type PublicAd } from '@/lib/types';
import { adGradient, adInitials } from '@/lib/ad-fallback';
import { sendAdEvent } from '@/lib/ad-events';
import { useAdsGate } from '@/hooks/useAdsGate';

/** Leaderboard — стандартный формат полосы над списком. */
const AD_ASPECT = '728 / 90';

/**
 * Полоса над сеткой карточек в каталоге (/streams, /organizations, /archive).
 * В отличие от watch-баннера — без конвейера: одно объявление на загрузку
 * страницы (выбирается случайно, чтобы разные рекламодатели получали показы
 * на разных заходах). Организациям (org_admin/суперадмин) не показывается
 * никогда.
 *
 * Баннер — готовый креатив рекламодателя (Leaderboard 728×90), показывается
 * как есть, без своего текста поверх: метка «Реклама» и крестик — отдельной
 * полосой сверху.
 */
export function AdCatalogBanner() {
  const { isOrgOrSuperadmin, ads } = useAdsGate();
  // Показываем только объявления с картинкой под этот плейсмент — без неё
  // показывать нечего (текст поверх больше не рисуем).
  const catalogAds = useMemo(() => (ads ?? []).filter((a) => a.catalogImageUrl), [ads]);

  const [ad, setAd] = useState<PublicAd | null>(null);
  const [closed, setClosed] = useState(false);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const pickedRef = useRef(false);

  useEffect(() => {
    // Один показ на маунт страницы: фон-рефетч того же списка (staleTime
    // истёк) не должен переигрывать выбор и слать новый impression на уже
    // показанный баннер.
    if (catalogAds.length === 0 || pickedRef.current) return;
    pickedRef.current = true;
    const picked = catalogAds[Math.floor(Math.random() * catalogAds.length)];
    setAd(picked);
    sendAdEvent(picked.id, 'catalog', 'impression', null);
  }, [catalogAds]);

  if (isOrgOrSuperadmin || closed || !ad) return null;

  function handleCloseClick(e: React.MouseEvent) {
    e.stopPropagation();
    if (feedbackOpen) {
      setClosed(true);
      sendAdEvent(ad!.id, 'catalog', 'dismiss_no_reason', null);
    } else {
      setFeedbackOpen(true);
    }
  }

  function pickReason(reason: string, e: React.MouseEvent) {
    e.stopPropagation();
    setClosed(true);
    sendAdEvent(ad!.id, 'catalog', 'dismiss_reason', reason);
  }

  return (
    <AdFrame feedbackOpen={feedbackOpen} onClose={handleCloseClick} onReason={pickReason}>
      <a
        className="w-full cursor-pointer flex items-center justify-center px-4 pb-4"
        href={ad.targetUrl} target="_blank" rel="noopener noreferrer" aria-label={ad.title}
      >
        {ad.catalogImageUrl ? (
          // Натуральный размер картинки — только сжимается на узких экранах
          // (max-w-full), никогда не растягивается: апскейл готового баннера
          // портит резкость сильнее, чем поля по бокам на широком десктопе.
          <img src={`${API_BASE}${ad.catalogImageUrl}`} alt={ad.title} className="max-w-full h-auto block" />
        ) : (
          <div
            className="w-full flex items-center justify-center text-white font-bold text-lg"
            style={{ background: adGradient(ad.id), aspectRatio: AD_ASPECT }}
          >
            {adInitials(ad.title)}
          </div>
        )}
      </a>
    </AdFrame>
  );
}
