import React from 'react';

// 訂閱 CSS media query（橫直切換、視窗縮放都會即時更新）
export function useMediaQuery(query: string): boolean {
  const get = () => (typeof window !== 'undefined' && 'matchMedia' in window ? window.matchMedia(query).matches : false);
  const [matches, setMatches] = React.useState(get);
  React.useEffect(() => {
    const mq = window.matchMedia(query);
    const onChange = () => setMatches(mq.matches);
    onChange();
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, [query]);
  return matches;
}

/** 平板／桌機寬版斷點：寬度 >= 900px（平板橫式 1180、iPad 直式 768 仍走手機版面） */
export const WIDE_QUERY = '(min-width: 900px)';
