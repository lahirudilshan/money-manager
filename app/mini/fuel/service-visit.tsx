import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams } from 'expo-router';
import React, { useMemo, useState } from 'react';
import { Alert, Pressable, View } from 'react-native';
import {
  BottomSheet,
  Button,
  Divider,
  GradientButton,
  Label,
  Row,
  Surface,
  Text,
} from '~/shared/components/ui';
import { AmountField, Field, PillSelect } from '~/shared/components/forms';
import { DatePickerField } from '~/shared/components/DatePickerField';
import { AiScanCard, type ReadOutcome } from '~/features/ai/components/AiScanCard';
import { SERVICE_KIND_LABEL, type ServiceKind } from '~/db/schema';
import { vehicleServiceRepo } from '~/db/repositories';
import { vehicleItems, vehicleMaintenancePlan } from '~/features/fuel/services/maintenanceReminders';
import { describePart, partFor } from '~/features/fuel/logic/maintenanceGuide';
import {
  autoTitle,
  canAddToSchedule,
  coveredKeys,
  detectPart,
  suggestItemKey,
  type DraftLine,
  type LineKind,
} from '~/features/fuel/logic/serviceVisit';
import {
  addCustomScheduleItem,
  loadVisit,
  readInvoice,
  removeVisit,
  saveVisit,
} from '~/features/fuel/services/serviceVisits';
import { SuggestionChips } from '~/features/fuel/components/SuggestionChips';
import { formatAmountInput, formatMoney, parseAmount } from '~/shared/lib/money';
import { useModalClose } from '~/shared/hooks/useModalClose';
import { useAppActions, useAppSelector } from '~/store/useAppStore';
import { useTheme } from '~/shared/theme/ThemeProvider';

/** A line while it is being edited — the numbers stay text until saved. */
interface EditLine extends DraftLine {
  id: string;
  qtyText: string;
  priceText: string;
  /** Came from the AI read and has not been touched — shown with a marker. */
  fromAi: boolean;
  /**
   * "Counts as" was chosen — by the user, or on a saved/AI-read line. Until
   * then it follows the name as it is typed, so "Air filter" → "Air filter
   * cabin" moves from the engine air filter to the A/C one instead of sticking.
   */
  keyPicked: boolean;
}

/** The "Other" chip at the end of the also-done list — never a schedule key. */
const OTHER_KEY = '__other__';

const KIND_OPTIONS: { key: LineKind; label: string }[] = [
  { key: 'part', label: 'Part' },
  { key: 'fluid', label: 'Oil / fluid' },
  { key: 'labour', label: 'Labour' },
  { key: 'other', label: 'Other' },
];

/** The "Counts as" choice that turns a bill line into a new schedule item. */
const NEW_SERVICE_KEY = '__new_service__';

let lineSeq = 0;
const toEdit = (line: DraftLine, fromAi = false): EditLine => ({
  ...line,
  id: `l${(lineSeq += 1)}`,
  qtyText: String(line.quantity),
  priceText: line.unitPriceMinor ? String(line.unitPriceMinor / 100) : '',
  fromAi,
  keyPicked: line.name.trim().length > 0,
});

/**
 * One garage visit: what was done, what it cost, and which schedule items it
 * counts as.
 *
 * The invoice photo is the fast path — AI copies the lines and guesses what
 * each one is — but every guess is shown as a chip the user can tap to fix,
 * and everything can be typed by hand with no photo or no AI at all.
 */
export default function ServiceVisitSheet() {
  const { colors, space, radius } = useTheme();
  const closeModal = useModalClose();
  const vehicles = useAppSelector((s) => s.vehicles);
  const currency = useAppSelector((s) => s.currency);
  const { refreshMiniAppData } = useAppActions();
  const { vehicle: vehicleId, id } = useLocalSearchParams<{ vehicle?: string; id?: string }>();

  const vehicle = vehicles.find((v) => v.id === vehicleId) ?? vehicles[0];
  const existing = useMemo(
    () => (vehicle && id ? (vehicleServiceRepo.byVehicle(vehicle.id).find((s) => s.id === id) ?? null) : null),
    [vehicle, id],
  );
  const initial = useMemo(
    () => (vehicle && existing ? loadVisit(vehicle, existing) : null),
    [vehicle, existing],
  );
  // Bumped when a bill line is added to the schedule, so the list includes it.
  const [scheduleVersion, setScheduleVersion] = useState(0);
  const schedule = useMemo(
    () => (vehicle ? vehicleItems(vehicle) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [vehicle, scheduleVersion],
  );
  /** The bill line being added to the schedule, with its form. */
  const [adding, setAdding] = useState<{
    lineId: string;
    title: string;
    km: string;
    months: string;
    /** Where the form opened: under the bill line, or in the "Other" panel. */
    from: 'line' | 'other';
  } | null>(null);
  const [showOther, setShowOther] = useState(false);
  const [otherName, setOtherName] = useState('');
  const unit = vehicle?.odometerUnit ?? 'km';

  const [imageUri, setImageUri] = useState<string | null>(initial?.imageUri ?? null);
  const [servicedAt, setServicedAt] = useState<Date>(initial?.servicedAt ?? new Date());
  const [odometer, setOdometer] = useState(
    initial?.odometer != null ? String(Math.round(initial.odometer)) : '',
  );
  const [kind, setKind] = useState<ServiceKind>(initial?.kind ?? 'service');
  /*
   * The title writes itself from the visit (see `autoTitle`) and keeps up as
   * lines, kind and odometer change — until the user types their own. A saved
   * visit keeps the title it has. Clearing the field hands it back.
   */
  const [title, setTitle] = useState(initial?.title ?? '');
  const [titleTyped, setTitleTyped] = useState(Boolean(initial?.title));
  const [cost, setCost] = useState(
    initial?.costMinor ? formatAmountInput(String(initial.costMinor / 100)) : '',
  );
  /** The latest odometer Dayly knows, as a hint for a new visit's reading. */
  const lastReading = useMemo(
    () => (vehicle && !existing ? vehicleMaintenancePlan(vehicle).currentOdometer : null),
    [vehicle, existing],
  );
  const [note, setNote] = useState(initial?.note ?? '');
  const [lines, setLines] = useState<EditLine[]>(() => (initial?.lines ?? []).map((l) => toEdit(l)));
  const [extraKeys, setExtraKeys] = useState<string[]>(initial?.extraKeys ?? []);
  const [openLine, setOpenLine] = useState<string | null>(null);
  /*
   * What is folded away to keep the form short. Only the date, odometer, the
   * bill lines and the total are asked up front; the title writes itself, and
   * a line's type / brand / grade and the "also done" list open on demand.
   */
  const [editingTitle, setEditingTitle] = useState(false);
  const [lineMore, setLineMore] = useState<string | null>(null);
  const [alsoOpen, setAlsoOpen] = useState(false);


  if (!vehicle) {
    return (
      <BottomSheet visible asRoute onClose={closeModal} title="Service visit">
        <Text tone="muted">Add a vehicle first.</Text>
      </BottomSheet>
    );
  }

  const titleOf = (key: string) => schedule.find((i) => i.key === key)?.title ?? null;
  const lineKeys = new Set(lines.map((l) => l.itemKey).filter(Boolean));
  const otherLines = lines.filter((l) => l.name.trim() && !l.itemKey);
  const covered = coveredKeys(lines, extraKeys);
  // Ticked by hand (not already covered by a bill line), plus "Other" jobs.
  const alsoCount = extraKeys.filter((k) => !lineKeys.has(k)).length + otherLines.length;
  const alsoShown = alsoOpen || alsoCount > 0;
  const linesTotal = lines.reduce(
    (sum, l) => sum + (Number.parseFloat(l.qtyText) || 1) * (parseAmount(l.priceText) ?? 0),
    0,
  );
  const aiLines = lines.filter((l) => l.fromAi).length;
  const paperwork = kind === 'insurance' || kind === 'licence';
  const odoNumber = Number.parseFloat(odometer.replace(/[,\s]/g, ''));
  const suggestedTitle = autoTitle(
    kind,
    covered.map((k) => schedule.find((i) => i.key === k)).filter((i) => !!i),
    { odometer: Number.isFinite(odoNumber) ? odoNumber : null, lines, serviceKm: vehicle.serviceIntervalKm },
  );

  async function readPhoto(uri: string): Promise<ReadOutcome> {
    if (!vehicle) return { ok: false, error: 'Add a vehicle first.' };
    const result = await readInvoice(uri, vehicle);
    if (!result.ok) return result;
    const inv = result.invoice;
    setLines(inv.lines.map((l) => toEdit(l, true)));
    if (inv.date) setServicedAt(inv.date);
    if (inv.odometer != null) setOdometer(String(Math.round(inv.odometer)));
    if (inv.totalMinor != null) setCost(formatAmountInput(String(inv.totalMinor / 100)));
    if (inv.garage && !note.trim()) setNote(inv.garage);
    return {
      ok: true,
      note: `Read ${inv.lines.length} line${inv.lines.length === 1 ? '' : 's'}${
        inv.odometer == null ? ' — no odometer on it, please add one' : ''
      }.`,
    };
  }

  function startAdding(line: EditLine, from: 'line' | 'other' = 'line') {
    if (!vehicle) return;
    setAdding({
      from,
      lineId: line.id,
      title: line.name.trim(),
      // AI's guess for this job, else how often the vehicle is serviced.
      km: String(line.suggestEveryKm ?? (vehicle.serviceIntervalKm ? Math.round(vehicle.serviceIntervalKm) : '')),
      months: line.suggestEveryMonths ? String(line.suggestEveryMonths) : '',
    });
  }

  function confirmAdding() {
    if (!vehicle || !adding) return;
    const km = Number.parseFloat(adding.km.replace(/[,\s]/g, ''));
    const months = Number.parseInt(adding.months, 10);
    const everyKm = Number.isFinite(km) && km > 0 ? km : null;
    const everyMonths = Number.isFinite(months) && months > 0 ? months : null;
    if (!adding.title.trim() || (everyKm == null && everyMonths == null)) return;
    const key = addCustomScheduleItem(vehicle, { title: adding.title, everyKm, everyMonths });
    setScheduleVersion((v) => v + 1);
    patchLine(adding.lineId, { itemKey: key, keyPicked: true });
    setAdding(null);
  }

  function patchLine(lineId: string, patch: Partial<EditLine>) {
    setLines((current) =>
      current.map((l) => (l.id === lineId ? { ...l, ...patch, fromAi: false } : l)),
    );
  }

  function addLine() {
    const line = toEdit({
      name: '',
      quantity: 1,
      unitPriceMinor: 0,
      kind: 'part',
      itemKey: '',
      brand: '',
      spec: '',
    });
    setLines((c) => [...c, line]);
    setOpenLine(line.id);
  }

  function renameLine(line: EditLine, name: string) {
    if (!vehicle) return;
    // Until the user picks one, the mapping follows the name as it is typed.
    const itemKey = line.keyPicked ? line.itemKey : suggestItemKey(schedule, name);
    const detected = itemKey ? detectPart(itemKey, vehicle.kind, vehicle.fuelType, name) : null;
    patchLine(line.id, {
      name,
      itemKey,
      brand: line.brand || detected?.brand || '',
      spec: line.spec || detected?.spec || '',
    });
  }

  function toggleExtra(key: string) {
    if (lineKeys.has(key)) return;
    setExtraKeys((c) => (c.includes(key) ? c.filter((k) => k !== key) : [...c, key]));
  }

  function save() {
    if (!vehicle) return;
    const odo = Number.parseFloat(odometer.replace(/[,\s]/g, ''));
    const clean: DraftLine[] = lines
      .filter((l) => l.name.trim())
      .map((l) => ({
        name: l.name.trim(),
        quantity: Number.parseFloat(l.qtyText) || 1,
        unitPriceMinor: parseAmount(l.priceText) ?? 0,
        kind: l.kind,
        itemKey: l.itemKey,
        brand: l.brand,
        spec: l.spec,
      }));
    saveVisit(
      vehicle,
      {
        servicedAt,
        odometer: Number.isFinite(odo) ? odo : null,
        kind,
        title: (titleTyped && title.trim()) || suggestedTitle,
        costMinor: parseAmount(cost) ?? (clean.length > 0 && linesTotal > 0 ? Math.round(linesTotal) : null),
        note: note.trim() || null,
        imageUri,
        // Switched to insurance / licence: the hidden parts are not part of it.
        lines: paperwork ? [] : clean,
        extraKeys: paperwork ? [] : extraKeys.filter((k) => !clean.some((l) => l.itemKey === k)),
      },
      existing?.id,
    );
    refreshMiniAppData();
    closeModal();
  }

  function confirmDelete() {
    if (!vehicle || !existing) return;
    Alert.alert('Delete this visit?', 'Its bill and what it counted as done are removed.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () => {
          removeVisit(vehicle, existing.id);
          refreshMiniAppData();
          closeModal();
        },
      },
    ]);
  }

  /** "Track this on the schedule" — under a bill line, or in the Other panel. */
  function addingForm(line: EditLine) {
    if (!vehicle || !adding) return null;
    return (
                    <View
                      style={{
                        marginHorizontal: space.lg,
                        marginBottom: space.md,
                        padding: space.md,
                        gap: space.md,
                        borderRadius: radius.md,
                        backgroundColor: colors.accentSoft,
                      }}
                    >
                      <Text variant="small">
                        Track this on {vehicle.name}&apos;s schedule. This visit counts as the first one, and
                        Dayly reminds you when the next is due.
                      </Text>
                      <Field
                        label="Name"
                        value={adding.title}
                        onChangeText={(text) => setAdding((a) => (a ? { ...a, title: text } : a))}
                        placeholder="e.g. Full service"
                      />
                      <Row gap={space.sm}>
                        <Field
                          label={`Every (${unit})`}
                          value={adding.km}
                          onChangeText={(text) => setAdding((a) => (a ? { ...a, km: text } : a))}
                          placeholder="e.g. 3000"
                          keyboardType="numeric"
                          style={{ flex: 1 }}
                        />
                        <Field
                          label="Or months"
                          value={adding.months}
                          onChangeText={(text) => setAdding((a) => (a ? { ...a, months: text } : a))}
                          placeholder="e.g. 6"
                          keyboardType="numeric"
                          style={{ flex: 1 }}
                        />
                      </Row>
                      {line.suggestEveryKm ? (
                        <Text variant="caption" tone="secondary">
                          The interval is AI&apos;s suggestion — use what your garage or book says.
                        </Text>
                      ) : null}
                      <Row justify="space-between">
                        <Button label="Cancel" variant="ghost" onPress={() => setAdding(null)} />
                        <Button
                          label="Add to schedule"
                          icon="add"
                          variant="secondary"
                          disabled={!adding.title.trim() || !(adding.km.trim() || adding.months.trim())}
                          onPress={confirmAdding}
                        />
                      </Row>
                    </View>
    );
  }

  function addOther() {
    const name = otherName.trim();
    if (!name) return;
    setLines((c) => [
      ...c,
      toEdit({ name, quantity: 1, unitPriceMinor: 0, kind: 'other', itemKey: '', brand: '', spec: '' }),
    ]);
    setOtherName('');
  }

  const hasContent = (titleTyped && title.trim()) || lines.length > 0 || extraKeys.length > 0 || Boolean(imageUri);

  return (
    <BottomSheet
      visible
      asRoute
      onClose={closeModal}
      title={existing ? 'Edit visit' : 'Add a service visit'}
      eyebrow={vehicle.name}
      icon="construct"
      iconColor={colors.completed}
      scroll
      footer={
        <GradientButton
          label={existing ? 'Save changes' : 'Save visit'}
          icon="checkmark"
          onPress={save}
          disabled={!hasContent}
        />
      }
    >
      {/* The invoice first: one photo fills most of the form. */}
      <AiScanCard
        label="INVOICE OR JOB CARD"
        title="Scan the bill"
        hint="AI fills in the parts, prices, date and odometer. You check each line."
        value={imageUri}
        onChange={setImageUri}
        onRead={readPhoto}
        hasData={lines.length > 0}
        viewTitle={vehicle ? `${vehicle.name} · garage bill` : 'Garage bill'}
        viewDate={servicedAt}
        deleteOnReplace={!existing}
      />

      <View style={{ gap: space.md }}>
        <Label>THE VISIT</Label>
        <DatePickerField label="Date" value={servicedAt} onChange={setServicedAt} />
        <Field
          label={`Odometer reading (${unit})`}
          value={odometer}
          onChangeText={setOdometer}
          placeholder={lastReading != null ? `Last logged: ${Math.round(lastReading).toLocaleString()}` : 'e.g. 48200'}
          keyboardType="numeric"
        />
        {covered.length > 0 && !Number.isFinite(odoNumber) ? (
          <Text variant="caption" color={colors.pending} style={{ fontWeight: '700', marginTop: -8 }}>
            Add the odometer reading — without it the schedule cannot count the next{' '}
            {covered.length === 1 ? 'job' : 'jobs'} from this visit.
          </Text>
        ) : null}
        <PillSelect
          label="Kind"
          options={(Object.keys(SERVICE_KIND_LABEL) as ServiceKind[]).map((key) => ({
            key,
            label: SERVICE_KIND_LABEL[key],
          }))}
          selectedKey={kind}
          onSelect={(key) => setKind(key as ServiceKind)}
        />
        {editingTitle || titleTyped ? (
          <>
            <Field
              label="Title"
              value={titleTyped ? title : suggestedTitle}
              onChangeText={(text) => {
                setTitle(text);
                setTitleTyped(text.trim().length > 0);
              }}
              placeholder={suggestedTitle}
              autoFocus={editingTitle && !titleTyped}
            />
            <Pressable
              onPress={() => {
                setTitle('');
                setTitleTyped(false);
                setEditingTitle(false);
              }}
              hitSlop={8}
            >
              <Text variant="caption" tone="accent" style={{ fontWeight: '700' }}>
                Use the automatic title: {suggestedTitle}
              </Text>
            </Pressable>
          </>
        ) : (
          <Pressable
            onPress={() => setEditingTitle(true)}
            accessibilityRole="button"
            accessibilityLabel={`Title: ${suggestedTitle}. Edit`}
            hitSlop={6}
          >
            <Row align="center" style={{ gap: space.sm }}>
              <Text variant="caption" tone="muted">Title</Text>
              <Text variant="small" numberOfLines={1} style={{ flex: 1 }}>{suggestedTitle}</Text>
              <Text variant="caption" tone="accent" style={{ fontWeight: '700' }}>Edit</Text>
            </Row>
          </Pressable>
        )}
      </View>

      {/* Insurance and the licence are paperwork: no parts, nothing on the schedule. */}
      {paperwork ? null : (
        <>
      {/* The bill. Each line says what it counts as on the schedule. */}
      <View style={{ gap: space.sm }}>
        <Row justify="space-between" align="center">
          <Label>PARTS &amp; LABOUR</Label>
          {linesTotal > 0 ? (
            <Text variant="caption" tone="secondary">
              {formatMoney(Math.round(linesTotal))}
            </Text>
          ) : null}
        </Row>
        {aiLines > 0 ? (
          <Text variant="caption" tone="secondary">
            Lines marked with a sparkle were read by AI. The green chip is what each counts as —
            tap a line to change it.
          </Text>
        ) : null}

        {lines.length > 0 ? (
          <Surface padded={false}>
            {lines.map((line, index) => {
              const open = openLine === line.id;
              const parts = line.itemKey ? partFor(line.itemKey, vehicle.kind, vehicle.fuelType) : null;
              const part = describePart(line);
              const total = (Number.parseFloat(line.qtyText) || 1) * (parseAmount(line.priceText) ?? 0);
              const counts = line.itemKey ? titleOf(line.itemKey) : null;
              return (
                <View key={line.id}>
                  {index > 0 ? <Divider style={{ marginHorizontal: space.lg }} /> : null}
                  <Pressable
                    onPress={() => setOpenLine(open ? null : line.id)}
                    accessibilityRole="button"
                    accessibilityState={{ expanded: open }}
                    style={({ pressed }) => ({
                      paddingHorizontal: space.lg,
                      paddingVertical: space.md,
                      gap: 6,
                      opacity: pressed ? 0.75 : 1,
                    })}
                  >
                    <Row align="center" style={{ gap: space.sm }}>
                      {line.fromAi ? <Ionicons name="sparkles" size={13} color={colors.accent} /> : null}
                      <Text variant="body" numberOfLines={1} style={{ flex: 1 }}>
                        {line.name || 'New line'}
                      </Text>
                      <Text variant="small" tone="secondary">
                        {total > 0 ? formatMoney(Math.round(total)) : ''}
                      </Text>
                      <Ionicons
                        name={open ? 'chevron-up' : 'chevron-down'}
                        size={14}
                        color={colors.inkMuted}
                      />
                    </Row>
                    <Row align="center" style={{ gap: space.sm, flexWrap: 'wrap' }}>
                      <View
                        style={{
                          flexDirection: 'row',
                          alignItems: 'center',
                          gap: 4,
                          paddingHorizontal: space.sm,
                          paddingVertical: 3,
                          borderRadius: radius.pill,
                          backgroundColor: counts ? colors.completedSoft : colors.surfaceSunken,
                        }}
                      >
                        <Ionicons
                          name={counts ? 'checkmark-circle' : 'remove-circle-outline'}
                          size={12}
                          color={counts ? colors.completed : colors.inkMuted}
                        />
                        <Text
                          variant="caption"
                          color={counts ? colors.completed : colors.inkSecondary}
                          style={{ fontWeight: '700' }}
                        >
                          {counts ?? 'Not on the schedule'}
                        </Text>
                      </View>
                      {part ? (
                        <Text variant="caption" tone="secondary">
                          {part}
                        </Text>
                      ) : null}
                      {canAddToSchedule(line) && adding?.lineId !== line.id && !paperwork ? (
                        <Pressable
                          onPress={() => startAdding(line)}
                          hitSlop={6}
                          accessibilityRole="button"
                          accessibilityLabel={`Add ${line.name} to the schedule`}
                          style={{
                            flexDirection: 'row',
                            alignItems: 'center',
                            gap: 3,
                            paddingHorizontal: space.sm,
                            paddingVertical: 3,
                            borderRadius: radius.pill,
                            borderWidth: 1,
                            borderColor: colors.accent,
                          }}
                        >
                          <Ionicons name="add" size={12} color={colors.accent} />
                          <Text variant="caption" color={colors.accent} style={{ fontWeight: '700' }}>
                            {line.suggestEveryKm ? `Add to schedule · every ${line.suggestEveryKm.toLocaleString()} ${unit}` : 'Add to schedule'}
                          </Text>
                        </Pressable>
                      ) : null}
                    </Row>
                  </Pressable>

                  {adding?.lineId === line.id && adding.from === 'line' ? addingForm(line) : null}

                  {open ? (
                    <View
                      style={{
                        paddingHorizontal: space.lg,
                        paddingBottom: space.lg,
                        gap: space.md,
                      }}
                    >
                      <Field
                        label="Item"
                        value={line.name}
                        onChangeText={(text) => renameLine(line, text)}
                        placeholder="e.g. Oil filter"
                        autoFocus={!line.name}
                      />
                      <Row gap={space.sm}>
                        <Field
                          label="Qty"
                          value={line.qtyText}
                          onChangeText={(text) => patchLine(line.id, { qtyText: text })}
                          keyboardType="decimal-pad"
                          style={{ flex: 1 }}
                        />
                        <Field
                          label="Price each"
                          value={line.priceText}
                          onChangeText={(text) => patchLine(line.id, { priceText: text })}
                          placeholder="0"
                          money
                          style={{ flex: 2 }}
                        />
                      </Row>
                      <PillSelect
                        label="Counts as"
                        options={[
                          { key: '', label: 'Not on the schedule' },
                          ...schedule.map((i) => ({ key: i.key, label: i.title })),
                          // A job the schedule does not know yet — a full
                          // service, a tune-up — becomes one, with its interval.
                          { key: NEW_SERVICE_KEY, label: '+ New service' },
                        ]}
                        selectedKey={line.itemKey}
                        onSelect={(key) =>
                          key === NEW_SERVICE_KEY
                            ? startAdding(line)
                            : (() => {
                            // Fill brand / grade from the line's name, but never over what was typed.
                            const found = key ? detectPart(key, vehicle.kind, vehicle.fuelType, line.name) : null;
                            patchLine(line.id, {
                              itemKey: key,
                              keyPicked: true,
                              brand: line.brand || found?.brand || '',
                              spec: line.spec || found?.spec || '',
                            });
                          })()
                        }
                      />
                      <Pressable
                        onPress={() => setLineMore(lineMore === line.id ? null : line.id)}
                        accessibilityRole="button"
                        accessibilityState={{ expanded: lineMore === line.id }}
                        hitSlop={6}
                      >
                        <Row align="center" style={{ gap: 4 }}>
                          <Text variant="caption" tone="accent" style={{ fontWeight: '700' }}>
                            {lineMore === line.id ? 'Fewer details' : 'More details'}
                          </Text>
                          <Text variant="caption" tone="muted" numberOfLines={1} style={{ flex: 1 }}>
                            {lineMore === line.id
                              ? ''
                              : ` · ${[KIND_OPTIONS.find((k) => k.key === line.kind)?.label, line.brand, line.spec].filter(Boolean).join(' · ')}`}
                          </Text>
                        </Row>
                      </Pressable>
                      {lineMore === line.id ? (
                        <PillSelect
                          label="Type"
                          options={KIND_OPTIONS}
                          selectedKey={line.kind}
                          onSelect={(key) => patchLine(line.id, { kind: key as LineKind })}
                          singleRow
                        />
                      ) : null}
                      {parts && lineMore === line.id ? (
                        <>
                          {parts.brands.length > 0 ? (
                            <View style={{ gap: space.sm }}>
                              <Field
                                label="Brand"
                                value={line.brand}
                                onChangeText={(text) => patchLine(line.id, { brand: text })}
                                placeholder="Tap one or type"
                              />
                              <SuggestionChips
                                options={parts.brands}
                                value={line.brand}
                                onChange={(text) => patchLine(line.id, { brand: text })}
                              />
                            </View>
                          ) : null}
                          <View style={{ gap: space.sm }}>
                            <Field
                              label={parts.specLabel}
                              value={line.spec}
                              onChangeText={(text) => patchLine(line.id, { spec: text })}
                              placeholder={parts.specPlaceholder}
                            />
                            <SuggestionChips
                              options={parts.specs}
                              value={line.spec}
                              onChange={(text) => patchLine(line.id, { spec: text })}
                            />
                          </View>
                        </>
                      ) : null}
                      <Row justify="space-between">
                        <Button
                          label="Remove line"
                          icon="trash-outline"
                          variant="ghost"
                          onPress={() => {
                            setLines((c) => c.filter((l) => l.id !== line.id));
                            setOpenLine(null);
                          }}
                        />
                        <Button label="Done" variant="secondary" onPress={() => setOpenLine(null)} />
                      </Row>
                    </View>
                  ) : null}
                </View>
              );
            })}
          </Surface>
        ) : null}
        <Button label="Add a line" icon="add" variant="secondary" onPress={addLine} />
      </View>

      {/* Work with no line of its own — a free tyre rotation, a checked brake. */}
      <View style={{ gap: space.sm }}>
        <Pressable
          onPress={() => setAlsoOpen((v) => !v)}
          accessibilityRole="button"
          accessibilityState={{ expanded: alsoShown }}
          hitSlop={6}
        >
          <Row justify="space-between" align="center">
            <Label>{`ALSO DONE OR CHECKED${alsoCount > 0 ? ` · ${alsoCount}` : ''}`}</Label>
            <Ionicons name={alsoShown ? 'chevron-up' : 'chevron-down'} size={16} color={colors.inkMuted} />
          </Row>
        </Pressable>
        {alsoShown ? (
        <>
        <Text variant="caption" tone="secondary">
          Tick anything that was done or checked without its own line on the bill. Green ones come
          from the lines above.
        </Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
          {[...schedule, { key: OTHER_KEY, title: otherLines.length ? `Other · ${otherLines.length}` : 'Other' }].map((item) => {
            if (item.key === OTHER_KEY) {
              const on = otherLines.length > 0;
              return (
                <Pressable
                  key={item.key}
                  onPress={() => setShowOther((v) => !v)}
                  accessibilityRole="button"
                  accessibilityState={{ expanded: showOther || on }}
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 5,
                    paddingVertical: 7,
                    paddingHorizontal: space.md,
                    borderRadius: radius.pill,
                    borderWidth: 1,
                    borderColor: on || showOther ? colors.accent : colors.hairline,
                    backgroundColor: on || showOther ? colors.accentSoft : colors.surface,
                  }}
                >
                  <Ionicons name="add-circle-outline" size={14} color={on || showOther ? colors.accent : colors.inkMuted} />
                  <Text
                    variant="small"
                    color={on || showOther ? colors.accent : colors.inkSecondary}
                    style={{ fontWeight: on ? '700' : '500' }}
                  >
                    {item.title}
                  </Text>
                </Pressable>
              );
            }
            const fromLine = lineKeys.has(item.key);
            const on = fromLine || extraKeys.includes(item.key);
            return (
              <Pressable
                key={item.key}
                onPress={() => toggleExtra(item.key)}
                disabled={fromLine}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: on, disabled: fromLine }}
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 5,
                  paddingVertical: 7,
                  paddingHorizontal: space.md,
                  borderRadius: radius.pill,
                  borderWidth: 1,
                  borderColor: on ? colors.completed : colors.hairline,
                  backgroundColor: on ? colors.completedSoft : colors.surface,
                }}
              >
                <Ionicons
                  name={on ? 'checkmark-circle' : 'ellipse-outline'}
                  size={14}
                  color={on ? colors.completed : colors.inkMuted}
                />
                <Text
                  variant="small"
                  color={on ? colors.completed : colors.inkSecondary}
                  style={{ fontWeight: on ? '700' : '500' }}
                >
                  {item.title}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {/* Bill lines that match nothing on the schedule, and anything else done. */}
        {showOther || otherLines.length > 0 ? (
          <Surface padded={false}>
            <View style={{ paddingHorizontal: space.lg, paddingTop: space.md, gap: 2 }}>
              <Text variant="bodyStrong">Other work</Text>
              <Text variant="caption" tone="secondary">
                {otherLines.length
                  ? 'On the bill but not on the schedule. Add one to the schedule to get reminded next time.'
                  : 'Something done that is not on the list — a wash, a bulb, a repair.'}
              </Text>
            </View>
            {otherLines.map((line) => {
              const total = (Number.parseFloat(line.qtyText) || 1) * (parseAmount(line.priceText) ?? 0);
              return (
                <View key={line.id}>
                  <Divider style={{ marginHorizontal: space.lg, marginTop: space.md }} />
                  <Row align="center" style={{ gap: space.sm, paddingHorizontal: space.lg, paddingTop: space.md }}>
                    {line.fromAi ? <Ionicons name="sparkles" size={13} color={colors.accent} /> : null}
                    <Text variant="body" numberOfLines={1} style={{ flex: 1 }}>
                      {line.name}
                    </Text>
                    {total > 0 ? (
                      <Text variant="small" tone="secondary">
                        {formatMoney(Math.round(total))}
                      </Text>
                    ) : null}
                    {adding?.lineId === line.id ? null : (
                      <Pressable
                        onPress={() => startAdding(line, 'other')}
                        hitSlop={6}
                        accessibilityRole="button"
                        accessibilityLabel={`Add ${line.name} to the schedule`}
                        style={{
                          flexDirection: 'row',
                          alignItems: 'center',
                          gap: 3,
                          paddingHorizontal: space.sm,
                          paddingVertical: 3,
                          borderRadius: radius.pill,
                          borderWidth: 1,
                          borderColor: colors.accent,
                        }}
                      >
                        <Ionicons name="add" size={12} color={colors.accent} />
                        <Text variant="caption" color={colors.accent} style={{ fontWeight: '700' }}>
                          Add to schedule
                        </Text>
                      </Pressable>
                    )}
                  </Row>
                  {adding?.lineId === line.id && adding.from === 'other' ? (
                    <View style={{ marginTop: space.md }}>{addingForm(line)}</View>
                  ) : null}
                </View>
              );
            })}
            <Divider style={{ marginHorizontal: space.lg, marginTop: space.md }} />
            <Row align="flex-end" style={{ gap: space.sm, padding: space.lg }}>
              <Field
                label="Something else done"
                value={otherName}
                onChangeText={setOtherName}
                placeholder="e.g. Full service, body wash"
                style={{ flex: 1 }}
              />
              <Button label="Add" icon="add" variant="secondary" onPress={addOther} disabled={!otherName.trim()} />
            </Row>
          </Surface>
        ) : null}
        </>
        ) : null}
      </View>

        </>
      )}

      <View style={{ gap: space.md }}>
        <Label>COST</Label>
        <AmountField
          label="Total paid"
          value={cost}
          onChangeText={setCost}
          currency={currency}
          hero={false}
          placeholder={linesTotal > 0 ? String(Math.round(linesTotal) / 100) : '0'}
        />
        <Field
          label="Garage or note (optional)"
          value={note}
          onChangeText={setNote}
          placeholder="e.g. Toyota agent, Wattala"
        />
      </View>

      {existing ? (
        <Button label="Delete this visit" icon="trash-outline" variant="danger" onPress={confirmDelete} />
      ) : null}
    </BottomSheet>
  );
}
