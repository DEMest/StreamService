'use client';

import type { ReactNode } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { VideoCamera, Gauge, Archive, ArrowRight } from '@phosphor-icons/react';
import { Header } from '@/components/Header';
import { Footer } from '@/components/Footer';
import { ContactForm } from '@/components/ContactForm';

const InteractiveDemo = dynamic(() => import('@/components/InteractiveDemo').then((m) => m.InteractiveDemo));

const FEATURES = [
  {
    icon: VideoCamera,
    title: 'До четырёх камер',
    desc: 'Зрители выбирают ракурс прямо в плеере. При переключении эфир продолжается без перезагрузки.',
  },
  {
    icon: Gauge,
    title: 'Адаптивное качество',
    desc: 'Плеер может менять качество трансляции в зависимости от скорости соединения.',
  },
  {
    icon: Archive,
    title: 'Архив трансляций',
    desc: 'Включите запись, чтобы после обработки зрители могли пересмотреть эфир и отдельные схватки.',
  },
];

const STEPS = [
  {
    title: 'Создайте трансляцию',
    desc: 'В Студии задайте название, выберите режим камер и настройте доступ для зрителей.',
  },
  {
    title: 'Подключите камеры',
    desc: 'Соберите кадр в OBS или vMix и отправьте один SRT-поток на платформу.',
  },
  {
    title: 'Пригласите зрителей',
    desc: 'Поделитесь ссылкой на эфир. Трансляция откроется в браузере телефона или компьютера.',
  },
];

export default function Landing({ children }: { children: ReactNode }) {
  return (
    <div className="viewer-page min-h-[100dvh] flex flex-col">
      <Header />
      <main>
        {children}
        <section className="home-section home-demo">
          <div>
            <div className="home-intro">
              <h2>Для организаторов</h2>
              <p>
                Создавайте турниры, подключайте камеры и ведите счёт в Студии.
                Зрители смогут выбрать ковёр и посмотреть запись схватки.
              </p>
              <div>
                <a href="#contact" className="viewer-primary inline-flex items-center px-6 py-3">
                  Подключить организацию
                </a>
                <Link prefetch={false} href="/profile">
                  Личный кабинет <ArrowRight size={18} aria-hidden />
                </Link>
              </div>
            </div>
            <InteractiveDemo />
          </div>
        </section>

        <section className="home-section">
          <div>
            <h2>Как это работает</h2>
            <ol className="home-steps">
              {STEPS.map((step, index) => (
                <li key={step.title}>
                  <span aria-hidden>0{index + 1}</span>
                  <h3>{step.title}</h3>
                  <p>{step.desc}</p>
                </li>
              ))}
            </ol>
            <h2 className="sr-only">Возможности платформы</h2>
            <ul className="home-features">
              {FEATURES.map(({ icon: Icon, title, desc }) => (
                <li key={title}>
                  <Icon size={34} aria-hidden />
                  <h3>{title}</h3>
                  <p>{desc}</p>
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section id="contact" className="home-section">
          <div className="home-contact">
            <div>
              <h2>Подключите вашу организацию</h2>
              <p>Оставьте заявку, и мы свяжемся с вами, чтобы обсудить подключение.</p>
            </div>
            <div className="viewer-form">
              <ContactForm />
            </div>
          </div>
        </section>
      </main>
      <Footer />
    </div>
  );
}
