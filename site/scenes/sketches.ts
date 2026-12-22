/** Examples for a screen of 128 × 64. Lines are short enough for a phone. */
export const sketches: Record<string, string> = {
  Tunnel: `oled.loop((time) => {
  const t = time / 1000;
  for (let y=0; y<64; y++)
    for (let x=0; x<128; x++)
      oled.drawPixel(x, y,
        tunnel(x-64, y-32, t));
  oled.display();
});

function tunnel(x, y, t) {
  const r = Math.hypot(x,y);
  const a = Math.atan2(y,x);
  const u = 300 / r + t * 8;
  const v = a*8/Math.PI + t;
  const on = (u&2) ^ (v&2);
  return gray(on ? r*5 : 0);
}`,
};
