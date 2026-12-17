import type { ComponentProps } from 'react';
import { Tooltip as Primitive } from 'radix-ui';
import { cn } from '@/lib/utils';

export const TooltipProvider = Primitive.Provider;
export const Tooltip = Primitive.Root;
export const TooltipTrigger = Primitive.Trigger;

export function TooltipContent({ className, sideOffset = 6, ...props }: ComponentProps<typeof Primitive.Content>) {
  return (
    <Primitive.Portal>
      <Primitive.Content data-slot="tooltip-content" sideOffset={sideOffset} collisionPadding={12}
        className={cn('z-50 rounded-lg px-3 py-2 text-sm shadow-lg bg-(--text) text-(--bg)', className)} {...props}>
        {props.children}
        <Primitive.Arrow className="fill-(--text)" />
      </Primitive.Content>
    </Primitive.Portal>
  );
}
