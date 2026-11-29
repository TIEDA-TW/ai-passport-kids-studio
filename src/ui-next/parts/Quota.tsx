import React from 'react';
import { CheckCircle2, ImageUp, Moon, QrCode, ScanLine, Sparkles, TriangleAlert } from 'lucide-react';
import { GameButton } from '../ds/GameButton';
import { Glyph } from '../ds/Glyph';
import { Sheet } from '../ds/Dialog';
import { t } from '../i18n/locale';
import type { StringKey } from '../i18n/strings';
import { cx } from '../tokens';
import type { TeacherQrOutcome, TeacherQrReadiness } from '../types';

// ---------------------------------------------------------------------------
// 今天的魔法次數：膠囊（可點）、用完時的卡片、次數面板＋老師 QR 掃描（學生免解鎖）
// ---------------------------------------------------------------------------

/** 「今天還能施展 N 次魔法」膠囊；有 onClick 時是按鈕（打開次數面板） */
export function QuotaPill({ remaining, onClick, className }: { remaining: number; onClick?: () => void; className?: string }) {
  const out = remaining <= 0;
  const body = (
    <>
      <Sparkles size={18} strokeWidth={2.4} fill="currentColor" fillOpacity={0.3} className={out ? 'text-nx-rose' : 'text-nx-gold'} aria-hidden="true" />
      <span>{out ? t('quota.outTitle') : t('create.remaining', { n: remaining })}</span>
      {onClick && <QrCode size={18} strokeWidth={2.4} className="text-nx-purple" aria-hidden="true" />}
    </>
  );
  const cls = cx(
    'inline-flex min-h-12 shrink-0 items-center gap-1.5 rounded-full border-2 px-4 py-2 text-base font-black text-nx-ink',
    out ? 'border-nx-rose/40 bg-nx-coral' : 'border-transparent bg-nx-yellow',
    className
  );
  if (!onClick) return <span className={cls}>{body}</span>;
  return (
    <button type="button" data-quota-pill="" onClick={onClick} className={cx('nx-flat', cls)}>
      {body}
    </button>
  );
}

/** 額度用完時的卡片：主要按鈕「掃描老師的 QR 碼」＋「明天再來」說明 */
export function OutOfMagicCard({ onScan, className }: { onScan?: () => void; className?: string }) {
  return (
    <section
      role="status"
      aria-labelledby="out-of-magic"
      className={cx('flex flex-col gap-2.5 rounded-3xl border-2 border-nx-rose/30 bg-nx-coral p-4 text-nx-ink', className)}
    >
      <div className="flex items-center gap-3">
        <Glyph icon={Moon} hue="purple" size={28} tile tileSize={52} className="!bg-white" />
        <h2 id="out-of-magic" className="nx-title flex-1 text-xl font-black leading-snug">
          {t('quota.outTitle')}
        </h2>
      </div>
      <p className="text-base font-bold leading-normal">{t('quota.outBody')}</p>
      {onScan && (
        <GameButton tone="purple" size="lg" fullWidth onClick={onScan}>
          <ScanLine size={24} strokeWidth={2.5} aria-hidden="true" />
          {t('quota.scan')}
        </GameButton>
      )}
      <p className="text-sm font-bold text-nx-muted">{t('quota.tomorrow')}</p>
    </section>
  );
}

const FAIL_KEY: Record<string, StringKey> = {
  expired: 'quota.fail.expired',
  used: 'quota.fail.used',
  'bad-signature': 'quota.fail.bad',
  'not-app-qr': 'quota.fail.notQr',
  'settings-qr': 'quota.fail.settings',
  version: 'quota.fail.version',
  locked: 'quota.fail.locked',
  'no-pin': 'quota.fail.noPin',
  'needs-unlock': 'quota.fail.needsUnlock',
  'weak-pin': 'quota.fail.weakPin',
  'unsafe-config': 'quota.fail.unsafe',
  'no-code': 'quota.fail.noCode',
};

export function failText(reason: string, retryAfterMs?: number): string {
  return t(FAIL_KEY[reason] ?? 'quota.fail.notQr', { n: Math.max(1, Math.ceil((retryAfterMs ?? 0) / 1000)) });
}

type Phase =
  | { kind: 'info' }
  | { kind: 'checking' }
  | { kind: 'blocked'; reason: string }
  | { kind: 'scan'; camera: 'starting' | 'on' | 'off' }
  | { kind: 'reading' }
  | { kind: 'ok'; remaining: number; config: boolean }
  | { kind: 'fail'; reason: string; retryAfterMs?: number };

const READER_ID = 'nx-teacher-qr-reader';
const FILE_READER_ID = 'nx-teacher-qr-file';

type Scanner = { start: (...a: unknown[]) => Promise<unknown>; stop: () => Promise<void>; clear: () => void; scanFile: (f: File, show: boolean) => Promise<string> };

/**
 * 次數面板：顯示剩餘次數；學生可直接「掃描老師的 QR 碼」（不需要家長解鎖）。
 * 相機打不開時改用「從相片選擇 QR 圖片」。startScan = 打開時直接進入掃描。
 */
export function QuotaSheet({
  open,
  onClose,
  remaining,
  startScan,
  onCheck,
  onRedeem,
}: {
  open: boolean;
  onClose: () => void;
  remaining: number;
  startScan?: boolean;
  onCheck?: () => Promise<TeacherQrReadiness>;
  onRedeem?: (raw: string) => Promise<TeacherQrOutcome>;
}) {
  const [phase, setPhase] = React.useState<Phase>({ kind: 'info' });
  const scannerRef = React.useRef<Scanner | null>(null);
  const handledRef = React.useRef(false);
  const fileRef = React.useRef<HTMLInputElement | null>(null);
  const onRedeemRef = React.useRef(onRedeem);
  onRedeemRef.current = onRedeem;

  const stopCamera = React.useCallback(async () => {
    const s = scannerRef.current;
    scannerRef.current = null;
    if (!s) return;
    try {
      await s.stop();
    } catch {
      /* 已經停了 */
    }
    try {
      s.clear();
    } catch {
      /* 忽略 */
    }
  }, []);

  const redeem = React.useCallback(
    async (raw: string) => {
      setPhase({ kind: 'reading' });
      const r = await onRedeemRef.current!(raw);
      if (r.ok) setPhase({ kind: 'ok', remaining: r.remaining, config: r.applied.config });
      else setPhase({ kind: 'fail', reason: r.reason, retryAfterMs: r.retryAfterMs });
    },
    []
  );

  const beginScan = React.useCallback(async () => {
    if (!onRedeem) return;
    setPhase({ kind: 'checking' });
    const ready = onCheck ? await onCheck() : 'ready';
    if (ready !== 'ready') {
      setPhase({ kind: 'blocked', reason: ready });
      return;
    }
    handledRef.current = false;
    setPhase({ kind: 'scan', camera: 'starting' });
  }, [onCheck, onRedeem]);

  // 打開／關閉
  React.useEffect(() => {
    if (open) {
      if (startScan) void beginScan();
      else setPhase({ kind: 'info' });
    } else {
      void stopCamera();
      setPhase({ kind: 'info' });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // 掃描中：啟動相機（每一格畫面都可能回呼，只處理第一次）
  const scanning = phase.kind === 'scan';
  React.useEffect(() => {
    if (!scanning) return;
    let cancelled = false;
    const hasCamera = typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia;
    if (!hasCamera) {
      setPhase({ kind: 'scan', camera: 'off' });
      return;
    }
    void import('html5-qrcode')
      .then(async ({ Html5Qrcode }) => {
        if (cancelled) return;
        const qr = new Html5Qrcode(READER_ID) as unknown as Scanner;
        scannerRef.current = qr;
        try {
          await qr.start(
            { facingMode: 'environment' },
            { fps: 8, qrbox: { width: 200, height: 200 } },
            (decoded: string) => {
              if (handledRef.current) return;
              handledRef.current = true;
              void stopCamera().then(() => redeem(decoded));
            },
            () => {}
          );
          if (!cancelled) setPhase((p) => (p.kind === 'scan' ? { kind: 'scan', camera: 'on' } : p));
        } catch {
          scannerRef.current = null;
          if (!cancelled) setPhase((p) => (p.kind === 'scan' ? { kind: 'scan', camera: 'off' } : p));
        }
      })
      .catch(() => {
        if (!cancelled) setPhase((p) => (p.kind === 'scan' ? { kind: 'scan', camera: 'off' } : p));
      });
    return () => {
      cancelled = true;
      void stopCamera();
    };
  }, [scanning, stopCamera, redeem]);

  // 退路：從相片選擇 QR 圖片
  const onFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    handledRef.current = true;
    await stopCamera();
    setPhase({ kind: 'reading' });
    let text: string | null = null;
    try {
      const { Html5Qrcode } = await import('html5-qrcode');
      const reader = new Html5Qrcode(FILE_READER_ID) as unknown as Scanner;
      text = await reader.scanFile(file, false);
      try {
        reader.clear();
      } catch {
        /* 忽略 */
      }
    } catch {
      text = null;
    }
    if (!text) {
      setPhase({ kind: 'fail', reason: 'no-code' });
      return;
    }
    await redeem(text);
  };

  const pickPhoto = () => fileRef.current?.click();
  const canScan = !!onRedeem;
  const out = remaining <= 0;

  return (
    <Sheet open={open} title={t('quota.title')} onClose={onClose}>
      {/* 讀相片用的隱藏節點（html5-qrcode 需要一個掛在畫面上的元素） */}
      <div id={FILE_READER_ID} className="hidden" aria-hidden="true" />
      <input ref={fileRef} type="file" accept="image/*" className="hidden" data-teacher-qr-file="" onChange={(e) => void onFile(e)} tabIndex={-1} aria-hidden="true" />

      {phase.kind === 'info' && (
        <>
          {out ? (
            <OutOfMagicCard onScan={canScan ? () => void beginScan() : undefined} />
          ) : (
            <>
              <div className="flex items-center gap-3 rounded-3xl bg-nx-yellow p-4">
                <Glyph icon={Sparkles} hue="gold" size={30} tile tileSize={56} className="!bg-white" />
                <p className="nx-title flex-1 text-xl font-black leading-snug text-nx-ink">{t('quota.left', { n: remaining })}</p>
              </div>
              {canScan && (
                <GameButton tone="purple" size="lg" fullWidth onClick={() => void beginScan()}>
                  <ScanLine size={24} strokeWidth={2.5} aria-hidden="true" />
                  {t('quota.scan')}
                </GameButton>
              )}
              <p className="text-sm font-bold text-nx-muted">{t('quota.tomorrow')}</p>
            </>
          )}
        </>
      )}

      {(phase.kind === 'checking' || phase.kind === 'reading') && (
        <p role="status" className="py-6 text-center text-lg font-black text-nx-ink">
          {t('quota.reading')}
        </p>
      )}

      {phase.kind === 'blocked' && (
        <ResultBox tone="warn" text={failText(phase.reason)}>
          <GameButton tone="white" size="md" fullWidth onClick={onClose}>
            {t('quota.done')}
          </GameButton>
        </ResultBox>
      )}

      {phase.kind === 'scan' && (
        <>
          <p className="text-base font-black leading-snug text-nx-ink">{t('quota.scanGuide')}</p>
          <div className="relative mx-auto w-full max-w-[280px]">
            <div
              id={READER_ID}
              className={cx('nx-qr-reader overflow-hidden rounded-2xl bg-nx-ink', phase.camera === 'off' ? 'hidden' : 'min-h-[200px]')}
            />
            {phase.camera === 'starting' && (
              <p className="absolute inset-0 flex items-center justify-center text-base font-black text-white">{t('quota.reading')}</p>
            )}
          </div>
          {phase.camera === 'off' && (
            <p role="status" className="rounded-2xl bg-nx-orange p-3 text-base font-bold text-nx-ink">
              {t('quota.noCamera')}
            </p>
          )}
          <GameButton tone={phase.camera === 'off' ? 'purple' : 'white'} size="lg" fullWidth onClick={pickPhoto}>
            <ImageUp size={24} strokeWidth={2.4} aria-hidden="true" />
            {t('quota.fromPhoto')}
          </GameButton>
        </>
      )}

      {phase.kind === 'ok' && (
        <ResultBox tone="ok" text={t('quota.ok', { n: phase.remaining })} extra={phase.config ? t('quota.okConfig') : undefined}>
          <GameButton tone="grad" size="lg" fullWidth onClick={onClose}>
            {t('quota.done')}
          </GameButton>
        </ResultBox>
      )}

      {phase.kind === 'fail' && (
        <ResultBox tone="warn" text={failText(phase.reason, phase.retryAfterMs)}>
          <GameButton tone="purple" size="lg" fullWidth onClick={() => void beginScan()}>
            <ScanLine size={24} strokeWidth={2.5} aria-hidden="true" />
            {t('quota.retry')}
          </GameButton>
          <GameButton tone="white" size="md" fullWidth onClick={onClose}>
            {t('quota.done')}
          </GameButton>
        </ResultBox>
      )}
    </Sheet>
  );
}

function ResultBox({ tone, text, extra, children }: { tone: 'ok' | 'warn'; text: string; extra?: string; children?: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-3">
      <div
        role={tone === 'ok' ? 'status' : 'alert'}
        data-qr-result={tone}
        className={cx('flex items-start gap-3 rounded-3xl p-4 text-nx-ink', tone === 'ok' ? 'bg-nx-mint' : 'bg-nx-orange')}
      >
        <Glyph icon={tone === 'ok' ? CheckCircle2 : TriangleAlert} hue={tone === 'ok' ? 'green' : 'ember'} size={28} tile tileSize={52} className="!bg-white" />
        <div className="min-w-0 flex-1">
          <p className="text-lg font-black leading-snug">{text}</p>
          {extra && <p className="mt-1 text-base font-bold">{extra}</p>}
        </div>
      </div>
      {children}
    </div>
  );
}
