'use client';

import type { ReactNode } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { motion } from 'framer-motion';
import { Header } from '@/components/Header';
import { Footer } from '@/components/Footer';
import { ContactForm } from '@/components/ContactForm';
import { fadeUp, staggerContainer, cardFadeUp } from '@/lib/motion';
import {
  VideoCamera, Gauge, Archive, ArrowRight,
} from '@phosphor-icons/react';

const InteractiveDemo = dynamic(() => import('@/components/InteractiveDemo').then((m) => m.InteractiveDemo));

const FEATURES = [
  {
    icon: VideoCamera,
    title: 'Мультикамерный стриминг',
    desc: 'До 4 камер в одном потоке. Зрители переключают ракурсы прямо в браузере \u2014 без задержки и перезагрузки плеера.',
    large: true,
  },
  {
    icon: Gauge,
    title: 'Адаптивное качество',
    desc: 'Плеер может менять качество трансляции в зависимости от скорости соединения.',
  },
  {
    icon: Archive,
    title: 'Архив трансляций',
    desc: 'Когда запись включена, после обработки зрители могут пересмотреть эфир и отдельные схватки.',
  },
];

const STEPS = [
  {
    num: '01',
    title: 'Подключите видеомикшер',
    desc: 'Настройте vMix или OBS с 4 камерами и отправьте один SRT-поток на платформу.',
  },
  {
    num: '02',
    title: 'Создайте трансляцию',
    desc: 'В Студии настройте доступ к трансляции и поделитесь ссылкой со зрителями.',
  },
  {
    num: '03',
    title: 'Зрители управляют',
    desc: 'Зрители открывают страницу в браузере и переключают камеры самостоятельно.',
  },
];

export default function Landing({ children }: { children: ReactNode }) {
  return (
    <div className="viewer-page min-h-[100dvh] flex flex-col bg-surface-primary text-zinc-200">
      <Header phone={false} />

      <main>
        {children}
        <section className="home-section home-demo border-t border-white/10 bg-surface-elevated">
          <div className="mx-auto grid max-w-[1400px] items-center gap-8 px-6 py-12 lg:grid-cols-[2fr_3fr] lg:gap-14">
            <div className="home-intro">
              <h2 className="text-3xl font-bold tracking-tight text-white sm:text-4xl">Для организаторов</h2>
              <p className="mt-4 max-w-md text-base leading-relaxed text-zinc-300">
                Создавайте турниры, подключайте камеры и ведите счёт в Студии.
                Зрители смогут выбрать ковёр и посмотреть запись схватки.
              </p>
              <div className="mt-6 flex flex-wrap items-center gap-4 text-sm font-semibold">
                <a href="#contact" className="viewer-primary rounded-xl bg-brand-hover px-5 py-3.5 text-white hover:bg-red-700">
                  Подключить организацию
                </a>
                <Link prefetch={false} href="/profile" className="flex items-center gap-2 py-3 hover:text-white">
                  Личный кабинет <ArrowRight size={16} aria-hidden />
                </Link>
              </div>
            </div>
            <InteractiveDemo />
          </div>
        </section>

        {/* ── How It Works ───────────────────────────────────── */}
        <motion.section
          className="home-section py-20 md:py-28 border-t border-zinc-800/40"
          initial={false}
          whileInView="visible"
          viewport={{ once: true, margin: '-80px' }}
          variants={staggerContainer}
        >
          <div className="max-w-[1400px] mx-auto px-6">
            <motion.div variants={fadeUp} className="mb-10">
              <h2 className="text-2xl md:text-3xl font-bold text-zinc-50 tracking-tight mb-3">Как это работает</h2>
              <p className="text-sm text-zinc-400 max-w-md">От подключения камер до зрителей за три шага</p>
            </motion.div>

            <div className="home-steps divide-y divide-zinc-800/40">
              {STEPS.map((s, i) => (
                <motion.div
                  key={i}
                  variants={fadeUp}
                  className="py-6 first:pt-0 last:pb-0 grid grid-cols-1 md:grid-cols-[48px_200px_1fr] gap-2 md:gap-6 items-baseline"
                >
                  <span className="text-xl font-bold text-red-400 font-mono">{s.num}</span>
                  <h3 className="text-sm font-semibold text-zinc-100">{s.title}</h3>
                  <p className="text-sm text-zinc-400 leading-relaxed">{s.desc}</p>
                </motion.div>
              ))}
            </div>
          </div>
        </motion.section>

        {/* ── Features ───────────────────────────────────────── */}
        <motion.section
          className="home-section py-20 md:py-28 border-t border-zinc-800/40"
          initial={false}
          whileInView="visible"
          viewport={{ once: true, margin: '-80px' }}
          variants={staggerContainer}
        >
          <div className="max-w-[1400px] mx-auto px-6">
            <motion.div variants={fadeUp} className="mb-12">
              <h2 className="text-2xl md:text-3xl font-bold text-zinc-50 tracking-tight mb-3">Возможности платформы</h2>
              <p className="text-sm text-zinc-400 max-w-md">Всё необходимое для профессиональных спортивных трансляций</p>
            </motion.div>

            <div className="home-features grid grid-cols-1 md:grid-cols-2 gap-4">
              {FEATURES.map((f, i) => (
                <motion.div
                  key={f.title}
                  variants={cardFadeUp}
                  className={i === 0 ? 'md:row-span-2' : ''}
                >
                  <div className={`home-feature h-full p-6 ${i === 0 ? 'md:p-8' : ''} rounded-xl bg-surface-elevated border border-zinc-800/40 hover:border-zinc-700/60 transition-colors group`}>
                    <div className={`${i === 0 ? 'w-12 h-12' : 'w-10 h-10'} rounded-lg bg-brand/10 flex items-center justify-center mb-4 group-hover:bg-brand/15 transition-colors`}>
                      <f.icon size={i === 0 ? 26 : 22} className="text-brand" weight="duotone" />
                    </div>
                    <h3 className={`${i === 0 ? 'text-lg' : 'text-sm'} font-semibold text-zinc-100 mb-2`}>{f.title}</h3>
                    <p className={`${i === 0 ? 'text-sm' : 'text-xs'} text-zinc-400 leading-relaxed`}>{f.desc}</p>
                  </div>
                </motion.div>
              ))}
            </div>
          </div>
        </motion.section>

        {/* ── Contact Form ───────────────────────────────────── */}
        <motion.section
          id="contact"
          className="home-section py-20 md:py-28 border-t border-zinc-800/40"
          initial={false}
          whileInView="visible"
          viewport={{ once: true, margin: '-80px' }}
          variants={staggerContainer}
        >
          <div className="home-contact max-w-[800px] mx-auto px-6">
            <motion.div variants={fadeUp} className="mb-10">
              <h2 className="text-2xl md:text-3xl font-bold text-zinc-50 tracking-tight mb-3">Подключите вашу организацию</h2>
              <p className="text-sm text-zinc-400 max-w-md">Оставьте заявку и мы свяжемся с вами для обсуждения деталей подключения</p>
            </motion.div>

            <motion.div variants={fadeUp} className="viewer-form bg-surface-elevated border border-zinc-800/50 rounded-xl p-6 md:p-8">
              <ContactForm />
            </motion.div>
          </div>
        </motion.section>
      </main>
      <Footer />
    </div>
  );
}
