import { memo, useEffect, useState } from "react";
import { ipc } from "@thock/ipc";
import { githubAvatarPixelSize } from "@thock/ipc/github-avatar";
import { kx } from "@thock/ui/kit/primitives";

const SIZE = 17;
const MAX_KEPT = 500;
const PASTELS = ["bg-[#f0b48f]", "bg-[#9fc1f2]", "bg-[#a5d8ac]", "bg-[#d9b8f0]", "bg-[#f0c97a]", "bg-[#8fd3d6]"];

/** The GitHub login written in the address GitHub gives to those who hide
 *  theirs; any other address says nothing, and nothing is asked for it. */
export function githubLogin(email: string): string | null {
  return /^(?:\d+\+)?([a-z\d](?:[a-z\d-]*[a-z\d])?)@users\.noreply\.github\.com$/i.exec(email.trim())?.[1] ?? null;
}

export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const letters = words.length > 1 ? [words[0], words[words.length - 1]] : words;
  return letters.map((word) => [...word][0]).join("").toUpperCase() || "?";
}

const pictures = new Map<string, Promise<string | null>>();

/** One question per person, answered by the backend's own cache; none when the
 *  setting is off. A failure is asked again the next time. */
function pictureOf(login: string): Promise<string | null> {
  const known = pictures.get(login);
  if (known) return known;
  const asked = ipc.getAppSettings()
    .then((settings) => (settings.githubAvatars === false ? null : ipc.gitWorkspaceAvatar(login, githubAvatarPixelSize(20))))
    .then((picture) => {
      if (picture === null) pictures.delete(login);
      return picture;
    })
    .catch(() => {
      pictures.delete(login);
      return null;
    });
  if (pictures.size >= MAX_KEPT) pictures.clear();
  pictures.set(login, asked);
  return asked;
}

export const AuthorAvatar = memo(function AuthorAvatar({ name, email, size = SIZE }: { name: string; email: string; size?: number }) {
  const login = githubLogin(email);
  const [picture, setPicture] = useState<string | null>(null);
  useEffect(() => {
    setPicture(null);
    if (login === null) return;
    let stale = false;
    void pictureOf(login).then((next) => !stale && setPicture(next));
    return () => {
      stale = true;
    };
  }, [login]);
  if (picture) return <img src={picture} alt="" width={size} height={size} className="shrink-0 rounded-full" />;
  const tone = [...email].reduce((sum, letter) => (sum * 31 + letter.codePointAt(0)!) >>> 0, 0) % PASTELS.length;
  return (
    <span aria-hidden style={{ width: size, height: size, fontSize: Math.round(size * 0.4 + 1) }} className={kx("grid shrink-0 place-items-center rounded-full leading-none font-semibold text-[#171717]", PASTELS[tone])}>
      {initials(name)}
    </span>
  );
});
