'use client';

import Link from 'next/link';
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { Icon } from '@/components/afisha/Icon';
import { Ticket } from '@/components/afisha/Ticket';
import { fullName, type Card } from '@/components/afisha/cards';
import { useAfisha } from '@/components/afisha/useAfisha';
import { clean, colors, pad, styles, styleFor, type Color, type Discipline } from '@/components/afisha/design';
import { formats, jpeg, renderBanner, type Draft } from '@/components/afisha/banner';

function template(key: Discipline, format: Draft['format'] = 'ticket'): Draft {
  const { title, city, date, color } = styleFor(key);
  return { key, title, city, date, color, format };
}

function usePosterFile(draft: Draft) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [file, setFile] = useState<{ draft: Draft; file: File; url: string }>();
  const [error, setError] = useState('');
  const { width, height } = formats[draft.format];
  const title = clean(draft.title) || (draft.key === 'other' ? 'Турнир' : styleFor(draft.key).sport);
  useEffect(() => {
    let stale = false;
    let url: string | undefined;
    let timer: number | undefined;
    setError('');
    // Разные иллюстрации могут загрузиться в обратном порядке. Старый результат
    // не должен попадать ни на видимый холст, ни в файл новой обложки.
    async function draw() {
      const image = await renderBanner(document.createElement('canvas'), draft);
      if (stale || !canvas.current) return;
      const node = canvas.current;
      node.width = width;
      node.height = height;
      const ctx = node.getContext('2d');
      if (!ctx) throw Error('Не удалось открыть холст');
      ctx.drawImage(image, 0, 0);
      timer = window.setTimeout(async () => {
        try {
          const blob = await jpeg(image);
          if (stale) return;
          const slug =
            clean(title, 46)
              .replace(/[^a-zа-яё0-9]+/gi, '-')
              .replace(/^-+|-+$/g, '') || 'ЛИГА-LIVE';
          const file = new File([blob], `${slug}-${width}x${height}.jpg`, { type: blob.type });
          url = URL.createObjectURL(file);
          setFile({ draft, file, url });
        } catch {
          if (!stale) setError('Не удалось сохранить обложку в JPG.');
        }
      }, 130);
    }
    draw().catch(() => {
      if (!stale) setError('Не удалось загрузить шаблон. Выберите другой или повторите попытку.');
    });
    return () => {
      stale = true;
      window.clearTimeout(timer);
      if (url) URL.revokeObjectURL(url);
    };
  }, [draft, height, title, width]);
  return { canvas, output: file?.draft === draft ? file : undefined, error, title, width, height };
}

export default function Editor() {
  const [draft, setDraft] = useState(() => template('free'));
  const [shareError, setShareError] = useState(false);
  const { canvas, output, error, title, width, height } = usePosterFile(draft);
  const { events, streams, recordings } = useAfisha();
  const entries: Card[] = [...events, ...streams, ...recordings];
  const patch = (fields: Partial<Draft>) => {
    setDraft({ ...draft, ...fields });
    setShareError(false);
  };
  function apply(next: Draft) {
    setDraft(next);
    setShareError(false);
    window.scrollTo({
      top: 0,
      behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
    });
  }
  function fromFeed(id: string) {
    const card = entries.find((entry) => entry.key === id);
    if (!card) return;
    const key = styles.find((style) => style.art === card.art)?.key ?? 'other';
    apply({
      key,
      title: clean(fullName(card), 160),
      city: clean(card.city, 55),
      date: card.day || '',
      color: card.color,
      format: 'poster',
    });
  }
  function sport(key: Discipline) {
    const previous = styleFor(draft.key);
    if (draft.title === previous.title && draft.city === previous.city && draft.date === previous.date)
      patch(template(key, draft.format));
    else patch({ key, color: styleFor(key).color });
  }
  async function share() {
    if (!output) return;
    try {
      await navigator.share({ files: [output.file] });
    } catch (err) {
      if ((err as Error).name !== 'AbortError') setShareError(true);
    }
  }
  const canShare = output && navigator.canShare?.({ files: [output.file] });
  return (
    <div className="studio">
      <Link href="/more" prefetch={false} className="text-link editor-back af-nav-back">
        <Icon name="back" size={17} />
        Ещё
      </Link>
      <div className="page-head">
        <h1>Обложки</h1>
        <a className="text-link" href="#templates">
          Все шаблоны
          <Icon name="down" size={16} />
        </a>
      </div>
      <div className="editor">
        <div className="sample-frame">
          <div className="format-switch" role="group" aria-label="Формат обложки">
            {(Object.keys(formats) as Draft['format'][]).map((format) => (
              <button
                type="button"
                className="mode"
                key={format}
                aria-pressed={draft.format === format}
                onClick={() => patch({ format })}
              >
                {formats[format].name}
              </button>
            ))}
          </div>
          <div className="canvas-wrap" data-mode={draft.format}>
            <canvas ref={canvas} aria-label={`Обложка «${title}»`} hidden={!!error} />
            {error && (
              <button type="button" className="pill small" onClick={() => patch({})}>
                Повторить
              </button>
            )}
          </div>
          <div className="file-line">
            <p className="size-note" aria-live="polite">
              {error ||
                `JPG · ${width} × ${height}${output ? ' · ' + Math.ceil(output.file.size / 1024) + ' КБ' : ''}`}
            </p>
            {output && (
              <a download={output.file.name} href={output.url} className="quick-save" aria-label="Скачать JPG">
                <Icon name="download" size={16} />
                JPG
              </a>
            )}
          </div>
        </div>
        <div className="fields">
          <div className="spread edit-heading">
            <h2>Конструктор</h2>
            <button
              type="button"
              className="text-link base-art"
              onClick={() => patch({ title: '', city: '', date: '' })}
            >
              Только спорт
            </button>
          </div>
          {!!entries.length && (
            <label>
              Заполнить из афиши
              <span className="select">
                <select value="" onChange={(event) => fromFeed(event.target.value)}>
                  <option value="">Выбрать турнир или запись</option>
                  {entries.map((card) => (
                    <option key={card.key} value={card.key}>
                      {[fullName(card), card.date].filter(Boolean).join(' · ')}
                    </option>
                  ))}
                </select>
                <Icon name="down" size={17} />
              </span>
            </label>
          )}
          <label>
            Дисциплина
            <span className="select">
              <select value={draft.key} onChange={(event) => sport(event.target.value as Discipline)}>
                {styles.map((item) => (
                  <option key={item.key} value={item.key}>
                    {item.sport}
                  </option>
                ))}
              </select>
              <Icon name="down" size={17} />
            </span>
          </label>
          <label>
            Название турнира
            <input
              type="text"
              autoComplete="off"
              maxLength={160}
              placeholder="По умолчанию — дисциплина"
              value={draft.title}
              onChange={(event) => patch({ title: event.target.value })}
            />
          </label>
          <div className="form-pair">
            <label>
              Город
              <input
                autoComplete="off"
                placeholder="Необязательно"
                maxLength={55}
                value={draft.city}
                onChange={(event) => patch({ city: event.target.value })}
              />
            </label>
            <label>
              Дата
              <input type="date" value={draft.date} onChange={(event) => patch({ date: event.target.value })} />
            </label>
          </div>
          <div className="palette" role="group" aria-label="Цвет обложки">
            {(Object.keys(colors) as Color[]).map((color) => (
              <button
                type="button"
                key={color}
                data-color={color}
                className="tone"
                aria-label={colors[color][2]}
                title={colors[color][2]}
                aria-pressed={color === draft.color}
                style={{ '--tone': colors[color][0] } as CSSProperties}
                onClick={() => patch({ color })}
              >
                <Icon name="check" size={16} />
              </button>
            ))}
          </div>
          <div className="save-art">
            {output ? (
              <a href={output.url} download={output.file.name} className="pill download">
                <Icon name="download" size={20} />
                Скачать JPG
              </a>
            ) : (
              <button type="button" className="pill download" disabled>
                Скачать JPG
              </button>
            )}
            {canShare && (
              <button
                type="button"
                className="pill secondary send-file"
                aria-label="Поделиться файлом"
                onClick={share}
              >
                <Icon name="share" />
              </button>
            )}
          </div>
          {shareError && <span role="alert">Не удалось поделиться. Скачайте обложку в JPG.</span>}
          <div className="spread edit-notes">
            <p className="editor-note">
              {draft.format === 'poster'
                ? 'Загрузите JPG в поле «Афиша» турнира в Студии.'
                : 'Для поля «Афиша» турнира выберите формат «В Студию».'}
            </p>
            <button type="button" className="text-link" onClick={() => apply(template(draft.key, draft.format))}>
              Сбросить
            </button>
          </div>
        </div>
      </div>
      <section className="examples" id="templates">
        <div className="section">
          <h2>
            Шаблоны<span className="mono red">{pad(styles.length)}</span>
          </h2>
        </div>
        <p className="subline">Выберите пример и замените название, город и дату.</p>
        <div className="preset-grid">
          {styles.map((item, i) => (
            <Ticket
              key={item.key}
              card={{
                ...item,
                kind: 'sample',
                number: i + 1,
                select: () => apply(template(item.key, draft.format)),
              }}
            />
          ))}
        </div>
      </section>
    </div>
  );
}
