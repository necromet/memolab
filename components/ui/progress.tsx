import * as React from "react"
import { cn } from "@/lib/utils"

export interface ProgressProps extends React.ProgressHTMLAttributes<HTMLProgressElement> {
  value?: number
}

const Progress = React.forwardRef<HTMLProgressElement, ProgressProps>(
  ({ className, value, max = 100, ...props }, ref) => (
    <progress
      ref={ref}
      value={value}
      max={max}
      className={cn("progress progress-primary w-full", className)}
      {...props}
    />
  )
)
Progress.displayName = "Progress"

export { Progress }
