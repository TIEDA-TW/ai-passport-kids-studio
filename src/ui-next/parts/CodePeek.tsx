import React from 'react';
import { ChevronDown, Code2, Package } from 'lucide-react';
import type { AssetOrigin, AssetUsageReport, SimErrorInfo } from '../../types/app';
import { t } from '../i18n/locale';
import type { StringKey } from '../i18n/strings';
import { cx } from '../tokens';

const ORIGIN_KEY: Record<AssetOrigin, StringKey> = {
  library: 'assets.origin.library',
  composer: 'assets.origin.composer',
  'ai-drawn': 'assets.origin.aiDrawn',
  fallback: 'assets.origin.fallback',
  'kid-drawing': 'assets.origin.kid',
};

// 進階層：「看看 AI 寫的程式」＋「這個作品用了哪些素材」收合區；孩子預設看不到，點開才顯示
export function CodePeek({
  code,
  error,
  assetUsage,
}: {
  code: string;
  error?: SimErrorInfo | null;
  assetUsage?: AssetUsageReport | null;
}) {
  const [open, setOpen] = React.useState(false);
  const panelId = React.useId();
  return (
    <section aria-label={t('advanced.label')} className="flex flex-col gap-2">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((v) => !v)}
        className="nx-flat mx-auto inline-flex min-h-12 items-center gap-1.5 rounded-[14px] px-3 text-base font-black text-nx-purple-deep underline underline-offset-4"
      >
        <Code2 size={18} strokeWidth={2.5} aria-hidden="true" />
        {t('advanced.toggle')}
        <ChevronDown size={18} strokeWidth={3} aria-hidden="true" className={cx('transition-transform', open && 'rotate-180')} />
      </button>
      {open && (
        <div id={panelId} className="flex flex-col gap-3">
          {assetUsage && <AssetUsagePanel report={assetUsage} />}
          <CodePanel code={code} error={error} />
        </div>
      )}
    </section>
  );
}

// 「這個作品用了哪些素材」：內建庫／角色組合器／AI 手繪／替代品／小朋友自己的畫
export function AssetUsagePanel({ report }: { report: AssetUsageReport }) {
  return (
    <div className="nx-in-tab flex flex-col gap-2 rounded-[20px] border-2 border-nx-edge bg-white p-3 shadow-nx-card">
      <p className="flex items-center gap-1.5 text-base font-black text-nx-ink">
        <Package size={18} strokeWidth={2.4} className="text-nx-green" aria-hidden="true" />
        {t('assets.title')}
      </p>
      <p className="text-sm font-bold text-nx-muted">{report.summary}</p>
      {report.items.length === 0 ? (
        <p className="text-sm font-bold text-nx-muted">{t('assets.none')}</p>
      ) : (
        <ul className="flex flex-col gap-1.5">
          {report.items.map((it) => (
            <li key={`${it.origin}-${it.key}`} className="flex flex-wrap items-center gap-2 rounded-xl bg-nx-tint px-3 py-2">
              <span className="min-w-0 flex-1 text-base font-black text-nx-ink">{it.name ?? it.key}</span>
              <span className="rounded-full bg-nx-violet px-2.5 py-0.5 text-sm font-black text-nx-purple-deep">{t(ORIGIN_KEY[it.origin])}</span>
              {it.note && <span className="basis-full text-sm font-bold text-nx-muted">{it.note}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// 程式碼面板（寬版「程式碼」分頁直接使用）
export function CodePanel({ code, error, id }: { code: string; error?: SimErrorInfo | null; id?: string }) {
  return (
    <div id={id} className="nx-in-tab flex flex-col gap-2 rounded-[20px] border-2 border-nx-edge bg-white p-3 shadow-nx-card">
      {error && (
        <div>
          <p className="mb-1 text-sm font-black text-nx-rose">{t('advanced.errorTitle')}</p>
          <pre className="max-h-32 overflow-auto whitespace-pre-wrap break-words rounded-xl bg-nx-ink p-2.5 font-mono text-sm leading-relaxed text-nx-panel">
            {error.rawTraceback}
          </pre>
        </div>
      )}
      <p className="text-sm font-black text-nx-ink">{t('advanced.codeTitle')}</p>
      <pre
        tabIndex={0}
        aria-label={t('advanced.codeTitle')}
        className="max-h-64 overflow-auto rounded-xl bg-nx-ink p-2.5 font-mono text-sm leading-relaxed text-nx-panel"
      >
        {code}
      </pre>
    </div>
  );
}
