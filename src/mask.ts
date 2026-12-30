/** Blanks comments and strings while keeping length and line breaks, so offsets still match the original. */
export type Style = 'c' | 'jvm' | 'cs' | 'go' | 'php' | 'python' | 'hash' | 'lua' | 'rust' | 'dash'

const BLOCK = String.raw`\/\*[\s\S]*?(?:\*\/|$)`
const LINE = String.raw`\/\/[^\n]*`
const DOUBLE = String.raw`"[^"\\\n]*(?:\\[\s\S][^"\\\n]*)*"`
const SINGLE = String.raw`'[^'\\\n]*(?:\\[\s\S][^'\\\n]*)*'`
const TRIPLE = String.raw`"""[\s\S]*?(?:"""|$)|'''[\s\S]*?(?:'''|$)`
const pattern = (...parts: string[]) => new RegExp(parts.join('|'), 'g')

const PATTERNS: Record<Style, RegExp> = {
  c: pattern(LINE, BLOCK, DOUBLE, SINGLE),
  jvm: pattern(LINE, BLOCK, TRIPLE, DOUBLE, SINGLE),
  cs: pattern(LINE, BLOCK, String.raw`\$?@\$?"[^"]*(?:""[^"]*)*(?:"|$)`, TRIPLE, DOUBLE, SINGLE),
  go: pattern(LINE, BLOCK, '`[^`]*(?:`|$)', DOUBLE, SINGLE),
  php: pattern(LINE, BLOCK, String.raw`#(?!\[)[^\n]*`, DOUBLE, SINGLE),
  python: pattern(String.raw`#[^\n]*`, TRIPLE, DOUBLE, SINGLE),
  hash: pattern(String.raw`^=begin\b[\s\S]*?(?:^=end\b|(?![\s\S]))`, String.raw`(?<![$\w])#[^\n]*`, DOUBLE, SINGLE),
  lua: pattern(String.raw`--\[\[[\s\S]*?(?:\]\]|$)`, String.raw`--[^\n]*`, DOUBLE, SINGLE),
  dash: pattern(String.raw`\{-[\s\S]*?(?:-\}|$)`, String.raw`--[^\n]*`, DOUBLE),
  // A lone quote starts a lifetime, so only a closed single character counts as text.
  rust: pattern(LINE, BLOCK, String.raw`\bb?r(#*)"[\s\S]*?(?:"\1|$)`, String.raw`"[^"\\]*(?:\\[\s\S][^"\\]*)*(?:"|$)`, String.raw`'(?:\\[^\n]{1,10}?|[^\\'\n])'`),
}
PATTERNS.hash = new RegExp(PATTERNS.hash.source, 'gm')

export const mask = (source: string, style: Style) => source.replace(PATTERNS[style], (text) => text.replace(/[^\n]/g, ' '))
