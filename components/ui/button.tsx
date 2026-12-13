import * as React from "react"
import { Slot } from "@radix-ui/react-slot"
import { cva, type VariantProps } from "class-variance-authority"

import { cn } from "@/lib/utils"

const buttonVariants = cva(
  "ui-button btn whitespace-nowrap font-medium",
  {
    variants: {
      variant: {
        default: "btn-primary",
        destructive: "btn-error",
        cancel: "btn-soft btn-error",
        outline: "btn-outline border-base-300",
        secondary: "btn-soft",
        ghost: "btn-ghost",
        link: "btn-link",
      },
      size: {
        default: "btn-md",
        xs: "btn-xs gap-1 [--control-icon-size:var(--memolab-icon-small)]",
        sm: "btn-sm gap-1.5 [--control-icon-size:var(--memolab-icon-small)]",
        lg: "btn-lg [--control-icon-size:var(--memolab-icon-large)]",
        icon: "btn-square",
        "icon-sm": "btn-sm btn-square [--control-icon-size:var(--memolab-icon-small)]",
        "icon-lg": "btn-lg btn-square [--control-icon-size:var(--memolab-icon-large)]",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
)

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, ...props }, ref) => {
    const Comp = asChild ? Slot : "button"
    return (
      <Comp
        className={cn(buttonVariants({ variant, size }), className)}
        ref={ref}
        {...props}
      />
    )
  },
)
Button.displayName = "Button"

export interface IconButtonProps extends Omit<ButtonProps, 'size'> {
  'aria-label': string
  size?: 'icon' | 'icon-sm' | 'icon-lg'
}

const IconButton = React.forwardRef<HTMLButtonElement, IconButtonProps>(
  ({ size = 'icon-sm', variant = 'ghost', ...props }, ref) =>
    <Button ref={ref} data-icon-button="" size={size} variant={variant} {...props} />,
)
IconButton.displayName = 'IconButton'

export { Button, IconButton, buttonVariants }
