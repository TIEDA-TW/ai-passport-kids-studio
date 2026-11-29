import React from 'react';
import { cx } from '../tokens';

interface TextAreaProps extends Omit<React.TextareaHTMLAttributes<HTMLTextAreaElement>, 'className'> {
  label: string;
  hideLabel?: boolean;
  className?: string;
  labelClassName?: string;
}

// 真正的 <label> + <textarea>
export function TextArea({ label, hideLabel, id, className, labelClassName, ...rest }: TextAreaProps) {
  const auto = React.useId();
  const fid = id ?? auto;
  return (
    <>
      <label htmlFor={fid} className={cx(hideLabel ? 'sr-only' : 'text-lg font-black', labelClassName)}>
        {label}
      </label>
      <textarea
        {...rest}
        id={fid}
        className={cx(
          'box-border w-full resize-none rounded-2xl border-2 border-nx-edge bg-nx-tint p-3 text-lg font-bold leading-normal text-nx-ink placeholder:text-nx-lilac focus:border-nx-purple',
          className
        )}
      />
    </>
  );
}

interface TextInputProps extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'className'> {
  label: string;
  attention?: boolean;
  className?: string;
}

export function TextInput({ label, attention, id, className, ...rest }: TextInputProps) {
  const auto = React.useId();
  const fid = id ?? auto;
  return (
    <>
      <label htmlFor={fid} className="sr-only">
        {label}
      </label>
      <input
        {...rest}
        id={fid}
        className={cx(
          'box-border h-[52px] min-w-0 flex-1 rounded-[14px] border-2 bg-nx-tint px-3 text-[17px] font-bold text-nx-ink placeholder:text-nx-lilac focus:border-nx-purple',
          attention ? 'border-nx-rose' : 'border-nx-edge',
          className
        )}
      />
    </>
  );
}

// 表單用的共用輸入框樣式（淡紫底、淡紫邊框、>= 48px 高）
export const inputClass =
  'box-border min-h-12 w-full min-w-0 rounded-[14px] border-2 border-nx-edge bg-nx-tint px-3 py-2 text-base font-bold text-nx-ink placeholder:text-nx-lilac focus:border-nx-purple';

// 帶可見標籤的欄位容器（label 的 htmlFor 由呼叫端的 id 對應）
export function FieldLabel({
  htmlFor,
  children,
  hint,
  className,
}: {
  htmlFor?: string;
  children: React.ReactNode;
  hint?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cx('mb-1 flex flex-wrap items-center justify-between gap-x-2 gap-y-1', className)}>
      <label htmlFor={htmlFor} className="text-[15px] font-black text-nx-ink">
        {children}
      </label>
      {hint}
    </div>
  );
}

// 下拉選單（原生 <select>，外觀與 TextInput 一致）
export const SelectInput = React.forwardRef<
  HTMLSelectElement,
  Omit<React.SelectHTMLAttributes<HTMLSelectElement>, 'className'> & { className?: string }
>(function SelectInput({ className, ...rest }, ref) {
  return <select {...rest} ref={ref} className={cx(inputClass, 'cursor-pointer', className)} />;
});
