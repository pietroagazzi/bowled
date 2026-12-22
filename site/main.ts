import { reveal } from '../src/motion/index.ts';
import { Ball } from './ball/ball.ts';
import { Code } from './scenes/code.ts';
import { Dive } from './scenes/dive.ts';
import { Figure } from './figure/figure.ts';
import { Game } from './game/game.ts';
import { Light } from './scenes/light.ts';
import { Motion } from './scenes/motion.ts';
import { Picture } from './scenes/picture.ts';
import { End } from './scenes/end.ts';
import { smooth } from './ui/math.ts';
import { calm, oled, page, type Scene } from './ui/panel.ts';
import { Start } from './scenes/start.ts';
import { Title } from './scenes/title.ts';
import { Touch } from './scenes/touch.ts';

/** Milliseconds the panel takes to open. */
const OPENING = 700;

const ball = new Ball(),
  figure = new Figure();
/** By the name they have in the address, from the top of the page. */
const scenes = {
  title: new Title(figure),
  touch: new Touch(),
  dive: new Dive(),
  light: new Light(),
  motion: new Motion(),
  picture: new Picture(),
  code: new Code(),
  game: new Game(ball),
  start: new Start(),
  end: new End(),
};
const { title, game } = scenes,
  order: Scene[] = Object.values(scenes);

page.start(scenes, {
  anchors: { 'game-open': () => game.entry },
  arranged() {
    ball.homes = order.flatMap((scene) => (scene.rest ? [{ x: scene.rest.x, y: scene.top + scene.rest.y }] : []));
  },
});
calm.addEventListener('change', page.layout);
// where a pointer that has not moved yet is taken to be
oled.pointer.x = Math.floor(oled.width / 2);
oled.pointer.y = Math.floor(innerHeight / oled.pitch / 2);

let opened = -Infinity;

/** Opens the panel from the middle. */
function open(now: number): void {
  if (opened < 0) opened = now;
  if (!calm.matches) reveal(oled, smooth(0, 1, (now - opened) / OPENING));
}

let scrolled = 0;

oled.loop((time, delta) => {
  const scroll = page.row;
  oled.setOrigin(0, 0).clearClip().clearDisplay();

  // it is behind two scenes, so it belongs to neither
  const { box } = figure,
    y = title.top + box.y - scroll;
  if (y < oled.height && y + box.size > 0) {
    // the page rolls under it
    if (!calm.matches && scroll !== scrolled) figure.rotate(0, (scrolled - scroll) * 0.0025);
    oled.setOrigin(0, title.top - scroll);
    figure.draw(Math.min(delta, 50) / 1000, title.top - scroll);
  }
  scrolled = scroll;

  page.draw(time, delta);
  ball.draw(oled, scroll);
  open(performance.now());
  oled.display();
});
