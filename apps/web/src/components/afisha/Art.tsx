'use client';

import { useState } from 'react';
import { artPath, type Artwork } from './design';

export function Art({
  art,
  prominent = false,
  photo,
}: {
  art: Artwork;
  prominent?: boolean;
  photo?: string | null;
}) {
  const [failed, setFailed] = useState<string[]>([]);
  const source = [photo, art !== 'arena' && artPath(art)].find((url) => url && !failed.includes(url));
  if (!source)
    return (
      <span className="arena-art" aria-hidden>
        <i />
        <i />
        <i />
      </span>
    );
  const fail = () => setFailed((list) => (list.includes(source) ? list : [...list, source]));
  return (
    <img
      alt=""
      key={source}
      src={source}
      className={source === photo ? 'custom-photo' : undefined}
      draggable={false}
      loading={prominent ? 'eager' : 'lazy'}
      decoding="async"
      ref={(node) => {
        if (node?.complete && !node.naturalWidth) fail();
      }}
      onError={fail}
    />
  );
}
