import { LEGAL } from '@/lib/legal';
import type { LegalBlock, LegalDoc } from '@/lib/legal-content/types';

/** Абзацы и списки правового текста. Общие для документов и для FAQ. */
export function LegalBlocks({ blocks }: { blocks: LegalBlock[] }) {
  return (
    <>
      {blocks.map((block, i) => {
        if (typeof block === 'string') return <p key={i}>{block}</p>;
        const List = 'ordered' in block ? 'ol' : 'ul';
        const items = 'ordered' in block ? block.ordered : block.list;
        return (
          <List key={i}>
            {items.map((item, j) => <li key={j}>{item}</li>)}
          </List>
        );
      })}
    </>
  );
}

export function LegalDocument({ doc }: { doc: LegalDoc }) {
  return (
    <div>
      <header>
        <h1>{doc.title}</h1>
        <p className="document-version">Редакция от {LEGAL.versionLabel}</p>
        {doc.intro && <p>{doc.intro}</p>}
      </header>

      <div className="document-body">
        <nav aria-label="Содержание документа">
          <h2>Содержание</h2>
          <ul>
            {doc.sections.map((section) => (
              <li key={section.id}>
                <a href={`#${section.id}`}>{section.title}</a>
              </li>
            ))}
          </ul>
        </nav>
        <article>
          {doc.sections.map((section) => (
            <section key={section.id} id={section.id} className="scroll-mt-20">
              <h2>{section.title}</h2>
              <LegalBlocks blocks={section.blocks} />
            </section>
          ))}
        </article>
      </div>
    </div>
  );
}
