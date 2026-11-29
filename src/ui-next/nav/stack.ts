import React from 'react';

// ---- 畫面與分頁 ----
export type ScreenId =
  | 'home'
  | 'create'
  | 'createNew'
  | 'pickProject'
  | 'vibe'
  | 'spec'
  | 'generating'
  | 'play'
  | 'backpack'
  | 'music'
  | 'recorder';

export type TabId = 'home' | 'create' | 'play' | 'backpack';

export const TAB_ORDER: TabId[] = ['home', 'create', 'play', 'backpack'];

/** 每個畫面屬於哪個主選單項目（用來高亮底部／側邊選單） */
export function tabOf(id: ScreenId): TabId {
  switch (id) {
    case 'home':
      return 'home';
    case 'create':
    case 'createNew':
    case 'pickProject':
    case 'vibe':
    case 'spec':
    case 'generating':
      return 'create';
    case 'play':
      return 'play';
    case 'backpack':
    case 'music':
    case 'recorder':
      return 'backpack';
  }
}

export interface StackEntry {
  id: ScreenId;
  /** 每次 push 遞增，用來當 React key 觸發過場動畫 */
  key: number;
  /** 畫面參數（例如音樂工坊要編輯哪一首；undefined = 新增） */
  param?: string;
}

export type NavDirection = 'push' | 'pop' | 'tab';

export interface StackState {
  entries: StackEntry[];
  dir: NavDirection;
  seq: number;
}

export type StackAction =
  | { type: 'push'; id: ScreenId; param?: string }
  | { type: 'pop' }
  | { type: 'replace'; id: ScreenId }
  | { type: 'tab'; id: ScreenId }
  /** 生成完成：移除尾端的 vibe／spec／generating，確保最上層是 play（不讓「再改一下」越疊越深） */
  | { type: 'settle'; id: ScreenId };

// 創作流程中的過渡畫面：生成完成後全部收掉，落在試玩（返回不會回到選擇畫面）
const TRANSIENT: ScreenId[] = ['createNew', 'pickProject', 'vibe', 'spec', 'generating'];

export function initialStack(root: ScreenId = 'home', extra: ScreenId[] = []): StackState {
  const ids = [root, ...extra];
  return { entries: ids.map((id, i) => ({ id, key: i })), dir: 'tab', seq: ids.length };
}

// 畫面堆疊 reducer（純函式，方便測試）
export function stackReducer(state: StackState, action: StackAction): StackState {
  const { entries, seq } = state;
  const top = entries[entries.length - 1];
  switch (action.type) {
    case 'push':
      if (top.id === action.id && top.param === action.param) return state;
      return { entries: [...entries, { id: action.id, key: seq, param: action.param }], dir: 'push', seq: seq + 1 };
    case 'pop':
      if (entries.length <= 1) return state;
      return { ...state, entries: entries.slice(0, -1), dir: 'pop' };
    case 'replace':
      return { entries: [...entries.slice(0, -1), { id: action.id, key: seq }], dir: 'push', seq: seq + 1 };
    case 'tab':
      return { entries: [{ id: action.id, key: seq }], dir: 'tab', seq: seq + 1 };
    case 'settle': {
      let e = entries.slice();
      while (e.length > 1 && TRANSIENT.includes(e[e.length - 1].id)) e.pop();
      if (e[e.length - 1].id === action.id) return { entries: e, dir: 'pop', seq };
      // 堆疊裡已有同一畫面（例如從試玩進「再改一下」）：回到它，不再多疊一層
      const idx = e.map((x) => x.id).lastIndexOf(action.id);
      if (idx >= 0) e = e.slice(0, idx + 1);
      else e.push({ id: action.id, key: seq });
      return { entries: e, dir: 'push', seq: seq + 1 };
    }
  }
}

export interface ScreenStack {
  entries: StackEntry[];
  top: StackEntry;
  dir: NavDirection;
  canGoBack: boolean;
  push: (id: ScreenId, param?: string) => void;
  pop: () => void;
  replace: (id: ScreenId) => void;
  settle: (id: ScreenId) => void;
  /** 切換主選單：清空堆疊並回到該分頁的根畫面 */
  selectTab: (tab: TabId) => void;
}

interface GuardState {
  nxGuard?: boolean;
}

// 畫面堆疊 hook。與瀏覽器 history 的同步採「單一守衛」做法：
// 堆疊超過一層時，history 只多放一個守衛項目；按返回（Android 返回鍵／手勢）→ popstate → 彈掉一層，
// 若還有上一層就重新放守衛。這樣畫面堆疊怎麼變（replace／settle／tab）都不會和 history 長度脫鉤，
// 重新整理後殘留的舊守衛也會在啟動時被清掉。
export function useScreenStack(initial: StackState): ScreenStack {
  const [state, dispatch] = React.useReducer(stackReducer, initial);
  const lenRef = React.useRef(state.entries.length);
  lenRef.current = state.entries.length;
  const guardRef = React.useRef(false);
  const ignoreRef = React.useRef(false);

  const arm = React.useCallback(() => {
    if (guardRef.current) return;
    try {
      window.history.pushState({ nxGuard: true } satisfies GuardState, '');
      guardRef.current = true;
    } catch {
      /* 忽略 */
    }
  }, []);

  React.useEffect(() => {
    // 啟動正規化：頁面重載後 history.state 可能還帶著舊守衛
    try {
      if ((window.history.state as GuardState | null)?.nxGuard) window.history.replaceState(null, '');
    } catch {
      /* 忽略 */
    }
    if (lenRef.current > 1) arm();
    const onPop = (e: PopStateEvent) => {
      if (ignoreRef.current) {
        ignoreRef.current = false;
        return;
      }
      const st = e.state as GuardState | null;
      if (!guardRef.current) {
        // 沒有守衛卻落在舊守衛項目上：跳過它
        if (st?.nxGuard) window.history.back();
        return;
      }
      guardRef.current = false;
      dispatch({ type: 'pop' });
      if (lenRef.current - 1 > 1) arm();
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [arm]);

  // 堆疊長度回到 1 但守衛還在（例如 settle／tab）：把守衛收掉
  React.useEffect(() => {
    if (state.entries.length > 1) arm();
    else if (guardRef.current) {
      guardRef.current = false;
      ignoreRef.current = true;
      try {
        window.history.back();
      } catch {
        ignoreRef.current = false;
      }
    }
  }, [state.entries.length, arm]);

  const push = React.useCallback((id: ScreenId, param?: string) => dispatch({ type: 'push', id, param }), []);
  const pop = React.useCallback(() => {
    if (guardRef.current) window.history.back(); // popstate 會彈掉一層
    else dispatch({ type: 'pop' });
  }, []);
  const replace = React.useCallback((id: ScreenId) => dispatch({ type: 'replace', id }), []);
  const settle = React.useCallback((id: ScreenId) => dispatch({ type: 'settle', id }), []);
  const selectTab = React.useCallback((tab: TabId) => dispatch({ type: 'tab', id: tab }), []);

  const top = state.entries[state.entries.length - 1];
  return {
    entries: state.entries,
    top,
    dir: state.dir,
    canGoBack: state.entries.length > 1,
    push,
    pop,
    replace,
    settle,
    selectTab,
  };
}
