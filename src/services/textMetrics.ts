/**
 * Pure text-measurement helpers shared by the layout engine and the layout
 * validator. They estimate rendered text width deterministically (no DOM, no
 * browser), so node heights and the validator's wrap check stay reproducible
 * in unit tests.
 *
 * Font sizes (px) mirror the canvas renderers:
 * - Node title: 12 (bold, `text-xs`)
 * - Node label / note: 11
 * - Edge message pill: 10
 */

export interface WrapResult {
  lines: string[];
  /** Width of the widest produced line, in px. */
  maxLineWidth: number;
}

/** Width of a single character as a fraction of `fontSize`. */
function charWidthFactor(ch: string): number {
  const code = ch.codePointAt(0)!;

  if (ch === ' ' || ch === '\u00A0') return 0.32;
  if (ch === 'i' || ch === 'l' || ch === 'I' || ch === 'j' || ch === 'J') return 0.3;
  if (
    ch === '!' || ch === ':' || ch === ';' || ch === '.' || ch === ',' ||
    ch === "'" || ch === '|' || ch === '(' || ch === ')' || ch === '[' || ch === ']'
  ) {
    return 0.3;
  }
  if (ch === 'm' || ch === 'w' || ch === 'M' || ch === 'W' || ch === '@') return 0.82;

  // CJK / Hangul / full-width forms: one full em.
  if (code >= 0x2e80 && code <= 0x9fff) return 1.0;
  if (code >= 0xac00 && code <= 0xd7af) return 1.0;
  if (code >= 0xf900 && code <= 0xfaff) return 1.0;
  if (code >= 0xff00 && code <= 0xffef) return 1.0;

  if (/[A-Z0-9]/.test(ch)) return 0.62;
  if (/[a-z]/.test(ch)) return 0.52;

  // Punctuation, Vietnamese precomposed diacritics, everything else.
  return 0.5;
}

/** Estimated rendered width of `text` at `fontSize` px. */
export function measureTextWidth(text: string, fontSize: number): number {
  let width = 0;
  for (const ch of text) width += charWidthFactor(ch) * fontSize;
  return width;
}

/**
 * Greedy word-wrap: breaks on word boundaries and (optionally) hard-breaks words
 * longer than `maxWidth`. Preserves explicit newlines and empty lines. When
 * `breakLongWords` is false (used by the validator's width check) an over-long
 * word is kept on its own line so the caller can detect the overflow.
 */
export function wrapTextToLines(
  text: string,
  maxWidth: number,
  fontSize: number,
  breakLongWords = true
): string[] {
  const out: string[] = [];
  for (const paragraph of String(text ?? '').split('\n')) {
    if (paragraph.length === 0) {
      out.push('');
      continue;
    }

    const words = paragraph.split(' ');
    let line = '';

    for (const word of words) {
      const candidate = line.length === 0 ? word : `${line} ${word}`;
      if (line.length > 0 && measureTextWidth(candidate, fontSize) > maxWidth) {
        out.push(line);
        line = word;
      } else {
        line = candidate;
      }

      // Hard-break a single word that is wider than maxWidth.
      if (breakLongWords) {
        while (line.length > 0 && measureTextWidth(line, fontSize) > maxWidth) {
          let cut = line.length - 1;
          while (cut > 0 && measureTextWidth(line.slice(0, cut), fontSize) > maxWidth) cut--;
          if (cut <= 0) cut = 1;
          out.push(line.slice(0, cut));
          line = line.slice(cut);
        }
      }
    }

    if (line.length > 0) out.push(line);
  }
  return out;
}

/** Wraps `text` and reports the widest resulting line. */
export function wrapText(text: string, maxWidth: number, fontSize: number): WrapResult {
  const lines = wrapTextToLines(text, maxWidth, fontSize);
  let maxLineWidth = 0;
  for (const l of lines) {
    const w = measureTextWidth(l, fontSize);
    if (w > maxLineWidth) maxLineWidth = w;
  }
  return { lines, maxLineWidth };
}

/** Estimated pill box for an edge message label (matches EdgeRenderer sizing). */
export function labelPillSize(text: string): { width: number; height: number } {
  const width = Math.max(48, Math.round(text.length * 7 + 16));
  return { width, height: 20 };
}
