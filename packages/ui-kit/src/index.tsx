/**
 * @reportthebug/ui-kit
 *
 * Shared popup and panel parts for capture extensions, built on Raditail so every screen looks
 * the same. Apps must add Raditail's Tailwind preset and scan this package and Raditail's build.
 */
import type { ReactNode } from 'react';
import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

export { Button, type ButtonProps } from 'raditail/button';
export { Badge, type BadgeProps } from 'raditail/badge';
export { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from 'raditail/card';
export { Input } from 'raditail/input';
export { Textarea } from 'raditail/textarea';
export { Switch } from 'raditail/switch';
export { Separator } from 'raditail/separator';

export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}

export type Tone = 'neutral' | 'good' | 'warn' | 'bad' | 'info';

const toneClass: Record<Tone, string> = {
  neutral: 'border-slate-200 bg-slate-50 text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200',
  good: 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-200',
  warn: 'border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200',
  bad: 'border-red-200 bg-red-50 text-red-800 dark:border-red-800 dark:bg-red-950 dark:text-red-200',
  info: 'border-indigo-200 bg-indigo-50 text-indigo-900 dark:border-indigo-800 dark:bg-indigo-950 dark:text-indigo-200',
};

/** Keeps Raditail's colors in step with the light or dark setting of the system. */
export function followSystemTheme(): void {
  const dark = window.matchMedia('(prefers-color-scheme: dark)');
  const apply = (): void => {
    document.documentElement.dataset.theme = dark.matches ? 'dark' : 'light';
  };
  apply();
  dark.addEventListener('change', apply);
}

/** The frame of a popup or extension page: brand line, title and content. */
export function AppShell(props: { product: string; title?: string; subtitle?: ReactNode; actions?: ReactNode; children: ReactNode; wide?: boolean }): ReactNode {
  return (
    <div className={cn('min-h-full bg-white text-slate-900 dark:bg-slate-950 dark:text-slate-100', props.wide ? 'p-6' : 'p-4')}>
      <header className="mb-4 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="text-xs font-semibold uppercase tracking-wide text-indigo-600 dark:text-indigo-400">{props.product}</div>
          {props.title ? <h1 className="mt-0.5 text-lg font-semibold leading-tight">{props.title}</h1> : null}
          {props.subtitle ? <div className="mt-1 text-sm text-slate-500 dark:text-slate-400">{props.subtitle}</div> : null}
        </div>
        {props.actions ? <div className="flex shrink-0 gap-2">{props.actions}</div> : null}
      </header>
      {props.children}
    </div>
  );
}

/** A short status message. */
export function Notice(props: { tone?: Tone; title?: string; children?: ReactNode; testId?: string }): ReactNode {
  return (
    <div role={props.tone === 'bad' ? 'alert' : 'status'} data-testid={props.testId} className={cn('rounded-lg border px-3 py-2 text-sm', toneClass[props.tone ?? 'neutral'])}>
      {props.title ? <div className="font-medium">{props.title}</div> : null}
      {props.children ? <div className={props.title ? 'mt-0.5' : ''}>{props.children}</div> : null}
    </div>
  );
}

/** A labeled setting with its control on the right. */
export function SettingRow(props: { label: string; description?: ReactNode; control: ReactNode; htmlFor?: string }): ReactNode {
  return (
    <div className="flex items-start justify-between gap-4 py-3">
      <div className="min-w-0">
        <label htmlFor={props.htmlFor} className="text-sm font-medium">
          {props.label}
        </label>
        {props.description ? <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">{props.description}</div> : null}
      </div>
      <div className="shrink-0">{props.control}</div>
    </div>
  );
}

/** A section with a heading, used on settings and review pages. */
export function Section(props: { title: string; description?: ReactNode; children: ReactNode; testId?: string }): ReactNode {
  return (
    <section data-testid={props.testId} className="mb-5 rounded-xl border border-slate-200 p-4 dark:border-slate-800">
      <h2 className="text-sm font-semibold">{props.title}</h2>
      {props.description ? <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">{props.description}</p> : null}
      <div className="mt-3">{props.children}</div>
    </section>
  );
}

/** A small dot plus label, for "Capturing" or "Site access off". */
export function StatusDot(props: { tone: Tone; label: string; testId?: string }): ReactNode {
  const dot = { neutral: 'bg-slate-400', good: 'bg-emerald-500', warn: 'bg-amber-500', bad: 'bg-red-500', info: 'bg-indigo-500' }[props.tone];
  return (
    <span data-testid={props.testId} className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300">
      <span className={cn('h-2 w-2 rounded-full', dot)} />
      {props.label}
    </span>
  );
}
