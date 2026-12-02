import type { ButtonHTMLAttributes } from 'react';
import { cn } from '../../lib/cn';

const tones = {
  primary: 'btn btn-primary',
  secondary: 'btn btn-secondary',
  ghost: 'btn btn-ghost',
  danger: 'btn btn-danger',
} as const;

export function Button({
  tone = 'primary',
  className,
  type = 'button',
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { tone?: keyof typeof tones }) {
  return <button type={type} className={cn(tones[tone], className)} {...props} />;
}
