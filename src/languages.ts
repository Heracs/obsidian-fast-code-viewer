import { LRLanguage, StreamLanguage, type Language } from "@codemirror/language";
import { perl } from "@codemirror/legacy-modes/mode/perl";
import { shell } from "@codemirror/legacy-modes/mode/shell";
import { parser as javascript } from "@lezer/javascript";
import { parser as python } from "@lezer/python";
import { parser as yaml } from "@lezer/yaml";
import type { HighlightLanguage } from "./file-types";

type CodeLanguage = Exclude<HighlightLanguage, "xml" | "json">;

// Ship the grammars offline, but configure each language only on first use.
// Only language definitions are shared. Each reader owns its parse state.
const create: Record<CodeLanguage, () => Language> = {
  python: () => LRLanguage.define({ name: "python", parser: python }),
  perl: () => StreamLanguage.define(perl),
  shell: () => StreamLanguage.define(shell),
  javascript: () => LRLanguage.define({ name: "javascript", parser: javascript }),
  jsx: () => LRLanguage.define({ name: "jsx", parser: javascript.configure({ dialect: "jsx" }) }),
  typescript: () => LRLanguage.define({ name: "typescript", parser: javascript.configure({ dialect: "ts" }) }),
  tsx: () => LRLanguage.define({ name: "tsx", parser: javascript.configure({ dialect: "jsx ts" }) }),
  yaml: () => LRLanguage.define({ name: "yaml", parser: yaml }),
};
const definitions = new Map<CodeLanguage, Language>();

export function codeLanguage(name: CodeLanguage): Language {
  const cached = definitions.get(name);
  if (cached) return cached;
  const language = create[name]();
  definitions.set(name, language);
  return language;
}
