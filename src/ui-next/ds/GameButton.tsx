import React from 'react';
import { cx, haptic, toneClass, type NxTone } from '../tokens';

export type GameButtonSize = 'sm' | 'md' | 'lg' | 'xl';
export type GameButtonShape = 'rect' | 'round';

const sizeClass: Record<GameButtonSize, string> = {
  sm: 'min-h-12 px-3.5 text-[15px] rounded-[14px] gap-1.5',
  md: 'min-h-14 px-4 text-[17px] rounded-2xl gap-2',
  lg: 'min-h-16 px-5 text-[20px] rounded-[22px] gap-2',
  xl: 'min-h-[68px] px-6 text-[24px] rounded-full gap-2.5',
};
const roundSize: Record<GameButtonSize, string> = {
  sm: 'w-12 h-12 text-[16px]',
  md: 'w-14 h-14 text-[18px]',
  lg: 'w-[76px] h-[76px] text-[18px]',
  xl: 'w-[88px] h-[88px] text-[22px]',
};

interface CommonProps {
  tone?: NxTone;
  size?: GameButtonSize;
  shape?: GameButtonShape;
  /** 直向排列（圖示在上、文字在下） */
  stacked?: boolean;
  /** 是否有實體硬陰影；false 為扁平按鍵 */
  raised?: boolean;
  fullWidth?: boolean;
  className?: string;
}

type ButtonProps = CommonProps &
  Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'className'> & { href?: undefined };
type AnchorProps = CommonProps & Omit<React.AnchorHTMLAttributes<HTMLAnchorElement>, 'className'> & { href: string };

// 實體按鍵：3px 深色粗框 + 硬陰影，按下時往下位移；有 href 時渲染為 <a>
export const GameButton = React.forwardRef<HTMLButtonElement | HTMLAnchorElement, ButtonProps | AnchorProps>(
  function GameButton(props, ref) {
    const { tone = 'white', size = 'md', shape = 'rect', stacked, raised = true, fullWidth, className, ...rest } = props;
    const cls = cx(
      'inline-flex items-center justify-center border-2 font-black select-none no-underline',
      toneClass[tone],
      raised ? 'nx-btn' : 'nx-flat',
      shape === 'round' ? cx('rounded-full shrink-0', roundSize[size]) : sizeClass[size],
      stacked && 'flex-col !gap-0.5 leading-tight',
      fullWidth && 'w-full',
      className
    );
    if ('href' in rest && rest.href !== undefined) {
      const { onClick, ...a } = rest as AnchorProps;
      return (
        <a
          {...a}
          ref={ref as React.Ref<HTMLAnchorElement>}
          className={cls}
          onClick={(e) => {
            haptic();
            onClick?.(e);
          }}
        />
      );
    }
    const { onClick, type = 'button', ...b } = rest as ButtonProps;
    return (
      <button
        {...b}
        type={type}
        ref={ref as React.Ref<HTMLButtonElement>}
        className={cls}
        onClick={(e) => {
          haptic();
          onClick?.(e);
        }}
      />
    );
  }
);

// 圖示按鈕（必須提供 aria-label）
export const IconButton = React.forwardRef<
  HTMLButtonElement,
  Omit<ButtonProps, 'children' | 'shape' | 'stacked'> & { 'aria-label': string; children: React.ReactNode }
>(function IconButton({ size = 'sm', raised = false, tone = 'white', className, ...rest }, ref) {
  return (
    <GameButton
      {...rest}
      ref={ref}
      tone={tone}
      size={size}
      raised={raised}
      className={cx('!p-0 w-12 h-12 min-h-12 !rounded-2xl', className)}
    />
  );
});
