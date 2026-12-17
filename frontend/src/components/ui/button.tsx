// shadcn/ui · New York, adaptado a los tokens de EuroSAT.
import type { ComponentProps } from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { Slot } from 'radix-ui';
import { cn } from '@/lib/utils';

const buttonVariants = cva('inline-flex items-center justify-center gap-2 disabled:cursor-not-allowed', {
  variants: {
    variant: {
      default: 'primary',
      outline: 'secondary',
      ghost: 'icon-btn',
      destructive: 'secondary destructive',
    },
    size: { default: '', sm: 'text-sm', icon: 'shrink-0' },
  },
  defaultVariants: { variant: 'default', size: 'default' },
});

type ButtonProps = ComponentProps<'button'> & VariantProps<typeof buttonVariants> & { asChild?: boolean };

export function Button({ className, variant, size, asChild = false, ...props }: ButtonProps) {
  const Comp = asChild ? Slot.Root : 'button';
  return <Comp data-slot="button" className={cn(buttonVariants({ variant, size }), className)} {...props} />;
}
