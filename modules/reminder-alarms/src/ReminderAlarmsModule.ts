import { NativeModule, requireOptionalNativeModule } from 'expo-modules-core';

export type AlarmAuthorization = 'notDetermined' | 'denied' | 'authorized' | 'unsupported';

export interface NativeAlarm {
  key: string;
  reminderId: string;
  occurrenceAt: number;
  fireAt: number;
  title: string;
  snoozeMin: number;
}

/** An alarm we scheduled whose time passed and that is no longer on the phone: it was stopped. */
export interface StoppedAlarm {
  reminderId: string;
  occurrenceAt: number;
  fireAt: number;
}

/** A notification button pressed while the app may not have been running. */
export interface NativeAck {
  reminderId: string;
  occurrenceAt: number;
  kind: 'gotit' | 'snooze';
  at: number;
  /** Snooze only: when it rings again, epoch ms. */
  until?: number;
}

export interface ActivityItem {
  title: string;
  at: number;
  end: number | null;
  /** 'now' | 'upcoming' */
  state: string;
  /** e.g. "Every day" — the second line. */
  detail: string;
}

declare class ReminderAlarmsModule extends NativeModule {
  /** iOS 26+ with AlarmKit in the build. */
  alarmsSupported(): boolean;
  alarmAuthorization(): AlarmAuthorization;
  requestAlarmAuthorization(): Promise<AlarmAuthorization>;
  /** Replace every alarm this app scheduled with `alarms`. Returns how many are set. */
  syncAlarms(alarms: NativeAlarm[]): Promise<number>;
  /** Stop and cancel the alarms of one occurrence (Got it inside the app). */
  stopOccurrence(reminderId: string, occurrenceAt: number): void;
  /** Alarms that rang and were stopped since the last call. Each is reported once. */
  takeStoppedAlarms(): StoppedAlarm[];
  /** Got it / snooze pressed on a notification since the last call. Each is reported once. */
  takeAcks(): NativeAck[];
  /** Hand the widgets their list (JSON) and ask WidgetKit to redraw. */
  setWidgetData(json: string): void;
  /** Show, update or (null) end the next-reminder Live Activity. */
  setLiveActivity(item: ActivityItem | null): void;
}

/** Null in a build made before this module was added. */
export default requireOptionalNativeModule<ReminderAlarmsModule>('ReminderAlarms');
