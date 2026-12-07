import React, { useState } from "react";
import { Check, Copy, Eye, EyeOff, Lock } from "lucide-react";

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: "primary" | "secondary" | "ghost" | "danger";
  size?: "sm" | "md" | "lg";
  loading?: boolean;
}

export function Button({
  variant = "primary",
  size = "md",
  loading = false,
  disabled,
  className = "",
  children,
  ...props
}: ButtonProps) {
  const base =
    "inline-flex items-center justify-center gap-2 font-semibold rounded-[10px] transition-all duration-150 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] disabled:opacity-50 disabled:cursor-not-allowed";

  const variants = {
    primary:
      "bg-[var(--accent)] text-[var(--on-accent)] hover:brightness-110 active:scale-[0.99]",
    secondary:
      "bg-[var(--surface-elevated)] text-[var(--text)] border border-[var(--border)] hover:border-[var(--border-input)]",
    ghost:
      "bg-transparent text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-[var(--surface-elevated)]",
    danger:
      "bg-red-500/15 text-[var(--danger)] border border-red-500/30 hover:bg-red-500/25",
  };

  const sizes = {
    sm: "h-8 px-3 text-xs",
    md: "h-10 px-4 text-sm",
    lg: "h-12 px-6 text-base",
  };

  return (
    <button
      disabled={disabled || loading}
      className={`${base} ${variants[variant]} ${sizes[size]} ${className}`}
      {...props}
    >
      {loading && (
        <span
          aria-hidden="true"
          className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent"
        />
      )}
      {children}
    </button>
  );
}

interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  error?: string;
  hint?: string;
}

export function Input({ label, error, hint, id, className = "", ...props }: InputProps) {
  const inputId = id || React.useId();
  return (
    <div className="flex flex-col gap-1.5">
      {label && (
        <label htmlFor={inputId} className="text-sm font-medium text-[var(--text)]">
          {label}
        </label>
      )}
      <input
        id={inputId}
        className={`h-11 w-full rounded-[10px] border bg-[var(--bg)] px-3.5 text-sm text-[var(--text)] placeholder:text-[var(--text-muted)]/60 focus:border-[var(--accent)] focus:outline-none ${
          error ? "border-[var(--danger)]" : "border-[var(--border-input)]"
        } ${className}`}
        {...props}
      />
      {error && <p className="text-xs text-[var(--danger)]">{error}</p>}
      {!error && hint && <p className="text-xs text-[var(--text-muted)]">{hint}</p>}
    </div>
  );
}

interface PasswordInputProps extends Omit<InputProps, "type"> {
  onGenerate?: () => void;
}

export function PasswordInput({
  label,
  error,
  hint,
  onGenerate,
  id,
  className = "",
  ...props
}: PasswordInputProps) {
  const [visible, setVisible] = useState(false);
  const inputId = id || React.useId();

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between">
        {label && (
          <label htmlFor={inputId} className="text-sm font-medium text-[var(--text)]">
            {label}
          </label>
        )}
        {onGenerate && (
          <button
            type="button"
            onClick={onGenerate}
            className="text-xs font-medium text-[var(--accent)] hover:underline cursor-pointer"
          >
            Generar segura
          </button>
        )}
      </div>
      <div className="relative">
        <Lock
          aria-hidden="true"
          className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]"
        />
        <input
          id={inputId}
          type={visible ? "text" : "password"}
          className={`h-11 w-full rounded-[10px] border bg-[var(--bg)] pl-10 pr-11 text-sm text-[var(--text)] placeholder:text-[var(--text-muted)]/60 focus:border-[var(--accent)] focus:outline-none ${
            error ? "border-[var(--danger)]" : "border-[var(--border-input)]"
          } ${className}`}
          {...props}
        />
        <button
          type="button"
          onClick={() => setVisible((v) => !v)}
          aria-label={visible ? "Ocultar contraseña" : "Mostrar contraseña"}
          className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-md p-1.5 text-[var(--text-muted)] hover:text-[var(--text)] cursor-pointer"
        >
          {visible ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
        </button>
      </div>
      {error && <p className="text-xs text-[var(--danger)]">{error}</p>}
      {!error && hint && <p className="text-xs text-[var(--text-muted)]">{hint}</p>}
    </div>
  );
}

export function CopyField({ value, label }: { value: string; label?: string }) {
  const [copied, setCopied] = useState(false);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Fallback ignored
    }
  }

  return (
    <div className="flex flex-col gap-1.5">
      {label && <span className="text-xs font-medium text-[var(--text-muted)]">{label}</span>}
      <div className="flex items-center gap-2 rounded-[10px] border border-[var(--border)] bg-[var(--bg)] p-1.5 pl-3">
        <code className="flex-1 truncate font-mono text-xs sm:text-sm text-[var(--text)]">
          {value}
        </code>
        <Button type="button" size="sm" variant="secondary" onClick={handleCopy}>
          {copied ? (
            <>
              <Check className="h-3.5 w-3.5 text-[var(--success)]" />
              Copiado
            </>
          ) : (
            <>
              <Copy className="h-3.5 w-3.5" />
              Copiar
            </>
          )}
        </Button>
      </div>
    </div>
  );
}

export function Badge({
  children,
  tone = "neutral",
}: {
  children: React.ReactNode;
  tone?: "neutral" | "accent" | "warning" | "danger";
}) {
  const tones = {
    neutral: "bg-[var(--surface-elevated)] text-[var(--text-muted)] border-[var(--border)]",
    accent: "bg-emerald-500/10 text-[var(--accent)] border-emerald-500/30",
    warning: "bg-amber-500/10 text-[var(--warning)] border-amber-500/30",
    danger: "bg-red-500/10 text-[var(--danger)] border-red-500/30",
  };
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium ${tones[tone]}`}
    >
      {children}
    </span>
  );
}
