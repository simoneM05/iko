import { PlainButton } from "../buttons/plain-button";
import { forwardRef, useState, type ComponentPropsWithoutRef, type ComponentType } from "react";
import { useTranslation } from "react-i18next";
import Eye from "lucide-react/dist/esm/icons/eye";
import EyeOff from "lucide-react/dist/esm/icons/eye-off";
import { Input as ShadcnInput } from "../../../shadcn/input";
import { cn } from "../../../shadcn/utils";
import { Field, type FieldProps } from "./field";

export interface InputProps
  extends FieldProps,
    Omit<ComponentPropsWithoutRef<"input">, "onChange" | "size" | "value" | "className" | "disabled" | "required"> {
  value?: string;
  onChange?: (value: string) => void;
  isDisabled?: boolean;
  size?: "medium" | "small";
  leadingIcon?: ComponentType<{ className?: string; "aria-hidden"?: boolean | "true" | "false" }>;
  /** Class of the box around the <input>. */
  fieldClassName?: string;
  /** Class of the <input> itself. */
  inputClassName?: string;
}

/** The shadcn/ui input with label, hint, leading icon and, for passwords, the
 *  reveal button (browsers only offer one on Windows). */
export const Input = forwardRef<HTMLInputElement, InputProps>(function Input(
  {
    id,
    label,
    hint,
    isRequired,
    isInvalid,
    isDisabled,
    className,
    fieldClassName,
    inputClassName,
    size = "medium",
    leadingIcon: Leading,
    type = "text",
    onChange,
    ...props
  },
  ref,
) {
  const { t } = useTranslation();
  const [revealed, setRevealed] = useState(false);
  const isPassword = type === "password";
  return (
    <Field id={id} label={label} hint={hint} isRequired={isRequired} isInvalid={isInvalid} className={className}>
      {(control) => (
        <div className={cn("relative w-full", fieldClassName)}>
          {Leading && (
            <Leading aria-hidden className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          )}
          <ShadcnInput
            ref={ref}
            {...control}
            type={isPassword && revealed ? "text" : type}
            disabled={isDisabled}
            onChange={(e) => onChange?.(e.target.value)}
            // An unlabelled field is named by its placeholder.
            aria-label={label ? undefined : props.placeholder}
            className={cn(size === "small" && "h-8 px-2.5", Leading && "pl-8", isPassword && "pr-9", inputClassName)}
            {...props}
          />
          {isPassword && (
            <PlainButton
              aria-label={revealed ? t("common.hidePassword") : t("common.showPassword")}
              onClick={() => setRevealed((prev) => !prev)}
              className="absolute inset-y-0 right-0 flex w-9 cursor-pointer items-center justify-center rounded-r-md text-muted-foreground outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
            >
              {revealed ? <EyeOff className="size-4" aria-hidden /> : <Eye className="size-4" aria-hidden />}
            </PlainButton>
          )}
        </div>
      )}
    </Field>
  );
});
