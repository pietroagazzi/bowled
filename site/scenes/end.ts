import { BLACK, INVERSE } from '../../src/index.ts';
import { margin, oled, Scene } from '../ui/panel.ts';
import { drawGiant, giant, textWidth, write } from '../ui/text.ts';
import { Link } from '../ui/controls.ts';

/** The page ends on the light, with the name it began with. */
export class End extends Scene {
  override readonly rest = { x: 0, y: 0 };
  override readonly targets = [
    new Link('Source on GitHub', 'https://github.com/pietroagazzi/bowled'),
    new Link('Bowl again', '#game-open'),
  ];
  private by = 'MIT, by Pietro Agazzi';
  private view = { byX: 0, byY: 0, w: 0, height: 0, nameY: 0 };

  layout(w: number, h: number): number {
    const m = margin(w),
      [source, again] = this.targets,
      gap = 12,
      total = source.width + again.width + textWidth(this.by) + gap * 2,
      row = total <= w - m * 2,
      { height: tall } = giant('BOWLED', w);
    source.place(m, m);
    if (row) again.place(w - m - again.width, m);
    else again.place(m, m + 32);
    const nameY = m + (row ? 14 : 46) + Math.round(h * 0.26);
    // the letters sink into the bottom of the page
    const height = nameY + Math.round(tall * 0.94);
    // in the middle of the panel, unless the link on its left reaches that far
    const middle = Math.max(m + source.width + gap, Math.round((w - textWidth(this.by)) / 2));
    this.view = { byX: row ? middle : m, byY: row ? m : m + 16, w, height, nameY };
    this.rest.x = Math.round(w / 2);
    this.rest.y = Math.round(height * 0.38);
    return height;
  }

  draw(): void {
    const { byX, byY, w, height, nameY } = this.view;
    oled.fillRect(0, 0, w, height);
    for (const link of this.targets) link.draw(BLACK);
    write(this.by, byX, byY, Infinity, 1, BLACK);
    drawGiant('BOWLED', nameY, INVERSE);
  }
}
