// Replace with the shared detector when the service exports it.
export function looksLikeSecret(text: string) {
  return /\b(?:sk[-_]|gh[pousr]_|github_pat_|xox[baprs]-|AIza|AKIA)[\w-]{16,}|\b(?:[\w]*API_KEY|TOKEN|SECRET)\s*[:=]\s*["']?[^\s"']{12,}/i.test(
    text,
  );
}
