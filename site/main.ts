import { createBowled, ink } from '../src/index.ts';
import { ui } from '../src/elements/index.ts';
import { version } from '../package.json';

// chunky enough for the lattice to be seen, finer below laptop widths where 3px leaves too few characters a line
const tablet = matchMedia('(max-width: 1024px)');
// pitch snaps to device pixels, so 2.5 becomes 2.67 on a 3x phone: too coarse for a body text column, and a
// phone on its side would otherwise get the desktop pitch on a screen 400px tall
const phone = matchMedia('(max-width: 480px), (max-height: 500px)');
const pitch = () => (phone.matches ? 2 : tablet.matches ? 2.5 : 3);
const display = createBowled({ pitch: pitch(), shape: 'round', glow: 0 });
for (const query of [tablet, phone]) query.addEventListener('change', () => display.configure({ pitch: pitch() }));

document.querySelector('#version')!.textContent = `V${version}`;

const checker = (level: number) => {
  const lit = ink(level);
  return (s: typeof display.surface, { w, h }: { w: number; h: number }) => {
    for (let y = 0; y < h; y++) for (let x = y & 1; x < w; x += 2) s.px(x, y, lit);
  };
};
display.painter('.dither:not(.soft)', checker(255));
display.painter('.dither.soft', checker(142));

const effects = ['dissolve', 'wipe', 'diagonal', 'iris', 'ink', 'rain', 'glitch', 'fade'];
document.querySelector('#effect-list')!.append(
  ...effects.map((name, i) => {
    const row = ui.button(`0${i + 1}  ${name}`, {
      variant: 'ghost',
      enter: name,
      delay: i * 90,
      // the press wave would run over the effect being shown
      ripple: false,
      onClick: () => void display.animate(row, name, { duration: 900 }),
    });
    const item = document.createElement('li');
    item.append(row);
    return item;
  }),
);

const field = document.querySelector('bowled-anim')!;
const programs = ['caustics', 'smoke', 'water', 'blobs'];
const choices = programs.map((name) =>
  ui.button(name, {
    variant: 'ghost',
    attrs: { 'aria-pressed': String(name === field.program) },
    onClick: () => {
      field.program = name;
      for (const [i, other] of choices.entries()) other.setAttribute('aria-pressed', String(programs[i] === name));
    },
  }),
);
document.querySelector('#program-list')!.append(...choices);

const level = document.querySelector<HTMLProgressElement>('#level')!;
document.querySelector<HTMLInputElement>('#gain')!.addEventListener('input', (e) => {
  level.value = (e.target as HTMLInputElement).valueAsNumber;
});
