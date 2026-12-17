// Monochrome element glyphs: curated CC0-1.0 technology marks when mapped,
// falling back to generic geometric line glyphs for the 7 element types.

import type { ReactNode } from 'react';
import type { ElementType } from '@vca/engine';
import { BRAND_MARKS, BRAND_VIEWBOX, isBrandId } from './brand-marks';

export interface TypeGlyphProps {
  readonly type: ElementType;
  readonly brand?: string | undefined;
  readonly size?: number;
  readonly className?: string | undefined;
  readonly title?: string | undefined;
}

const GLYPHS: Record<ElementType, ReactNode> = {
  frontend: (
    <>
      <rect x="2" y="3" width="12" height="10" rx="1.5" />
      <path d="M2 6h12" />
      <path d="M5 8.5h6M5 10.5h4" />
      <circle cx="4" cy="4.5" r="0.45" fill="currentColor" stroke="none" />
      <circle cx="5.8" cy="4.5" r="0.45" fill="currentColor" stroke="none" />
    </>
  ),
  backend: (
    <>
      <rect x="2.5" y="2.5" width="11" height="4.4" rx="1" />
      <rect x="2.5" y="9.1" width="11" height="4.4" rx="1" />
      <path d="M5 4.7h.05M5 11.3h.05" strokeWidth="2.2" />
      <path d="M8 4.7h3.4M8 11.3h3.4" />
    </>
  ),
  security: (
    <>
      <path d="M8 1.8 13 3.8v4.1c0 3-2.1 5.2-5 6.3-2.9-1.1-5-3.3-5-6.3V3.8L8 1.8Z" />
      <path d="m5.8 7.9 1.5 1.6 2.9-3.1" />
    </>
  ),
  database: (
    <>
      <ellipse cx="8" cy="3.8" rx="5" ry="2" />
      <path d="M3 3.8v4.2c0 1.1 2.2 2 5 2s5-.9 5-2V3.8" />
      <path d="M3 8v4.2c0 1.1 2.2 2 5 2s5-.9 5-2V8" />
    </>
  ),
  cloud: (
    <>
      <path d="M4.5 12.5h7.2a2.5 2.5 0 0 0 .3-4.9 4 4 0 0 0-7.7-1.1 3.1 3.1 0 0 0 .2 6Z" />
    </>
  ),
  messagebus: (
    <>
      <path d="M2 8h12" />
      <path d="M4 8V4M8 8v4M12 8V4" />
      <circle cx="4" cy="3" r="1.1" />
      <circle cx="8" cy="13" r="1.1" />
      <circle cx="12" cy="3" r="1.1" />
    </>
  ),
  external: (
    <>
      <path d="M9 2.5h4.5V7" />
      <path d="M13.5 2.5 7.5 8.5" />
      <path d="M12 9.5v3a1 1 0 0 1-1 1H3.5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h3" />
    </>
  ),
};

export function TypeGlyph({ type, brand, size = 16, className, title }: TypeGlyphProps) {
  const a11y = title
    ? { role: 'img' as const, 'aria-label': title }
    : { 'aria-hidden': true as const };

  if (isBrandId(brand)) {
    const mark = BRAND_MARKS[brand];
    return (
      <svg
        width={size}
        height={size}
        viewBox={BRAND_VIEWBOX}
        fill="currentColor"
        className={className}
        data-glyph={type}
        data-brand={brand}
        {...a11y}
      >
        <title>{title ?? mark.title}</title>
        <path d={mark.path} />
      </svg>
    );
  }

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      data-glyph={type}
      {...a11y}
    >
      {title ? <title>{title}</title> : null}
      {GLYPHS[type]}
    </svg>
  );
}

export default TypeGlyph;
