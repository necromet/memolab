"use client"

import * as React from "react"
import * as PopoverPrimitive from "@radix-ui/react-popover"

import { cn } from "@/lib/utils"
import './dropdown-motion.css'
import { withDropdownDismiss, useDropdownEscape } from './dropdown-dismiss'

const Popover = withDropdownDismiss(PopoverPrimitive.Root)

const PopoverTrigger = PopoverPrimitive.Trigger

const PopoverAnchor = PopoverPrimitive.Anchor
const PopoverClose = PopoverPrimitive.Close

const PopoverContent = React.forwardRef<
  React.ComponentRef<typeof PopoverPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof PopoverPrimitive.Content> & { portalContainer?: HTMLElement | null }
>(({ className, align = "center", sideOffset = 6, collisionPadding = 12, onEscapeKeyDown, portalContainer, ...props }, ref) => {
  const contentRef = useDropdownEscape(ref, onEscapeKeyDown)
  return (
  <PopoverPrimitive.Portal container={portalContainer}>
    <PopoverPrimitive.Content
      ref={contentRef}
      data-slot="popover-content"
      align={align}
      sideOffset={sideOffset}
      collisionPadding={collisionPadding}
      className={cn(
        "dropdown-surface w-72 rounded-box border border-base-300 bg-base-100 p-4 text-ui-label text-base-content shadow-xl outline-none",
        className
      )}
      {...props}
    />
  </PopoverPrimitive.Portal>
  )
})
PopoverContent.displayName = PopoverPrimitive.Content.displayName

export { Popover, PopoverTrigger, PopoverContent, PopoverAnchor, PopoverClose }
