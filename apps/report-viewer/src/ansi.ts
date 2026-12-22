// Turns the colour (SGR) sequences of an error message into spans with
// classes. Playwright marks expected text green, received text red, and the
// characters that differ with reverse video.
import { h } from './dom.js';

export interface AnsiPart {
  readonly text: string;
  readonly colour: 'red' | 'green' | 'yellow' | 'blue' | 'dim' | null;
  /** Reverse video: the characters that differ. */
  readonly inverse: boolean;
}

const COLOURS: Readonly<Record<number, AnsiPart['colour']>> = { 31: 'red', 91: 'red', 32: 'green', 92: 'green', 33: 'yellow', 93: 'yellow', 34: 'blue', 36: 'blue', 94: 'blue', 96: 'blue', 90: 'dim' };

export function parseAnsi(text: string): AnsiPart[] {
  const parts: AnsiPart[] = [];
  let colour: AnsiPart['colour'] = null;
  let dim = false;
  let inverse = false;
  // Odd entries are the parameters of a sequence, even ones the text between.
  // eslint-disable-next-line no-control-regex -- SGR sequences start with ESC.
  text.split(/\u001b\[([0-9;]*)m/).forEach((piece, index) => {
    if (index % 2 === 0) {
      if (piece !== '') parts.push({ text: piece, colour: colour ?? (dim ? 'dim' : null), inverse });
      return;
    }
    for (const code of piece.split(';').map(Number)) {
      if (code === 0) {
        colour = null;
        dim = false;
        inverse = false;
      } else if (code === 2) dim = true;
      else if (code === 22) dim = false;
      else if (code === 7) inverse = true;
      else if (code === 27) inverse = false;
      else if (code === 39) colour = null;
      else colour = COLOURS[code] ?? colour;
    }
  });
  return parts;
}

export function ansiNodes(text: string): (Node | string)[] {
  return parseAnsi(text).map(({ text: piece, colour, inverse }) => {
    const classes = [colour === null ? '' : `ansi-${colour}`, inverse ? 'ansi-inverse' : ''].filter((name) => name !== '').join(' ');
    return classes === '' ? piece : h('span', { class: classes, text: piece });
  });
}
