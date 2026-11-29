/**
 * Hide every run of 6+ digits (account, card, reference numbers) but its last
 * four — enough for the model to see "an account ending 7605", nothing more.
 * Masked characters already in the text (376657*****3055) are kept as-is apart
 * from their visible prefix.
 */
export function maskNumbers(text: string): string {
  return text.replace(/\d[\d*Xx•]{5,}/g, (run) => `${'•'.repeat(Math.max(0, run.length - 4))}${run.slice(-4)}`);
}
