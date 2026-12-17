import type { ComponentProps } from 'react';
import { AlertDialog as Primitive } from 'radix-ui';
import { cn } from '@/lib/utils';

export const AlertDialog = Primitive.Root;
export const AlertDialogCancel = Primitive.Cancel;
export const AlertDialogAction = Primitive.Action;
export const AlertDialogTitle = Primitive.Title;
export const AlertDialogDescription = Primitive.Description;

export function AlertDialogContent({ className, ...props }: ComponentProps<typeof Primitive.Content>) {
  return (
    <Primitive.Portal>
      <Primitive.Overlay className="fixed inset-0 z-40 bg-black/60" />
      <Primitive.Content data-slot="alert-dialog-content"
        className={cn('panel fixed top-1/2 left-1/2 z-50 grid max-h-[90dvh] w-[min(27rem,92vw)] -translate-1/2 gap-4 overflow-auto', className)}
        {...props} />
    </Primitive.Portal>
  );
}
