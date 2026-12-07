/**
 * Base stylesheet. It lives in a cascade layer, so any unlayered author rule wins.
 * All metrics are multiples of --bowled-px (one OLED pixel), which keeps layout on the lattice.
 *
 * There is no hue, so hierarchy is light: --bowled-bright (full) for what matters, --bowled-ink
 * for reading, --bowled-dim for the rest, --bowled-line for structure. States that would be a
 * colour elsewhere (invalid, disabled) are told by the shape of their border.
 *
 * Native text is hidden with -webkit-text-fill-color (never `color`), so `color` stays
 * meaningful for authors, for the painter and for assistive tech. Hiding only applies on
 * screen and outside forced-colors: print and high contrast get the real DOM text.
 */
/** Elements set in the monospace face; the display preloads that face when the page has any. */
export const MONO = 'code,kbd,samp,pre,.bowled-mono';

const prop = (name: string, syntax: string, initial: string) =>
  `@property --bowled-${name}{syntax:'${syntax}';inherits:false;initial-value:${initial}}`;

export const css =
  ['bg', 'border', 'outline', 'rule'].map((n) => prop(n, '<color>', 'transparent')).join('') +
  prop('radius', '<integer>', '0') +
  prop('dash', '<integer>', '0') +
  prop('shade', '<number>', '0') +
  "@font-face{font-family:'Bowled Fallback';size-adjust:140%;src:local('Segoe UI'),local('Helvetica Neue'),local('Noto Sans'),local('DejaVu Sans'),local('Roboto')}" +
  "@font-face{font-family:'Bowled CJK';size-adjust:150%;unicode-range:U+2E80-9FFF,U+AC00-D7AF,U+F900-FAFF,U+FF00-FFEF;src:local('Yu Gothic'),local('Meiryo'),local('Hiragino Sans'),local('Noto Sans CJK JP'),local('Microsoft YaHei'),local('PingFang SC')}" +
  '@layer bowled{' +
  ':root{--bowled-px:1px;--bowled-ink:#d0d0d0;--bowled-bright:#fff;--bowled-dim:#8e8e8e;--bowled-line:#545454;--bowled-off:#0e0e0e}' +
  'body.bowled-on{margin:0;min-height:100vh}' +
  // the page scrollbar belongs to the root element, which nothing set on body reaches
  ':root:has(>body.bowled-on){color-scheme:dark}' +
  // Chrome ignores ::-webkit-scrollbar wherever the standard properties are set, so each engine gets only one of the two
  '@supports not selector(::-webkit-scrollbar){:root:has(>body.bowled-on),.bowled-on{scrollbar-color:#555 #000;scrollbar-width:thin}}' +
  // touch screens keep their overlay scrollbars
  '@media screen and (pointer:fine) and (forced-colors:none){' +
  ':root:has(>body.bowled-on)::-webkit-scrollbar,.bowled-on::-webkit-scrollbar,.bowled-on ::-webkit-scrollbar{width:calc(var(--bowled-px)*4);height:calc(var(--bowled-px)*4);background:#000}' +
  ':root:has(>body.bowled-on)::-webkit-scrollbar-thumb,.bowled-on::-webkit-scrollbar-thumb,.bowled-on ::-webkit-scrollbar-thumb{background:var(--bowled-line) padding-box;border:var(--bowled-px) solid #0000;min-height:calc(var(--bowled-px)*8);min-width:calc(var(--bowled-px)*8)}' +
  ':root:has(>body.bowled-on)::-webkit-scrollbar-thumb:hover,.bowled-on::-webkit-scrollbar-thumb:hover,.bowled-on ::-webkit-scrollbar-thumb:hover{background-color:var(--bowled-ink)}}' +
  '.bowled-canvas{position:fixed;left:0;top:0;z-index:-1;pointer-events:none;display:block}' +
  '.bowled-el{display:inline-block;vertical-align:middle;width:calc(var(--bowled-px)*var(--bowled-cols,16));height:calc(var(--bowled-px)*var(--bowled-rows,16));max-width:100%;contain:strict;&[hidden]{display:none}}' +
  '@media print{.bowled-canvas{display:none}.bowled-on,.bowled-on *{color:#000!important;-webkit-text-fill-color:#000!important;background:none!important}}' +
  '@media (forced-colors:active){.bowled-canvas{display:none}}' +
  '.bowled-on{' +
  '--u:var(--bowled-px);position:relative;isolation:isolate;background:#000;color:var(--bowled-ink);color-scheme:dark;accent-color:#fff;-webkit-tap-highlight-color:transparent;' +
  "font:400 calc(var(--u)*8)/1.5 'Bowled Mono',monospace;letter-spacing:0;" +
  'overflow-wrap:break-word;text-rendering:geometricPrecision;font-kerning:none;font-variant-ligatures:none;' +
  '-webkit-text-size-adjust:none;text-size-adjust:none;' +
  '&:not(body){overflow:clip;&>.bowled-canvas{position:absolute}}' +
  '@media screen and (forced-colors:none){' +
  '&,& :where(button,input,select,textarea,summary,a,code,kbd,pre,li),& ::placeholder{-webkit-text-fill-color:transparent}' +
  // with a text decoration, Chrome paints selected text again in the highlight's own colour
  '& ::selection{background:transparent;color:transparent;-webkit-text-fill-color:transparent;text-decoration-color:transparent;text-shadow:none}' +
  '& *{text-decoration-color:transparent}' +
  '& :where(img,video,canvas:not(.bowled-canvas),svg){-webkit-mask:linear-gradient(#0000,#0000);mask:linear-gradient(#0000,#0000)}' +
  '& [data-bowled-tainted]{-webkit-mask:conic-gradient(at 90% 90%,#000 75%,#0000 0) 0 0/var(--u) var(--u);mask:conic-gradient(at 90% 90%,#000 75%,#0000 0) 0 0/var(--u) var(--u)}' +
  '& [data-bowled-ignore],& [data-bowled-ignore] *,& :where(input:is([type=date],[type=time],[type=datetime-local],[type=month],[type=week],[type=file],[type=color])),& option{-webkit-text-fill-color:currentcolor}' +
  '& [data-bowled-ignore] :is(img,video,canvas,svg){-webkit-mask:none;mask:none}' +
  '& :is([data-bowled-ignore],[data-bowled-tainted],input:is([type=date],[type=time],[type=datetime-local],[type=month],[type=week],[type=file],[type=color])){filter:grayscale(1)}' +
  '& :where(input,textarea){caret-color:transparent}' +
  '& :where(input:is([type=email],[type=number])){caret-color:#fff;&::selection{background:rgba(255,255,255,.35)}}' +
  '& :focus,& :focus-visible{outline:none}' +
  '& :focus-visible{--bowled-outline:var(--bowled-bright)}' +
  '& :is(input:not([type=checkbox],[type=radio],[type=range],[type=button],[type=submit],[type=reset]),select,textarea):focus-visible{--bowled-outline:transparent}' +
  '& input:-webkit-autofill{-webkit-background-clip:text}' +
  '& ::spelling-error,& ::grammar-error{text-decoration:underline dotted #fff}}' +
  '& :where(h1,h2,h3,h4,p,ul,ol,dl,pre,figure,blockquote,table,fieldset){margin:0 0 calc(var(--u)*8)}' +
  '& :where(h1,h2,h3,h4,h5,h6,small){font-size:calc(var(--u)*8);font-weight:400}' +
  '& :where(h1,.bowled-x3){font-size:calc(var(--u)*24)}' +
  '& :where(h2,.bowled-x2){font-size:calc(var(--u)*16)}' +
  '& :where(h1,h2,th,strong,b,.bowled-x3,.bowled-x4,.bowled-x6){font-weight:700}' +
  '& :where(h1,h2,h3,h4,th,strong,b,summary,.bowled-bright){color:var(--bowled-bright)}' +
  '& :where(small,figcaption,.bowled-dim){color:var(--bowled-dim)}' +
  '& :where(.bowled-x1){font-size:calc(var(--u)*8)}' +
  '& :where(.bowled-x4){font-size:calc(var(--u)*32)}' +
  '& :where(.bowled-x6){font-size:calc(var(--u)*48)}' +
  `& :where(${MONO}){font-family:'Bowled Mono','Bowled CJK','Bowled Fallback',monospace;font-size:inherit}` +
  '& :where(a){color:var(--bowled-bright);text-decoration:underline;&:hover{--bowled-bg:#383838;--bowled-shade:-.8}}' +
  '& :where(ul,ol){padding-left:calc(var(--u)*16)}' +
  '& :where(li)::marker{color:transparent}' +
  '& :where(hr){border:0;height:var(--u);margin:calc(var(--u)*8) 0;--bowled-rule:var(--bowled-line);--bowled-dash:1}' +
  '& :where(blockquote){padding-left:calc(var(--u)*8)}' +
  '& :where(table){border-collapse:collapse;width:100%}' +
  '& :where(th,td){text-align:left;padding:calc(var(--u)*3) calc(var(--u)*6) calc(var(--u)*3) 0}' +
  '& :where(tr){--bowled-rule:var(--bowled-line);--bowled-dash:1}' +
  '& :where(thead tr){--bowled-dash:0}' +
  '& :where(kbd,.bowled-badge){--bowled-border:currentcolor;--bowled-radius:5;padding:calc(var(--u)*2) calc(var(--u)*4);display:inline-flex;align-items:center;justify-content:center;text-align:center}' +
  '& :where(.bowled-panel){--bowled-bg:#1e1e1e;--bowled-shade:1;--bowled-radius:4;padding:calc(var(--u)*6);display:block}' +
  '& :where(.bowled-row){display:flex;flex-wrap:wrap;align-items:center;gap:calc(var(--u)*5)}' +
  '& :where(.bowled-stack){display:flex;flex-direction:column;gap:calc(var(--u)*5)}' +
  '& :where(.bowled-field){display:flex;align-items:center;gap:calc(var(--u)*4);&>span{min-width:0;overflow-wrap:anywhere}}' +
  '@media screen and (forced-colors:none){' +
  '& :where(button,input,select,textarea,progress,meter){appearance:none;-webkit-appearance:none;box-sizing:border-box;margin:0;border:0;border-radius:0;background:none;font:inherit;letter-spacing:inherit;color:inherit}' +
  '& :where(button,.bowled-btn,input:is([type=submit],[type=reset],[type=button])){--tone:var(--bowled-ink);color:var(--tone);--bowled-border:var(--tone);--bowled-radius:2;display:inline-flex;align-items:center;justify-content:center;padding:calc(var(--u)*2) calc(var(--u)*6) calc(var(--u)*3) calc(var(--u)*7);text-align:center;text-decoration:none;cursor:pointer;user-select:none;-webkit-user-select:none;transition:--bowled-bg .14s,color .14s;&:where(:hover){--bowled-bg:color-mix(in srgb,var(--tone) 38%,#000);--bowled-shade:-.85;color:var(--bowled-bright)}}' +
  '& :where(button,.bowled-btn,input).bowled-bright{--tone:var(--bowled-bright)}' +
  '& :where(button,.bowled-btn){&.bowled-solid{--bowled-bg:var(--tone);--bowled-shade:.25;color:#000;&:hover{--bowled-bg:var(--bowled-bright);--bowled-shade:.1}}&.bowled-ghost{--bowled-border:transparent}&:is(:active,[aria-pressed=true],[aria-selected=true]){--bowled-bg:var(--bowled-bright);--bowled-shade:-.3;color:#000}}' +
  '& :where(button,input,select,textarea,.bowled-btn):is(:disabled,[aria-disabled=true]){opacity:.35;--bowled-dash:1;cursor:not-allowed}' +
  '& :where(input,select,textarea){--bowled-border:var(--bowled-dim);--bowled-radius:2;width:calc(var(--u)*120);max-width:100%;padding:calc(var(--u)*3) calc(var(--u)*5) calc(var(--u)*2);transition:--bowled-border .14s;&:hover{--bowled-border:var(--bowled-ink)}&:focus{--bowled-border:var(--bowled-bright);--bowled-bg:#202020;--bowled-shade:-1}&:user-invalid{--bowled-border:var(--bowled-bright);--bowled-dash:2}}' +
  '& :where(input):is([type=submit],[type=reset],[type=button],[type=checkbox],[type=radio],[type=range]){width:auto}' +
  '& :where(input[type=checkbox],input[type=radio]){flex:none;padding:0;cursor:pointer;height:calc(var(--u)*9);vertical-align:calc(var(--u)*-1)}' +
  '& input:is([type=checkbox],[type=radio]){--bowled-border:transparent;--bowled-bg:transparent;width:calc(var(--u)*9);&:checked{color:var(--bowled-bright)}}' +
  '& input[role=switch]{width:calc(var(--u)*17)}' +
  '& input[type=range]{--bowled-border:transparent;--bowled-bg:transparent;width:calc(var(--u)*100);height:calc(var(--u)*7);padding:0;cursor:pointer;color:var(--bowled-bright);touch-action:pan-y}' +
  '& ::-webkit-slider-runnable-track{background:none;height:100%}' +
  '& ::-webkit-slider-thumb{appearance:none;-webkit-appearance:none;width:calc(var(--u)*5);height:calc(var(--u)*7);background:none;border:0}' +
  '& ::-moz-range-track,& ::-webkit-resizer,& ::backdrop{background:none}' +
  '& ::-moz-range-thumb{width:calc(var(--u)*5);height:calc(var(--u)*7);background:none;border:0}' +
  '& ::-webkit-inner-spin-button,& ::-webkit-search-cancel-button,& ::-webkit-search-decoration{-webkit-appearance:none;display:none}' +
  '& input[type=number]{-moz-appearance:textfield}' +
  '& :where(textarea){min-height:calc(var(--u)*38);resize:vertical;display:block}' +
  '& :where(select){padding-right:calc(var(--u)*15);cursor:pointer}' +
  "& option{background:#000;color:#d0d0d0;font:calc(var(--u)*8)/1.5 'Bowled Mono',monospace}" +
  '@supports (appearance:base-select){' +
  '& :where(select:not([multiple],[size])),& ::picker(select){appearance:base-select}' +
  '& ::picker-icon,& option::checkmark{display:none}' +
  '& ::picker(select){margin-top:var(--u);padding:0;border:var(--u) dotted #8e8e8e;background:#000;color:#d0d0d0;filter:grayscale(1)}' +
  '& option{padding:calc(var(--u)*2) calc(var(--u)*5);min-block-size:0;outline:0;&:checked{color:#fff;font-weight:700}&:is(:hover,:focus-visible){background:#fff;color:#000}}}' +
  '& :where(progress,meter){display:inline-block;width:calc(var(--u)*100);height:calc(var(--u)*7);color:var(--bowled-bright);vertical-align:middle;overflow:hidden}' +
  '& :is(progress,meter,input[type=range]){max-width:100%}' +
  '& :is(progress,meter)::-webkit-progress-inner-element,& meter::-webkit-meter-inner-element{opacity:0}' +
  '& progress::-webkit-progress-bar,& progress::-webkit-progress-value,& progress::-moz-progress-bar,& meter::-moz-meter-bar{background:none}' +
  '& :where(summary){cursor:pointer;list-style:none;padding-left:calc(var(--u)*10)}' +
  '& summary::-webkit-details-marker{display:none}' +
  '& :where(fieldset){--bowled-radius:3;border:0;padding:calc(var(--u)*6);min-width:0}' +
  '& :where([popover]){--bowled-bg:#000;--bowled-border:var(--bowled-ink);--bowled-radius:4;border:0;background:none;color:inherit;padding:calc(var(--u)*8);max-width:min(90vw,calc(var(--u)*220))}}' +
  '& :where(img,video){max-width:100%}}}';

let sheet: CSSStyleSheet | undefined;

/** Checks whether the `@layer bowled` stylesheet is already loaded in the document. */
function hasBowledLayer(): boolean {
  const lists: Iterable<CSSStyleSheet>[] = [document.adoptedStyleSheets ?? [], document.styleSheets ?? []];
  for (const list of lists) {
    for (const s of list) {
      try {
        for (const r of s.cssRules) if ('name' in r && (r as CSSLayerBlockRule).name === 'bowled') return true;
      } catch {
        // cross-origin stylesheet: skip
      }
    }
  }
  return false;
}

/** Adopts the stylesheet (CSP friendly, no <style> element), skipping if already present. */
export function injectStyles(): void {
  if (sheet && document.adoptedStyleSheets.includes(sheet)) return;
  if (hasBowledLayer()) return;
  sheet ??= new CSSStyleSheet();
  sheet.replaceSync(css);
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
}
