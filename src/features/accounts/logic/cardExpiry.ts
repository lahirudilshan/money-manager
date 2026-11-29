/**
 * Formats a card expiry as the user types: digits only, "MM/YY", with the
 * slash inserted automatically once the month is complete.
 *
 * `prev` is the field's previous value — when the user is deleting we don't
 * re-add the slash, otherwise backspacing "12/" would bounce straight back.
 */
export function formatExpiryInput(next: string, prev = ''): string {
  let digits = next.replace(/\D/g, '').slice(0, 4);
  const deleting = next.length < prev.length;

  // A first digit of 2–9 can only be a single-digit month: "4" → "04".
  if (!deleting && digits.length === 1 && digits > '1') digits = `0${digits}`;

  if (digits.length < 2) return digits;
  if (digits.length === 2) return deleting ? digits : `${digits}/`;
  return `${digits.slice(0, 2)}/${digits.slice(2)}`;
}
