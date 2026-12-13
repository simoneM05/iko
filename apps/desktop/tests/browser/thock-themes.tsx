// Apri /tests/browser/thock-themes.html?mode=dark&dark=grafite&light=carta
// con il dev server di Vite. Banco visivo dei temi Thock (src/themes/*.json):
// componenti veri della base (pulsanti, tasti, card delle impostazioni, testo
// Markdown delle risposte, messaggio dell'utente, selettore dei temi) sotto il
// tema scelto. Niente app, niente backend: ipc.setWindowTheme fallisce in
// silenzio. Parametri: mode (light|dark), dark, light, read (theme|sans|serif|mono).
import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import "../../src/index.css";

const params = new URLSearchParams(location.search);

async function main() {
  await import("../../src/lib/i18n");
  const [{ applyAppearance }, { ThemePicker }, { Button }, { Kbd }, rows, MarkdownModule] =
    await Promise.all([
      import("../../src/features/settings/theme"),
      import("../../src/features/settings/ThemePicker"),
      import("../../src/components/base/buttons/button"),
      import("../../src/components/base/kbd"),
      import("../../src/components/application/settings/settings-rows"),
      import("../../src/features/chat/components/Markdown"),
    ]);
  const Markdown = MarkdownModule.default;
  const { SettingsCard, SettingsRow, SettingsSectionLabel } = rows;

  function Bench() {
    const [settings, setSettings] = useState({
      theme: params.get("mode") ?? "dark",
      themeDark: params.get("dark") ?? "grafite",
      themeLight: params.get("light") ?? "carta",
      replyFont: params.get("read") ?? "theme",
    });
    const change = (patch: Partial<typeof settings>) => {
      const next = { ...settings, ...patch };
      setSettings(next);
      applyAppearance(next);
    };
    applyAppearance(settings, { syncNative: false });
    return (
      <div className="flex h-screen gap-0 bg-background-full text-text-primary">
        <aside className="flex w-56 flex-col gap-1 bg-background-secondary-default p-3">
          <p className="px-2 pb-2 text-body-medium">Thock</p>
          {["Nuova chat", "Refactor del parser", "Temi multipli", "Homelab: rack 2U"].map((title, i) => (
            <div
              key={title}
              className={
                i === 2
                  ? "rounded-lg bg-sel px-2 py-1.5 text-body-2-regular text-sel-fg"
                  : "rounded-lg px-2 py-1.5 text-body-2-regular text-text-secondary hover:bg-background-secondary-hover"
              }
            >
              {title}
            </div>
          ))}
        </aside>
        <main className="flex min-w-0 flex-1 flex-col gap-4 overflow-auto bg-background-primary-default p-6">
          <div className="flex justify-end">
            <div className="w-fit max-w-[72%] rounded-xl bg-bubble-user px-3.5 py-2.5 text-body-regular text-bubble-user-foreground">
              Puoi aggiungere i temi multipli a Thock?
            </div>
          </div>
          <Markdown
            workspacePath="/tmp"
            text={"Ecco il piano, **in tre passi**:\n\n1. Un file JSON per tema\n2. Un solo pezzo di codice che applica i token\n3. Le miniature in *Aspetto*\n\n```ts\napplyAppearance({ theme: \"dark\", themeDark: \"grafite\" });\n```"}
          />
          <div className="flex items-center gap-2">
            <Button variant="primary" size="small">Approva</Button>
            <Button variant="secondary" size="small">Annulla</Button>
            <span className="ml-2 flex gap-1 text-body-2-regular text-text-tertiary">
              <Kbd>⌘</Kbd>
              <Kbd>K</Kbd>
            </span>
            <span className="ml-2 rounded-md border border-warn-line bg-warn-bg px-2 py-1 text-body-2-regular text-warn">
              In attesa di te
            </span>
          </div>
          <div className="flex w-full max-w-[760px] flex-col gap-2">
            <SettingsSectionLabel>Aspetto</SettingsSectionLabel>
            <SettingsCard>
              <SettingsRow label="Modalità" description={settings.theme} />
              <ThemePicker
                anchor="themeDark"
                label="Tema per lo scuro"
                scheme="dark"
                selectedId={settings.themeDark}
                classicName="Classico"
                onSelect={(themeDark) => change({ themeDark })}
              />
              <ThemePicker
                anchor="themeLight"
                label="Tema per il chiaro"
                scheme="light"
                selectedId={settings.themeLight}
                classicName="Classico"
                onSelect={(themeLight) => change({ themeLight })}
              />
            </SettingsCard>
          </div>
        </main>
      </div>
    );
  }

  createRoot(document.getElementById("fixture")!).render(<Bench />);
}

void main();
