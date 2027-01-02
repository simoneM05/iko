import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { create } from "zustand";
import KeyRound from "@thock/ui/icons/key-round";
import X from "@thock/ui/icons/x";
import { ipc, type GhLogin } from "@thock/ipc/ipc";
import { Alert, AlertDescription, AlertTitle } from "@thock/ui/shadcn/alert";
import { Button } from "@thock/ui/shadcn/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@thock/ui/shadcn/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@thock/ui/shadcn/dropdown-menu";
import { cn } from "@thock/ui/shadcn/utils";
import { useMine } from "@thock/workbench/mine";
import { recall, remember } from "./prefs";

/** One for the whole window: allowed or taken away in one place, it is so in all. */
const useGh = create<{
  /** undefined until known, and always on the web client (no route). */
  gh: GhLogin | undefined;
  /** Goes up each time the user changes it. */
  changes: number;
}>(() => ({ gh: undefined, changes: 0 }));

/**
 * The gh login of the Tracker and of the sidebar's panels: whether it is allowed, and the confirmation
 * that names the command and the only host before it is. Reading the state
 * checks Thock's own consent file and whether `gh` is installed, nothing else.
 * `onChanged` runs wherever it was changed.
 */
export function useGhLogin(onChanged: (enabled: boolean) => void) {
  const gh = useGh((s) => s.gh);
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    ipc.ghLoginGet().then((now) => useGh.setState({ gh: now })).catch(() => useGh.setState({ gh: undefined }));
  }, []);
  const changed = useRef(onChanged);
  useEffect(() => {
    changed.current = onChanged;
  });
  useEffect(() => useGh.subscribe((now, before) => {
    if (now.changes !== before.changes) changed.current(now.gh?.enabled === true);
  }), []);
  const set = async (enabled: boolean) => {
    setAsking(false);
    setError(null);
    try {
      await ipc.ghLoginSet(enabled);
      const now = await ipc.ghLoginGet();
      // What was read with it, or the reason it could not be, is of before.
      useMine.getState().forget();
      useGh.setState((s) => ({ gh: now, changes: s.changes + 1 }));
    } catch (e) {
      setError(String(e));
    }
  };
  return {
    gh,
    error,
    asking,
    /** Installed and not allowed yet: worth proposing. */
    offer: !!gh?.available && !gh.enabled,
    ask: () => setAsking(true),
    cancel: () => setAsking(false),
    set: (enabled: boolean) => void set(enabled),
  };
}
type Login = ReturnType<typeof useGhLogin>;

export function UseGhButton({ login }: { login: Login }) {
  const { t } = useTranslation();
  return (
    <Button size="sm" onClick={login.ask}>
      <KeyRound />
      {t("views.tracker.useGh")}
    </Button>
  );
}

export function GhMenu({ login }: { login: Login }) {
  const { t } = useTranslation();
  const { gh } = login;
  if (!gh) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="sm">
          <span aria-hidden className={cn("size-2 rounded-full", gh.enabled ? "bg-emerald-500" : "bg-muted-foreground/40")} />
          {gh.enabled ? t("views.tracker.ghInUse") : t("views.tracker.access")}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-72">
        <DropdownMenuLabel className="leading-5 font-normal text-muted-foreground">
          {gh.enabled ? t("views.tracker.ghOnHelp") : gh.available ? t("views.tracker.useGhHelp") : t("views.tracker.ghMissing")}
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        {gh.enabled ? (
          <DropdownMenuItem onSelect={() => login.set(false)}>{t("views.tracker.ghStop")}</DropdownMenuItem>
        ) : (
          <DropdownMenuItem disabled={!gh.available} onSelect={login.ask}>
            <KeyRound />
            {t("views.tracker.useGh")}
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Offered once at the top of the page; hiding it is remembered. */
export function GhBanner({ login }: { login: Login }) {
  const { t } = useTranslation();
  const [hidden, setHidden] = useState(() => recall("ghBannerHidden") === "1");
  if (!login.offer || hidden) return null;
  return (
    <Alert role="note" className="bg-card/60 pr-12">
      <KeyRound />
      <AlertTitle>{t("views.tracker.bannerTitle")}</AlertTitle>
      <AlertDescription>
        <p>{t("views.tracker.useGhHelp")}</p>
        <Button size="sm" className="mt-2" onClick={login.ask}>
          {t("views.tracker.useGh")}
        </Button>
      </AlertDescription>
      <Button
        variant="ghost"
        size="icon"
        className="absolute top-2 right-2 size-7"
        aria-label={t("views.tracker.bannerHide")}
        onClick={() => {
          setHidden(true);
          remember("ghBannerHidden", "1");
        }}
      >
        <X />
      </Button>
    </Alert>
  );
}

export function GhConfirm({ login }: { login: Login }) {
  const { t } = useTranslation();
  const { gh } = login;
  if (!login.asking || !gh) return null;
  return (
    <Dialog open onOpenChange={(open) => !open && login.cancel()}>
      <DialogContent className="sm:max-w-[480px]">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <KeyRound className="size-5" />
            {t("views.tracker.ghConfirm")}
          </DialogTitle>
          <DialogDescription>{t("views.tracker.ghDetail", { host: gh.host })}</DialogDescription>
        </DialogHeader>
        <code className="rounded-md border bg-muted px-3 py-2 font-mono text-sm break-all">{gh.command}</code>
        <DialogFooter>
          <Button variant="outline" onClick={login.cancel}>
            {t("common.cancel")}
          </Button>
          <Button onClick={() => login.set(true)}>{t("views.tracker.useGh")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
