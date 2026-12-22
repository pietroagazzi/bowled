import * as formats from '../src/formats/index.ts';
import * as library from '../src/index.ts';
import * as interact from '../src/interact/index.ts';
import * as motion from '../src/motion/index.ts';
import * as space from '../src/space/index.ts';

const EXAMPLE = `const { INVERSE, gray } = bowled;

oled.loop((time) => {
  oled.clearDisplay();
  oled.drawRoundRect(0, 0, oled.width, oled.height, 4);
  oled.drawText('Hello', 8, 2, { size: 2 });
  oled.fillArc(100, 44, 14, -Math.PI / 2, time / 500, gray(160), 8);
  oled.fillCircle(20 + Math.abs(((time / 20) % 120) - 60), 48, 6, INVERSE);
  oled.display();
});
`;
const KEY = 'bowled-sketch';
/** Set while a sketch has not yet shown that it leaves the page responsive. */
const PENDING = 'bowled-sketch-pending';
/** Milliseconds a sketch must run for, its first frames included, to be run again by itself on the next visit. */
const TRIAL = 1000;

// the browser may refuse storage altogether: the editor then works without memory
const load = (key: string): string | null => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};
const save = (key: string, value: string | null): void => {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // not saved
  }
};

const get = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const code = get<HTMLTextAreaElement>('code'),
  out = get<HTMLTextAreaElement>('out'),
  error = get<HTMLOutputElement>('error'),
  size = get<HTMLSelectElement>('size'),
  dither = get<HTMLInputElement>('dither');

const api = { ...library, ...formats, ...interact, ...motion, ...space };
let panel: library.Bowled | undefined, trial: ReturnType<typeof setTimeout> | undefined;

const report = (problem: unknown) => (error.textContent = String(problem));

const settle = () => {
  clearTimeout(trial);
  if (trial !== undefined) save(PENDING, null);
  trial = undefined;
};

/** A blank panel of the chosen size. */
function renew(): library.Bowled {
  // stops the loops and the timers of the sketch before it
  panel?.destroy();
  error.textContent = '';
  const [width, height] = size.value.split('x').map(Number);
  return (panel = library.createBowled('#panel', { width, height }));
}

function run(): void {
  const oled = renew();
  save(KEY, code.value);
  save(PENDING, '1');
  clearTimeout(trial);
  trial = setTimeout(settle, TRIAL);
  try {
    // the sketch is what the visitor typed, and it is only ever run in their own page
    const sketch = new Function('oled', 'bowled', `return (async () => {\n${code.value}\n})()`);
    (sketch(oled, api) as Promise<void>).catch(report);
  } catch (problem) {
    report(problem);
  }
}

code.value = load(KEY) ?? EXAMPLE;
get('run').addEventListener('click', run);
size.addEventListener('change', run);
get('reset').addEventListener('click', () => {
  code.value = EXAMPLE;
  run();
});
addEventListener('error', (e) => report(e.message));
// a page that can still say goodbye is not frozen
addEventListener('pagehide', settle);

for (const button of document.querySelectorAll<HTMLButtonElement>('[data-export]'))
  button.addEventListener('click', () => {
    const pack = formats[button.dataset.export as 'toBitmap' | 'toXBM' | 'toSSD1306'];
    out.value = formats.toCArray(pack(panel!.snapshot(), { dither: dither.checked }));
    out.select();
  });

if (load(PENDING)) {
  renew();
  report('This sketch did not finish its last run, so it was not started. Change it, then press Run.');
} else run();
