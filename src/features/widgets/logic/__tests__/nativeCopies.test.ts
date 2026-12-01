import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * ActivityKit pairs a Live Activity with its widget UI by the attributes type
 * NAME, and the widget reads the same Codable JSON the app writes — so the
 * shared Swift file is compiled into the app, the widget extension and the
 * Expo module, and every copy must be identical.
 */
const root = join(__dirname, '../../../../..');
const read = (path: string) => readFileSync(join(root, path), 'utf8');

describe('shared Swift copies', () => {
  it('DaylyDetectShared.swift: module copy matches the plugin source', () => {
    expect(read('modules/dayly-widgets/ios/DaylyDetectShared.swift')).toBe(
      read('plugins/ios/ReminderWidgets/DaylyDetectShared.swift'),
    );
  });

  it('DaylyReminderShared.swift: module copy matches the plugin source', () => {
    expect(read('modules/reminder-alarms/ios/DaylyReminderShared.swift')).toBe(
      read('plugins/ios/ReminderWidgets/DaylyReminderShared.swift'),
    );
  });

  it('the JS card keys match the Swift DetectCard fields', () => {
    const swift = read('plugins/ios/ReminderWidgets/DaylyDetectShared.swift');
    const block = swift.slice(swift.indexOf('public struct DetectCard'), swift.indexOf('public init(id: String, title'));
    const fields = [...block.matchAll(/public var (\w+):/g)].map((m) => m[1]).sort();
    expect(fields).toEqual(
      ['amount', 'canLog', 'createdAt', 'credit', 'detail', 'exact', 'id', 'symbol', 'target', 'title'].sort(),
    );
  });
});
