"use client"

import * as React from "react"
import { AlertTriangle } from "lucide-react"
import { Toaster as Sonner, toast } from "sonner"
import { Button } from "./button"
import "./snackbar.css"

type ToasterProps = React.ComponentProps<typeof Sonner>

interface ConfirmSnackbarOptions {
  id?: string
  confirmLabel?: string
  cancelLabel?: string
}

let activeConfirmCancel: (() => void) | null = null

const ConfirmSnackbarContent: React.FC<{
  message: string
  confirmLabel: string
  cancelLabel: string
  onConfirm: () => void
  onCancel: () => void
}> = ({ message, confirmLabel, cancelLabel, onConfirm, onCancel }) => {
  const messageId = React.useId()
  React.useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation()
        onCancel()
      }
    }
    window.addEventListener("keydown", handleKeyDown)
    return () => window.removeEventListener("keydown", handleKeyDown)
  }, [onCancel])

  return (
    <div
      role="alertdialog"
      aria-live="assertive"
      aria-label="Confirmation"
      aria-describedby={messageId}
      className="lab-confirm-snackbar"
    >
      <div className="lab-confirm-message">
        <span className="lab-confirm-icon"><AlertTriangle size={16} aria-hidden="true" /></span>
        <p id={messageId}>{message}</p>
      </div>
      <div className="lab-confirm-actions">
        <Button type="button" size="sm" variant="outline" onClick={onCancel}>{cancelLabel}</Button>
        <Button type="button" size="sm" autoFocus onClick={onConfirm}>{confirmLabel}</Button>
      </div>
    </div>
  )
}

const confirmSnackbar = (
  message: string,
  options?: ConfirmSnackbarOptions
): Promise<boolean> => {
  activeConfirmCancel?.()

  const toastId = options?.id ?? "confirm-snackbar"
  const confirmLabel = options?.confirmLabel ?? "Continue"
  const cancelLabel = options?.cancelLabel ?? "Cancel"

  return new Promise<boolean>((resolve) => {
    let settled = false

    const finish = (confirmed: boolean, dismissToast = true) => {
      if (settled) return
      settled = true
      if (activeConfirmCancel === cancelCurrent) {
        activeConfirmCancel = null
      }
      if (dismissToast) {
        toast.dismiss(toastId)
      }
      resolve(confirmed)
    }

    const cancelCurrent = () => finish(false, true)
    activeConfirmCancel = cancelCurrent

    toast.custom(
      () => (
        <ConfirmSnackbarContent
          message={message}
          confirmLabel={confirmLabel}
          cancelLabel={cancelLabel}
          onConfirm={() => finish(true, true)}
          onCancel={() => finish(false, true)}
        />
      ),
      {
        id: toastId,
        duration: Infinity,
        onDismiss: () => finish(false, false),
        onAutoClose: () => finish(false, false),
      }
    )
  })
}

const Toaster = ({ className, ...props }: ToasterProps) => {
  const [theme, setTheme] = React.useState<"dark" | "light">(() =>
    document.documentElement.classList.contains("dark") ? "dark" : "light"
  )

  React.useEffect(() => {
    const observer = new MutationObserver(() => {
      setTheme(document.documentElement.classList.contains("dark") ? "dark" : "light")
    })
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class"],
    })
    return () => observer.disconnect()
  }, [])

  return (
    <Sonner
      theme={theme}
      className={className ? `lab-toaster ${className}` : "lab-toaster"}
      {...props}
    />
  )
}

export { Toaster, confirmSnackbar }
