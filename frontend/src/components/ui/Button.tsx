import React from 'react';

type Variant = 'primary' | 'accent' | 'secondary' | 'success' | 'warning';

const VARIANTS: Record<Variant, string> = {
  primary: 'bg-slate-900 text-white hover:bg-slate-800',
  accent: 'bg-orange-600 text-white hover:bg-orange-700',
  secondary: 'border border-slate-300 bg-white text-slate-800 hover:bg-slate-50',
  success: 'bg-emerald-700 text-white hover:bg-emerald-800',
  warning: 'border border-amber-300 bg-amber-50 text-amber-950 hover:bg-amber-100',
};

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  /** 'lg' = 54px one-tap waiter control, 'md' = 44px touch target */
  size?: 'md' | 'lg';
}

export const Button: React.FC<ButtonProps> = ({
  variant = 'primary',
  size = 'md',
  className = '',
  type = 'button',
  ...rest
}) => (
  <button
    type={type}
    className={`inline-flex items-center justify-center gap-2 rounded-lg font-semibold whitespace-nowrap transition-all active:scale-[0.98] disabled:opacity-50 disabled:pointer-events-none ${
      size === 'lg' ? 'min-h-[54px] px-6 text-sm rounded-xl' : 'min-h-[44px] px-4 text-xs'
    } ${VARIANTS[variant]} ${className}`}
    {...rest}
  />
);
