import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import React, { useMemo, useState } from 'react';
import { Pressable, View } from 'react-native';
import { BottomSheet, Button, Divider, Label, Row, Surface, Text } from '~/shared/components/ui';
import { formatMoney } from '~/shared/lib/money';
import { useTheme } from '~/shared/theme/ThemeProvider';
import { dueLabel, likelyLines, type OpenNotice } from '~/features/bills/logic/billNotices';
import { selectOpenBillNotices, useAppActions, useAppSelector } from '~/store/useAppStore';

/** The glyph for what is owed — electricity, water, phone, anything else. */
export function billIcon(biller: string): keyof typeof Ionicons.glyphMap {
  if (/electric|ceb|leco/i.test(biller)) return 'flash-outline';
  if (/water|nwsdb/i.test(biller)) return 'water-outline';
  if (/phone|internet|broadband|mobile|dialog|slt/i.test(biller)) return 'wifi-outline';
  return 'document-text-outline';
}

type Palette = ReturnType<typeof useTheme>['colors'];

function toneOf(colors: Palette, open: Pick<OpenNotice, 'daysLeft'>) {
  if (open.daysLeft !== null && open.daysLeft < 0) return { fg: colors.danger, bg: colors.dangerSoft };
  if (open.daysLeft !== null && open.daysLeft <= 3) return { fg: colors.pending, bg: colors.pendingSoft };
  return { fg: colors.accent, bg: colors.accentSoft };
}

function useTone(open: Pick<OpenNotice, 'daysLeft'>) {
  const { colors } = useTheme();
  return toneOf(colors, open);
}

/** "Electricity bill" vs "Electricity bill" — saying it twice says nothing. */
function sameName(a: string, b: string): boolean {
  const key = (v: string) => v.toLowerCase().replace(/\bbill\b|[^a-z]/g, '');
  return key(a) === key(b) || (key(a).length > 2 && key(b).includes(key(a)));
}

/** "Nov bill" from "2026-11"; "from their reminder" without one. */
function billFor(period: string | null): string {
  if (!period) return 'from their reminder';
  const month = new Date(Number(period.slice(0, 4)), Number(period.slice(5, 7)) - 1, 1).toLocaleDateString('en-GB', { month: 'short' });
  return `${month} bill`;
}

function useLineName(lineId: string | null): string | null {
  const name = useAppSelector((s) => (lineId ? (s.subcategories.find((l) => l.id === lineId)?.name ?? null) : null));
  return name;
}

export function BillReminderRow({ item, onPress }: { item: OpenNotice; onPress: () => void }) {
  const { colors, space } = useTheme();
  const tone = useTone(item);
  const lineName = useLineName(item.lineId);
  const when = dueLabel(item);
  const title = lineName ?? item.notice.biller;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${title}, ${formatMoney(item.notice.amountMinor, { currency: item.notice.currency ?? undefined })}, ${when}`}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.md,
        paddingHorizontal: space.lg,
        paddingVertical: space.md,
        opacity: pressed ? 0.7 : 1,
      })}
    >
      <View
        style={{ width: 36, height: 36, borderRadius: 12, backgroundColor: tone.bg, alignItems: 'center', justifyContent: 'center' }}
      >
        <Ionicons name={billIcon(item.notice.biller)} size={19} color={tone.fg} />
      </View>
      <View style={{ flex: 1 }}>
        <Text variant="bodyStrong" numberOfLines={1}>
          {title}
        </Text>
        <Row gap={space.xs}>
          <Text variant="caption" color={tone.fg} style={{ fontWeight: '700' }}>
            {when}
          </Text>
          {lineName ? (
            <Text variant="caption" tone="muted" numberOfLines={1} style={{ flexShrink: 1 }}>
              · {sameName(item.notice.biller, lineName) ? billFor(item.notice.period) : item.notice.biller}
            </Text>
          ) : (
            <Text variant="caption" tone="muted" numberOfLines={1} style={{ flexShrink: 1 }}>
              · Pick its bill
            </Text>
          )}
        </Row>
      </View>
      <Text variant="figure" color={tone.fg === colors.accent ? colors.accent : undefined}>
        {formatMoney(item.notice.amountMinor, { currency: item.notice.currency ?? undefined, compact: true })}
      </Text>
      <Ionicons name="chevron-forward" size={15} color={colors.inkMuted} />
    </Pressable>
  );
}

/**
 * One reminder in full: what, how much, by when, which bill — and the two
 * things to do about it, pay it or hide it.
 */
export function BillNoticeSheet({ item, onClose }: { item: OpenNotice | null; onClose: () => void }) {
  const { colors, space, radius } = useTheme();
  const router = useRouter();
  const { dismissBillNotice, setBillNoticeLine } = useAppActions();
  const lines = useAppSelector((s) => s.subcategories);
  const categories = useAppSelector((s) => s.categories);
  const [picking, setPicking] = useState(false);
  const lineName = useLineName(item?.lineId ?? null);

  const biller = item?.notice.biller ?? '';
  const choices = useMemo(() => {
    const name = new Map(categories.map((c) => [c.id, c.name]));
    const all = lines
      .filter((l) => l.type !== 'income')
      .map((l) => ({ id: l.id, name: l.name, category: name.get(l.categoryId) ?? '' }))
      .sort((a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name));
    // The bills that fit the biller first — the answer is almost always there.
    const likely = new Set(likelyLines(biller, all.map((c) => ({ id: c.id, name: c.name, categoryName: c.category }))));
    return [...all.filter((c) => likely.has(c.id)), ...all.filter((c) => !likely.has(c.id))].map((c) => ({
      ...c,
      likely: likely.has(c.id),
    }));
  }, [lines, categories, biller]);
  const likelyCount = choices.filter((c) => c.likely).length;

  if (!item) return <BottomSheet visible={false} onClose={onClose}>{null}</BottomSheet>;
  const { notice } = item;
  const money = (minor: number) => formatMoney(minor, { currency: notice.currency ?? undefined, showDecimals: minor % 100 !== 0 });
  const close = () => {
    setPicking(false);
    onClose();
  };
  const forMonth = notice.period
    ? new Date(Number(notice.period.slice(0, 4)), Number(notice.period.slice(5, 7)) - 1, 1).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })
    : null;
  const dueDate = notice.dueOn
    ? new Date(Number(notice.dueOn.slice(0, 4)), Number(notice.dueOn.slice(5, 7)) - 1, Number(notice.dueOn.slice(8, 10))).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })
    : null;

  return (
    <BottomSheet
      visible
      onClose={close}
      title={notice.biller}
      eyebrow="BILL REMINDER"
      scroll
      icon={billIcon(notice.biller)}
      iconColor={colors.accent}
      footer={
        picking ? null : (
          <View style={{ gap: space.sm }}>
            <Button
              label={`Pay ${money(notice.amountMinor)}`}
              icon="card-outline"
              onPress={() => {
                close();
                router.push({
                  pathname: '/transaction/new',
                  params: {
                    amount: String(notice.amountMinor),
                    ...(item.lineId ? { subcategoryId: item.lineId } : {}),
                  },
                });
              }}
            />
            <Button
              label="Already paid · hide it"
              variant="secondary"
              icon="eye-off-outline"
              onPress={() => {
                dismissBillNotice(notice.id);
                close();
              }}
            />
          </View>
        )
      }
    >
      {picking ? (
        <View style={{ gap: space.xs }}>
          <Text variant="small" tone="muted">
            Which bill is this? Later reminders from this account will go to the same one.
          </Text>
          {choices.map((line, index) => (
            <React.Fragment key={line.id}>
            {index === 0 && likelyCount > 0 ? <Label>LIKELY</Label> : null}
            {index === likelyCount && likelyCount > 0 ? <Label style={{ marginTop: space.sm }}>ALL BILLS</Label> : null}
            <Pressable
              onPress={() => {
                setBillNoticeLine(notice.id, line.id);
                setPicking(false);
              }}
              accessibilityRole="button"
              accessibilityLabel={`${line.name}, ${line.category}`}
              style={({ pressed }) => ({
                paddingVertical: space.sm,
                paddingHorizontal: space.sm,
                borderRadius: radius.sm,
                backgroundColor: line.id === item.lineId ? colors.accentSoft : pressed ? colors.surfaceSunken : 'transparent',
              })}
            >
              <Text variant="body">{line.name}</Text>
              <Text variant="small" tone="muted">
                {line.category}
              </Text>
            </Pressable>
            </React.Fragment>
          ))}
        </View>
      ) : (
        <View style={{ gap: space.md }}>
          <View style={{ gap: 2 }}>
            <Text variant="caption" tone="secondary">
              {item.daysLeft !== null && item.daysLeft < 0 ? 'Was due' : 'To pay'}
            </Text>
            <Text variant="display" style={{ fontVariant: ['tabular-nums'] }}>
              {money(notice.amountMinor)}
            </Text>
            <Text variant="bodyStrong" color={toneOf(colors, item).fg}>
              {dueLabel(item)}
            </Text>
          </View>
          <Surface style={{ gap: space.sm }}>
            {dueDate ? <Detail label="Pay by" value={dueDate} /> : null}
            {forMonth ? <Detail label="Bill for" value={forMonth} /> : null}
            {notice.accountNumber ? <Detail label="Account" value={notice.accountNumber} /> : null}
            <Pressable
              onPress={() => setPicking(true)}
              accessibilityRole="button"
              accessibilityLabel={lineName ? `Bill line ${lineName}, change` : 'Pick which bill this is'}
            >
              <Row justify="space-between" align="center">
                <Text variant="small" tone="muted">
                  Your bill
                </Text>
                <Row gap={space.xs} align="center">
                  <Text variant="bodyStrong" color={lineName ? colors.ink : colors.accent}>
                    {lineName ?? 'Pick which bill'}
                  </Text>
                  <Text variant="small" color={colors.accent}>
                    {lineName ? 'Change' : ''}
                  </Text>
                  <Ionicons name="chevron-forward" size={14} color={colors.accent} />
                </Row>
              </Row>
            </Pressable>
          </Surface>
          {item.lineId ? (
            <Button
              label="Open the bill"
              variant="secondary"
              icon="open-outline"
              onPress={() => {
                close();
                router.push(`/subcategory/${item.lineId}`);
              }}
            />
          ) : null}
        </View>
      )}
    </BottomSheet>
  );
}

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <Row justify="space-between" align="center">
      <Text variant="small" tone="muted">
        {label}
      </Text>
      <Text variant="bodyStrong">{value}</Text>
    </Row>
  );
}

/**
 * The reminder on the bill's own screen: "CEB says LKR 9,583.81 · due 16 Dec".
 */
export function BillNoticeBanner({ lineId }: { lineId: string }) {
  const { space } = useTheme();
  const item = useAppSelector((s) => selectOpenBillNotices(s).find((o) => o.lineId === lineId) ?? null);
  const [open, setOpen] = useState(false);
  if (!item) return null;
  return (
    <>
      <BillNoticeBannerBody item={item} onPress={() => setOpen(true)} space={space.md} />
      <BillNoticeSheet item={open ? item : null} onClose={() => setOpen(false)} />
    </>
  );
}

function BillNoticeBannerBody({ item, onPress, space }: { item: OpenNotice; onPress: () => void; space: number }) {
  const { colors } = useTheme();
  const lineName = useLineName(item.lineId);
  const tone = useTone(item);
  const amount = formatMoney(item.notice.amountMinor, {
    currency: item.notice.currency ?? undefined,
    showDecimals: item.notice.amountMinor % 100 !== 0,
  });
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${item.notice.biller} says ${amount}, ${dueLabel(item)}`}
    >
      <Surface style={{ gap: 4, borderWidth: 1, borderColor: tone.fg, backgroundColor: tone.bg }}>
        <Row gap={space / 2} align="center">
          <Ionicons name="notifications-outline" size={16} color={tone.fg} />
          <Text variant="bodyStrong" color={tone.fg} style={{ flex: 1 }}>
            {`${sameName(item.notice.biller, lineName ?? '') ? 'Bill' : item.notice.biller} says ${amount}`}
          </Text>
          <Ionicons name="chevron-forward" size={14} color={colors.inkMuted} />
        </Row>
        <Text variant="small" tone="secondary">
          {dueLabel(item)} · from their reminder message
        </Text>
      </Surface>
    </Pressable>
  );
}
