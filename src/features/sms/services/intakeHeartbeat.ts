import { File, Paths } from 'expo-file-system';
import { parseHeartbeat, type IntakeHeartbeat } from '~/features/sms/logic/smsIntakeHealth';

/** Shared with `DaylyIntakeHeartbeat.fileName` in the Swift intent. */
export const HEARTBEAT_FILE = '.sms-intake-heartbeat.json';

/** What the "Send Message to Dayly" action last recorded, or null if it never ran. */
export function readIntakeHeartbeat(): IntakeHeartbeat | null {
  try {
    const file = new File(Paths.document, HEARTBEAT_FILE);
    return file.exists ? parseHeartbeat(file.textSync()) : null;
  } catch {
    return null;
  }
}
