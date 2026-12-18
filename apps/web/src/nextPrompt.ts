// Only offer short, explicitly labeled prompts at the end of a reply.
export function nextPrompt(reply: string) {
  const tail = reply
    .trimEnd()
    .slice(-1000)
    .replace(/\n```(?:text|prompt)?\n([^\n]+)\n```$/i, '\n$1');
  const match = tail.match(
    /(?:^|\n)[ \t#*_-]*(?:(?:suggested|recommended)(?: next)? prompt|next prompt|follow-up prompt|try asking|you (?:can|could) ask(?: next)?)[*_ \t]*(?:[:：][* \t]*\n?|\n)\s*>?[ \t]*([^\n]{1,320})$/i,
  );
  if (!match) return;
  const text = match[1]
    .trim()
    .replace(/^(?:"(.+)"|“(.+)”|`(.+)`)$/, '$1$2$3')
    .trim();
  if (text && !/[\u0000-\u001f\u202a-\u202e\u2066-\u2069]/.test(text)) return text;
}
