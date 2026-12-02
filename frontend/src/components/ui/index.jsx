import * as DialogPrimitive from '@radix-ui/react-dialog'
import { forwardRef } from 'react'
import { Slot } from '@radix-ui/react-slot'
import { cva } from 'class-variance-authority'
import { X } from 'lucide-react'
import { cn } from '@/lib/utils'
import CardScene from '@/components/visuals/CardScene'

const buttonVariants = cva('inline-flex items-center justify-center gap-2 rounded-xl text-sm font-semibold transition duration-200 hover:-translate-y-0.5 hover:shadow-lg active:translate-y-0 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-primary-100 disabled:pointer-events-none disabled:opacity-50 dark:focus-visible:ring-violet-950', {
  variants: { variant: { default: 'bg-primary text-white shadow-sm hover:bg-primary-700', outline: 'border border-border bg-white text-slate-700 hover:bg-muted dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800', ghost: 'text-slate-600 hover:bg-muted dark:text-slate-300 dark:hover:bg-slate-800', danger: 'bg-danger-50 text-danger hover:bg-red-100 dark:bg-rose-950/50 dark:text-rose-300' }, size: { default: 'h-10 px-4', sm: 'h-8 rounded-md px-3 text-xs', lg: 'h-12 px-6' } }, defaultVariants: { variant: 'default', size: 'default' },
})
export function Button({ className, variant, size, asChild = false, ...props }) { const Comp = asChild ? Slot : 'button'; return <Comp className={cn(buttonVariants({ variant, size }), className)} {...props} /> }
export function Input({ className, error, ...props }) { return <input className={cn('h-10 w-full rounded-lg border bg-white px-3.5 text-sm outline-none transition placeholder:text-slate-400 focus:border-primary focus:ring-4 focus:ring-primary-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:focus:ring-violet-950', error && 'border-danger focus:border-danger focus:ring-red-50', className)} {...props} /> }
export function Select({ className, error, children, ...props }) { return <select className={cn('h-10 w-full rounded-lg border bg-white px-3.5 text-sm outline-none transition focus:border-primary focus:ring-4 focus:ring-primary-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:focus:ring-violet-950', error && 'border-danger', className)} {...props}>{children}</select> }
export function Textarea({ className, error, ...props }) { return <textarea className={cn('min-h-24 w-full resize-y rounded-lg border bg-white px-3.5 py-3 text-sm leading-6 outline-none transition placeholder:text-slate-400 focus:border-primary focus:ring-4 focus:ring-primary-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:focus:ring-violet-950', error && 'border-danger', className)} {...props} /> }
export const Card = forwardRef(function Card({ className, children, ...props }, ref) { return <section ref={ref} className={cn('panel glass-card', className)} {...props}><CardScene />{children}</section> })
export function Badge({ children, tone = 'slate', className }) { const tones = { slate: 'bg-slate-100 text-slate-600', purple: 'bg-primary-50 text-primary-700', green: 'bg-emerald-50 text-emerald-700', red: 'bg-red-50 text-red-700', amber: 'bg-amber-50 text-amber-700', blue: 'bg-blue-50 text-blue-700' }; return <span className={cn('inline-flex items-center rounded-full px-2.5 py-1 text-[11px] font-semibold', tones[tone], className)}>{children}</span> }
export function Skeleton({ className }) { return <div className={cn('animate-pulse rounded-lg bg-slate-200/80', className)} /> }
export function Dialog({
  open, onOpenChange, title, description, children, className,
  headerClassName, descriptionClassName, closeClassName, bodyClassName,
}) {
  return <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-sm data-[state=open]:animate-in" />
      <DialogPrimitive.Content className={cn('fixed left-1/2 top-1/2 z-50 max-h-[88vh] w-[calc(100%-2rem)] max-w-2xl -translate-x-1/2 -translate-y-1/2 overflow-auto rounded-xl border bg-white p-6 shadow-2xl outline-none dark:border-slate-700 dark:bg-[#17181d] dark:text-slate-100', className)}>
        <div className={cn('pr-10', headerClassName)}>
          <DialogPrimitive.Title className="text-lg font-bold">{title}</DialogPrimitive.Title>
          {description && <DialogPrimitive.Description className={cn('mt-1 text-sm text-muted-foreground dark:text-slate-400', descriptionClassName)}>{description}</DialogPrimitive.Description>}
        </div>
        <DialogPrimitive.Close aria-label="Đóng" className={cn('absolute right-5 top-5 rounded-lg p-1.5 text-slate-400 hover:bg-muted hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-100', closeClassName)}>
          <X aria-hidden="true" className="h-4 w-4" />
        </DialogPrimitive.Close>
        <div className={cn('mt-5', bodyClassName)}>{children}</div>
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  </DialogPrimitive.Root>
}
