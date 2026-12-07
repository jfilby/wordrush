import type { ButtonHTMLAttributes, ReactNode, Ref } from 'react';

type ButtonVariant = 'primary' | 'secondary' | 'quiet';

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  children: ReactNode;
};

const buttonVariants: Record<ButtonVariant, string> = {
  primary:
    'bg-brand text-ink shadow-brand enabled:hover:bg-brand-hover ' +
    'enabled:hover:shadow-md',
  secondary:
    'border border-neutral-300 bg-white text-neutral-800 shadow-sm ' +
    'enabled:hover:border-brand/50 enabled:hover:text-brand-text ' +
    'dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-100 ' +
    'dark:enabled:hover:border-brand/60 dark:enabled:hover:text-brand-soft',
  quiet:
    'text-neutral-600 enabled:hover:bg-neutral-100 ' +
    'enabled:hover:text-neutral-900 dark:text-neutral-400 ' +
    'dark:enabled:hover:bg-neutral-800 dark:enabled:hover:text-neutral-100',
};

export const Button = ({
  variant = 'primary',
  className = '',
  children,
  ...rest
}: ButtonProps) => (
  <button
    type="button"
    {...rest}
    className={
      'inline-flex min-h-10 items-center justify-center gap-1.5 ' +
      'rounded-full px-4 py-2 text-sm font-semibold transition-all ' +
      'duration-150 active:scale-[0.98] disabled:cursor-not-allowed ' +
      'disabled:opacity-40 disabled:shadow-none ' +
      'motion-reduce:transition-none ' +
      `${buttonVariants[variant]} ${className}`
    }
  >
    {children}
  </button>
);

type MarkProps = {
  className?: string;
};

export const BrandMark = ({ className = '' }: MarkProps) => (
  <span
    aria-hidden="true"
    className={
      'flex size-10 shrink-0 items-center justify-center rounded-xl ' +
      `bg-ink text-white shadow-brand ${className}`
    }
  >
    <svg className="size-6" viewBox="0 0 24 24" fill="none">
      <rect x="1" y="1" width="10" height="10" rx="2" fill="currentColor" />
      <rect x="13" y="1" width="10" height="10" rx="2" fill="currentColor" />
      <rect x="1" y="13" width="10" height="10" rx="2" fill="currentColor" />
      <rect x="13" y="13" width="10" height="10" rx="2" fill="#f26620" />
    </svg>
  </span>
);

type LabelProps = {
  children: ReactNode;
  className?: string;
};

type EyebrowTone = 'brand' | 'dark' | 'light';

type EyebrowProps = LabelProps & {
  tone?: EyebrowTone;
};

const eyebrowTones: Readonly<Record<EyebrowTone, string>> = {
  brand: 'text-brand-text',
  dark: 'text-brand-soft',
  light: 'text-white/75',
};

export const Eyebrow = ({
  children,
  className = '',
  tone = 'brand',
}: EyebrowProps) => (
  <p
    className={
      'text-[10px] font-bold uppercase tracking-[0.2em] ' +
      `${eyebrowTones[tone]} ${className}`
    }
  >
    {children}
  </p>
);

export const SectionTitle = ({ children, className = '' }: LabelProps) => (
  <h2
    className={
      'text-xs font-bold uppercase tracking-widest text-neutral-500 ' +
      `dark:text-neutral-400 ${className}`
    }
  >
    {children}
  </h2>
);

type CardProps = {
  children: ReactNode;
  className?: string;
  ref?: Ref<HTMLElement>;
};

export const Card = ({ children, className = '', ref }: CardProps) => (
  <section
    ref={ref}
    className={
      'rounded-card border border-neutral-200/80 bg-white shadow-card ' +
      `dark:border-neutral-800 dark:bg-neutral-900 ${className}`
    }
  >
    {children}
  </section>
);

type AlertTone = 'success' | 'error';

type AlertProps = {
  tone: AlertTone;
  children: ReactNode;
};

const alertTones: Record<AlertTone, string> = {
  success:
    'border-emerald-300 bg-emerald-50 text-emerald-900 ' +
    'dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-100',
  error:
    'border-red-300 bg-red-50 text-red-800 ' +
    'dark:border-red-800 dark:bg-red-950 dark:text-red-100',
};

export const Alert = ({ tone, children }: AlertProps) => (
  <div
    role={tone === 'error' ? 'alert' : 'status'}
    className={
      'animate-rise rounded-card border px-3.5 py-2.5 text-sm ' +
      `font-medium ${alertTones[tone]}`
    }
  >
    {children}
  </div>
);
