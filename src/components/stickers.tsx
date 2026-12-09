/** Inline SVG stickers for the team chat. Keys are validated by the worker. */

import type { ReactElement } from 'react';

export interface Sticker {
  key: string;
  label: string;
  art: ReactElement;
}

const base = (children: ReactElement, bg: string) => (
  <>
    <circle cx="60" cy="60" r="58" fill={bg} />
    {children}
  </>
);

export const STICKERS: Sticker[] = [
  {
    key: 'wave',
    label: 'Hello',
    art: base(
      <g stroke="#0f0f0e" strokeWidth="5" strokeLinecap="round" fill="#f9f6f1">
        <path d="M44 84V56a7 7 0 0 1 14 0v20" fill="#f9f6f1" />
        <path d="M58 72V46a7 7 0 0 1 14 0v26" />
        <path d="M72 72V52a7 7 0 0 1 14 0v24" />
        <path d="M42 78c0 16 10 26 25 26s26-11 26-27" />
      </g>,
      '#fcdd71',
    ),
  },
  {
    key: 'thumb',
    label: 'Well done',
    art: base(
      <g stroke="#0f0f0e" strokeWidth="5" strokeLinejoin="round" fill="#f9f6f1">
        <path d="M38 58h14v36H38z" />
        <path d="M54 94h26a8 8 0 0 0 8-6l6-24a6 6 0 0 0-6-8H70l4-16a9 9 0 0 0-9-11l-11 22z" />
      </g>,
      '#9fd5f7',
    ),
  },
  {
    key: 'heart',
    label: 'Thank you',
    art: base(
      <path
        d="M60 92S28 74 28 52a18 18 0 0 1 32-11 18 18 0 0 1 32 11c0 22-32 40-32 40Z"
        fill="#ef5d44"
        stroke="#0f0f0e"
        strokeWidth="5"
        strokeLinejoin="round"
      />,
      '#f9f6f1',
    ),
  },
  {
    key: 'star',
    label: 'Important',
    art: base(
      <path
        d="m60 26 10 22 24 3-18 16 5 24-21-12-21 12 5-24-18-16 24-3z"
        fill="#fcdd71"
        stroke="#0f0f0e"
        strokeWidth="5"
        strokeLinejoin="round"
      />,
      '#151515',
    ),
  },
  {
    key: 'check',
    label: 'Done',
    art: base(
      <g>
        <circle cx="60" cy="60" r="36" fill="#dcf8c6" stroke="#0f0f0e" strokeWidth="5" />
        <path d="m44 61 12 12 22-26" fill="none" stroke="#0f0f0e" strokeWidth="7" strokeLinecap="round" strokeLinejoin="round" />
      </g>,
      '#f9f6f1',
    ),
  },
  {
    key: 'clock',
    label: 'On time',
    art: base(
      <g stroke="#0f0f0e" strokeWidth="5" fill="#f9f6f1" strokeLinecap="round">
        <circle cx="60" cy="62" r="34" />
        <path d="M60 42v20l14 10" fill="none" />
        <path d="M36 24 26 34M84 24l10 10" fill="none" />
      </g>,
      '#9fd5f7',
    ),
  },
  {
    key: 'coffee',
    label: 'Break',
    art: base(
      <g stroke="#0f0f0e" strokeWidth="5" fill="#f9f6f1" strokeLinejoin="round">
        <path d="M34 52h44v20a20 20 0 0 1-20 20h-4a20 20 0 0 1-20-20z" />
        <path d="M78 58h8a9 9 0 0 1 0 18h-8" />
        <path d="M46 40c0-6 6-6 6-12M62 40c0-6 6-6 6-12" fill="none" strokeLinecap="round" />
      </g>,
      '#fcdd71',
    ),
  },
  {
    key: 'fire',
    label: 'Urgent',
    art: base(
      <path
        d="M60 24c14 16 4 22 12 30 6-4 8-10 8-10 10 10 14 20 14 28a34 34 0 0 1-68 0c0-12 8-22 16-30 2 6 8 8 8 8-2-14 0-20 10-26Z"
        fill="#ef5d44"
        stroke="#0f0f0e"
        strokeWidth="5"
        strokeLinejoin="round"
      />,
      '#151515',
    ),
  },
  {
    key: 'party',
    label: 'Celebrate',
    art: base(
      <g stroke="#0f0f0e" strokeWidth="5" strokeLinejoin="round">
        <path d="M32 92 56 44l22 22z" fill="#ef5d44" />
        <path d="M64 40 74 30M82 52l14-4M74 60l6 12" fill="none" strokeLinecap="round" />
        <circle cx="86" cy="34" r="5" fill="#9fd5f7" />
        <circle cx="58" cy="30" r="4" fill="#fcdd71" />
      </g>,
      '#f9f6f1',
    ),
  },
];

const BY_KEY = new Map(STICKERS.map((sticker) => [sticker.key, sticker]));

export function StickerArt({ id, className = 'sticker-art' }: { id: string; className?: string }) {
  const sticker = BY_KEY.get(id);
  if (!sticker) return null;
  return (
    <svg className={className} viewBox="0 0 120 120" role="img" aria-label={sticker.label}>
      {sticker.art}
    </svg>
  );
}

export function stickerLabel(id: string): string {
  return BY_KEY.get(id)?.label ?? 'Sticker';
}
