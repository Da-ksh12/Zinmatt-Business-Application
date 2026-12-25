import {
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
  forwardRef,
  useId,
} from 'react'
import { cn } from '@/lib/utils'

interface FieldWrapProps {
  label?: string
  hint?: string
  error?: string
  className?: string
  children: (id: string) => ReactNode
}

function FieldWrap({ label, hint, error, className, children }: FieldWrapProps) {
  const id = useId()
  return (
    <div className={cn('flex flex-col gap-1.5', className)}>
      {label && (
        <label htmlFor={id} className="text-sm font-medium text-fg">
          {label}
        </label>
      )}
      {children(id)}
      {hint && !error && <p className="text-xs text-fg-muted">{hint}</p>}
      {error && <p className="text-xs text-danger">{error}</p>}
    </div>
  )
}

interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  label?: string
  hint?: string
  error?: string
  wrapperClassName?: string
  leftIcon?: ReactNode
}

export const Input = forwardRef<HTMLInputElement, InputProps>(
  ({ label, hint, error, wrapperClassName, className, leftIcon, ...props }, ref) => (
    <FieldWrap label={label} hint={hint} error={error} className={wrapperClassName}>
      {(id) => (
        <div className="relative">
          {leftIcon && <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-fg-subtle">{leftIcon}</span>}
          <input
            ref={ref}
            id={id}
            className={cn(
              'h-10 w-full rounded-[10px] border border-border-strong bg-surface px-3.5 text-sm text-fg placeholder:text-fg-subtle',
              'transition-colors focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20',
              'disabled:cursor-not-allowed disabled:border-border disabled:bg-surface-muted disabled:text-fg-muted',
              error && 'border-danger focus:border-danger focus:ring-danger/20',
              leftIcon && 'pl-9',
              className,
            )}
            {...props}
          />
        </div>
      )}
    </FieldWrap>
  ),
)
Input.displayName = 'Input'

interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  label?: string
  hint?: string
  error?: string
  wrapperClassName?: string
}

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaProps>(
  ({ label, hint, error, wrapperClassName, className, ...props }, ref) => (
    <FieldWrap label={label} hint={hint} error={error} className={wrapperClassName}>
      {(id) => (
        <textarea
          ref={ref}
          id={id}
          className={cn(
            'min-h-[88px] w-full resize-none rounded-[10px] border border-border-strong bg-surface px-3.5 py-2.5 text-sm text-fg placeholder:text-fg-subtle',
            'transition-colors focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20',
            error && 'border-danger focus:border-danger focus:ring-danger/20',
            className,
          )}
          {...props}
        />
      )}
    </FieldWrap>
  ),
)
Textarea.displayName = 'Textarea'

interface SelectProps extends SelectHTMLAttributes<HTMLSelectElement> {
  label?: string
  hint?: string
  error?: string
  wrapperClassName?: string
  options: { label: string; value: string }[]
}

export const Select = forwardRef<HTMLSelectElement, SelectProps>(
  ({ label, hint, error, wrapperClassName, className, options, ...props }, ref) => (
    <FieldWrap label={label} hint={hint} error={error} className={wrapperClassName}>
      {(id) => (
        <select
          ref={ref}
          id={id}
          className={cn(
            'h-10 w-full appearance-none rounded-[10px] border border-border-strong bg-surface bg-[url("data:image/svg+xml;utf8,<svg xmlns=\'http://www.w3.org/2000/svg\' width=\'16\' height=\'16\' viewBox=\'0 0 24 24\' fill=\'none\' stroke=\'%239aa0a6\' stroke-width=\'2\'><path d=\'m6 9 6 6 6-6\'/></svg>")] bg-[right_0.75rem_center] bg-no-repeat px-3.5 pr-9 text-sm text-fg',
            'transition-colors focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20',
            error && 'border-danger focus:border-danger focus:ring-danger/20',
            className,
          )}
          {...props}
        >
          {options.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
      )}
    </FieldWrap>
  ),
)
Select.displayName = 'Select'
