// 注音排版：注音字體每個字約佔 1.5em 寬，直接套用會讓文字被擠成更多行。
// 做法：注音模式下，逐一量「一般繁體字體時」每個文字區塊的行數，再把注音字級一格一格縮小，
// 直到行數不超過原本（單行省略的區塊則直到不再被截斷）。字級最小只縮到 MIN_PX，
// 寧可字略小但整齊，也不換行；超過下限仍放不下的少數區塊才允許多一行（不裁切、不重疊）。
const MIN_PX = 12;
const STEP = 0.5;
const ATTR = 'data-zy-fit';

function leafTextElements(root: HTMLElement): HTMLElement[] {
  const out: HTMLElement[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => (n.nodeValue && n.nodeValue.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT),
  });
  const seen = new Set<HTMLElement>();
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const el = n.parentElement;
    if (!el || seen.has(el) || el.closest('pre, textarea, input, [data-zy-skip]')) continue;
    seen.add(el);
    out.push(el);
  }
  return out;
}

/** 這個元素的文字目前排成幾行（以文字節點的 client rect 的 top 去重） */
function countLines(el: HTMLElement): number {
  const range = document.createRange();
  range.selectNodeContents(el);
  const tops = new Set<number>();
  for (const r of Array.from(range.getClientRects())) {
    if (r.width > 0 && r.height > 0) tops.add(Math.round(r.top / 3));
  }
  return Math.max(1, tops.size);
}

/** 單行省略（nowrap + ellipsis）：用「是否被截斷」判斷；多行 line-clamp 仍以行數判斷（否則會被允許多換一行） */
function isClamped(el: HTMLElement): boolean {
  const cs = getComputedStyle(el);
  return cs.textOverflow === 'ellipsis' && cs.whiteSpace === 'nowrap';
}

function overflowed(el: HTMLElement): boolean {
  return el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1;
}

export function resetFit(root: HTMLElement) {
  root.querySelectorAll<HTMLElement>(`[${ATTR}]`).forEach((el) => {
    el.style.removeProperty('font-size');
    el.style.whiteSpace = '';
    el.style.overflow = '';
    el.style.textOverflow = '';
    el.removeAttribute(ATTR);
  });
}

/** 只在注音模式呼叫。回傳被縮小的元素數量（除錯用）。 */
export function fitZhuyin(root: HTMLElement): number {
  const html = document.documentElement;
  resetFit(root);
  const els = leafTextElements(root).filter((el) => el.offsetParent !== null || getComputedStyle(el).position === 'fixed');

  // 1) 暫時關掉注音，量原本的行數
  html.removeAttribute('data-zhuyin');
  const base = new Map<HTMLElement, number>();
  for (const el of els) base.set(el, isClamped(el) ? -1 : countLines(el));
  html.setAttribute('data-zhuyin', 'on');

  // 2) 注音模式下逐步縮小，直到行數回到原本
  let shrunk = 0;
  for (const el of els) {
    const want = base.get(el) ?? 1;
    const fits = () => (want === -1 ? !overflowed(el) : countLines(el) <= want);
    if (fits()) continue;
    let px = parseFloat(getComputedStyle(el).fontSize);
    while (px - STEP >= MIN_PX && !fits()) {
      px -= STEP;
      // 用 important：按鈕常帶 Tailwind 的 !text-*（!important），一般行內樣式蓋不過
      el.style.setProperty('font-size', `${px}px`, 'important');
    }
    // 縮到下限仍放不下：單行省略的區塊改成可換行（不裁切），一般區塊多一行也不重疊
    if (!fits() && want === -1) {
      el.style.whiteSpace = 'normal';
      el.style.overflow = 'visible';
      el.style.textOverflow = 'clip';
    }
    if (el.style.fontSize || el.style.whiteSpace) {
      el.setAttribute(ATTR, '1');
      shrunk++;
    }
  }
  return shrunk;
}
