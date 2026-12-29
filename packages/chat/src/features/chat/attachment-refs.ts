/**
 * What is attached to a message, the short name each thing has ("Photo 1"),
 * and how the sentence points at it.
 *
 * In text a photo or a long paste is cited as `[Photo 1]`, a file as its
 * `@/path` mention. Such a token is a reference only while something with that
 * name is attached; otherwise it is plain text. The prompt says what every
 * name stands for: a paste carries it on its own tag, photos and files are
 * listed in a short block, so any engine can tell which one "Photo 1" is.
 */

import type { TFunction } from "i18next";
import { readAgentMessage, type Sender } from "./handoff/agent-message.ts";
import { splitPastedTexts, withPastedTexts, type CitedChat, type PastedText } from "./pasted-text.ts";

export interface AttachmentRef {
  kind: "text" | "image" | "file";
  /** Id of the paste, reference of the image, path of the file. */
  id: string;
  name: string;
  /** How the sentence cites it. */
  token: string;
  /** The chat a text is about: only its name is shown. */
  chat?: CitedChat;
  /** What the pointer reads on its chip. */
  hint?: string;
  /** Said on the chip when the agent does not get what the chat says. */
  unread?: string;
}

export interface AttachmentLabels {
  image: (n: number) => string;
  text: (n: number) => string;
  /** The handover of another chat. */
  summary: string;
}

export function attachmentLabels(t: TFunction): AttachmentLabels {
  return {
    image: (n) => t("chat.photoName", { n }),
    text: (n) => t("chat.textName", { n }),
    summary: t("chat.freshStart.summary"),
  };
}

/** Absolute-path mention: `@/plain/path` or `@"/quoted/path with spaces"`. */
const MENTION = String.raw`@(?:"(\/[^"]+)"|(\/[^\s@]+))`;

/**
 * Mention token for a path: quoted when it contains whitespace.
 *
 * The mention grammar and `resolveFilePath` speak one canonical form: a
 * `/`-rooted, forward-slash absolute path. Windows `C:\Users\x` becomes
 * `/C:/Users/x` (the prefix `resolveFilePath` strips on the way back to the
 * filesystem). Without the leading `/` the token is not a mention at all: it
 * would never render as a chip.
 */
export function mentionToken(path: string): string {
  const slashed = path.trim().replace(/\\/g, "/");
  const mentionPath = slashed.startsWith("/") ? slashed : `/${slashed}`;
  return /\s/.test(mentionPath) ? `@"${mentionPath}"` : `@${mentionPath}`;
}

export function pathName(path: string): string {
  const trimmed = path.replace(/[/\\]+$/, "");
  return trimmed.slice(Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\")) + 1) || path;
}

/** A name nobody in `taken` has, numbered after `after` others. */
export function freeName(label: (n: number) => string, taken: ReadonlySet<string>, after = 0): string {
  let n = after + 1;
  while (taken.has(label(n))) n += 1;
  return label(n);
}

/** Every attachment with its name, in the order of the pile. Names already
 *  given are kept; the rest (older messages) are numbered around them. */
export function attachmentRefs(
  { images, names, texts, files }: {
    images: readonly string[];
    /** Name of each image, by position. */
    names?: readonly (string | undefined)[];
    texts: readonly PastedText[];
    files: readonly string[];
  },
  labels: AttachmentLabels,
): AttachmentRef[] {
  const taken = new Set<string>();
  for (const name of [...(names ?? []), ...texts.map((text) => text.name)]) if (name) taken.add(name);
  const used = new Set<string>();
  const nameOf = (given: string | undefined, label: (n: number) => string, after: number) => {
    const name = given && !used.has(given) ? given : freeName(label, taken, after);
    taken.add(name);
    used.add(name);
    return name;
  };
  const cited = (kind: "text" | "image", id: string, name: string): AttachmentRef => ({ kind, id, name, token: `[${name}]` });
  return [
    ...texts.map((text, i): AttachmentRef => ({
      ...cited("text", text.id, nameOf(
        text.name ?? (text.summary && !taken.has(labels.summary) ? labels.summary : undefined),
        labels.text,
        text.summary ? 0 : i - texts.slice(0, i).filter((other) => other.summary || other.chat).length,
      )),
      ...(text.chat ? { chat: text.chat } : {}),
    })),
    ...images.map((image, i) => cited("image", image, nameOf(names?.[i], labels.image, i))),
    ...files.map((path): AttachmentRef => ({ kind: "file", id: path, name: pathName(path), token: mentionToken(path) })),
  ];
}

export interface TextPiece {
  /** As written. */
  text: string;
  /** What it cites, when it is attached. */
  ref?: AttachmentRef;
  /** A mentioned file, attached or not. */
  path?: string;
}

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The text cut at its references and file mentions. The pieces joined are
 *  always the text itself. */
export function splitReferences(text: string, refs: readonly AttachmentRef[]): TextPiece[] {
  if (!text.includes("@") && !text.includes("[")) return text ? [{ text }] : [];
  const byToken = new Map(refs.map((ref) => [ref.token, ref]));
  const tokens = [...byToken.values()]
    .sort((a, b) => b.token.length - a.token.length)
    // An attached path must not claim the start of a longer one.
    .map((ref) => escapeRegExp(ref.token) + (ref.kind === "file" ? String.raw`(?=[.,;:!?)\]]*(?:\s|$))` : ""));
  const known = tokens.length ? `(?:${tokens.join("|")})|` : "";
  const pieces: TextPiece[] = [];
  let last = 0;
  for (const match of text.matchAll(new RegExp(known + MENTION, "g"))) {
    if (match.index > last) pieces.push({ text: text.slice(last, match.index) });
    const token = match[0];
    const ref = byToken.get(token);
    const path = ref ? (ref.kind === "file" ? ref.id : undefined) : (match[1] ?? match[2]);
    pieces.push({ text: token, ...(ref ? { ref } : {}), ...(path ? { path } : {}) });
    last = match.index + token.length;
  }
  if (last < text.length) pieces.push({ text: text.slice(last) });
  return pieces;
}

/** What leaves with `text`. A chat shows nowhere but in the sentence: once its
 *  name is gone from there, nothing of it may leave unseen. */
export function sentWith(text: string, refs: readonly AttachmentRef[]): AttachmentRef[] {
  const named = new Set(splitReferences(text, refs).map((piece) => piece.ref?.id));
  return refs.filter((ref) => !ref.chat || named.has(ref.id));
}

/** The text without the references to a removed attachment, and without the
 *  double space each would leave. */
export function withoutReference(text: string, ref: AttachmentRef): string {
  let out = "";
  let gone = false;
  for (const piece of splitReferences(text, [ref])) {
    if (piece.ref) {
      gone = true;
      continue;
    }
    let next = piece.text;
    if (gone) {
      gone = false;
      if (next.startsWith(" ") && (out === "" || /\s$/.test(out))) next = next.slice(1);
      else if (out.endsWith(" ") && /^[\n.,;:!?)]/.test(next)) out = out.slice(0, -1);
    }
    out += next;
  }
  return out;
}

/** The text as it reads, with names in place of references. */
export function withNames(text: string, refs: readonly AttachmentRef[]): string {
  return splitReferences(text, refs).map((piece) => piece.ref?.name ?? piece.text).join("");
}

/** A sent message as the user copies it: chats by their name, and the pasted
 *  texts, which are the user's own words. */
export function shownText({ text, texts }: SentPrompt): string {
  const chats = texts.flatMap(({ id, name, chat }): AttachmentRef[] =>
    chat && name ? [{ kind: "text", id, name, token: `[${name}]`, chat }] : []);
  return [withNames(text, chats), ...texts.filter((pasted) => !pasted.chat).map((pasted) => pasted.text)].join("\n\n");
}

/** What the prompt history keeps: a photo does not come back with its
 *  sentence, so its reference stays as words. Nothing but references is
 *  nothing to keep. */
export function historyText(text: string, refs: readonly AttachmentRef[]): string {
  if (splitReferences(text, refs).every((piece) => piece.ref || !piece.text.trim())) return "";
  return withNames(text, refs.filter((ref) => ref.kind !== "file"));
}

/** The prompt to send: what was typed, what the names stand for, the pastes.
 *  `lead` opens a message with nothing typed (the chat list shows it as
 *  title); without one the references do. */
export function composePrompt(
  typed: string,
  refs: readonly AttachmentRef[],
  texts: readonly PastedText[],
  lead?: string,
): string {
  if (refs.length === 0) return typed;
  const body = typed.trim() ? typed : (lead ?? refs.filter((ref) => !ref.chat).map((ref) => ref.token).join(" "));
  const leaving = new Set(sentWith(body, refs).map((ref) => ref.id));
  const sent = texts.filter((text) => !text.chat || leaving.has(text.id));
  const images = refs.filter((ref) => ref.kind === "image");
  const files = refs.filter((ref) => ref.kind === "file");
  const cited = splitReferences(body, images).some((piece) => piece.ref);
  const lines = [
    // Every engine gets the images in this order, right with the message.
    ...(cited ? images.map((ref, i) => `${ref.token}: attached image ${i + 1}`) : []),
    ...files.map((ref) => `file: ${ref.id}`),
  ];
  const id = crypto.randomUUID().slice(0, 8);
  const head = lines.length
    ? `${body}\n\n<attachments id="${id}">\n${lines.join("\n")}\n</attachments id="${id}">`
    : body;
  const nameById = new Map(refs.map((ref) => [ref.id, ref.name]));
  return withPastedTexts(head, sent.map((text) => ({ ...text, name: nameById.get(text.id) })), "");
}

/** Only at the end, where `composePrompt` puts it: the same words written in
 *  the message are the user's own. */
const BLOCK = /(?:\r?\n){0,2}<attachments id="([\w-]+)">\r?\n([\s\S]*?)\r?\n<\/attachments id="\1">\s*$/;

export interface SentPrompt {
  text: string;
  texts: PastedText[];
  /** Name of each image, by position. */
  names: (string | undefined)[];
  files: string[];
  /** The chat whose agent wrote it, when the user did not. */
  from?: Sender;
}

/** A sent message back into what was typed and what was attached. */
export function readPrompt(prompt: string): SentPrompt {
  const written = readAgentMessage(prompt);
  // Its words as they are: nothing in them is an attachment.
  if (written) return { ...written, texts: [], names: [], files: [] };
  const { text, texts } = splitPastedTexts(prompt);
  const names: (string | undefined)[] = [];
  const files: string[] = [];
  const block = text.includes("<attachments id=") ? BLOCK.exec(text) : null;
  if (!block) return { text, texts, names, files };
  for (const line of block[2].split(/\r?\n/)) {
    const image = /^\[(.+)\]: attached image (\d{1,3})$/.exec(line);
    if (image) names[Number(image[2]) - 1] = image[1];
    else if (line.startsWith("file: ")) files.push(line.slice(6));
    // Not ours after all: show the message as it is.
    else return { text, texts, names: [], files: [] };
  }
  return { text: text.slice(0, block.index), texts, names, files };
}

/** The attachments of a sent message. An image the engine's history lost
 *  keeps its place, with no reference to load. */
export function sentRefs(sent: SentPrompt, images: readonly string[], labels: AttachmentLabels): AttachmentRef[] {
  const count = Math.max(images.length, sent.names.length);
  return attachmentRefs(
    {
      images: Array.from({ length: count }, (_, i) => images[i] ?? `missing:${i}`),
      names: Array.from(sent.names),
      texts: sent.texts,
      files: sent.files,
    },
    labels,
  );
}
