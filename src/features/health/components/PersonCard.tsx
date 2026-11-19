import { Ionicons } from '@expo/vector-icons';
import React from 'react';
import { Pressable, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Row, Text } from '~/shared/components/ui';
import { useTheme } from '~/shared/theme/ThemeProvider';
import { relationLabel, type HealthPerson } from '~/db/schema';
import { bodyReport, formatHeight, formatWaist } from '~/features/health/logic/bodyMeasures';

/**
 * The facts needed in a hurry, for whoever is selected in the strip above:
 *
 *    💧 B+   │  ↕ 5′8″  │  ⚖ 68 kg  │  ◔ 22.8
 *    Blood   │  Height  │  Weight   │  BMI
 *   (✓ A healthy weight for your height)          ✎ Edit
 *   ⚠ Allergic to: penicillin
 *
 * No name row: the people strip (or, for one person, the screen itself)
 * already says whose record this is. A missing fact says "Not set".
 */
export function PersonCard({
  person,
  weight,
  onPress,
}: {
  person: HealthPerson;
  /** The latest weight, from a home reading or a lab report. */
  weight: { value: number | null; unit: string | null } | undefined;
  onPress: () => void;
}) {
  const { colors, radius, shadow, space } = useTheme();
  const age = person.bornOn
    ? Math.floor((Date.now() - person.bornOn.getTime()) / (365.25 * 86_400_000))
    : null;
  const weightKg =
    weight?.value != null ? (/lb/i.test(weight.unit ?? '') ? weight.value * 0.453592 : weight.value) : null;
  const body = bodyReport({
    heightCm: person.heightCm ?? null,
    weightKg,
    waistCm: person.waistCm ?? null,
    age,
    sex: person.sex ?? null,
  });
  const bmi = body.bmi && !body.bmi.isChild ? body.bmi : null;
  const bmiTone =
    bmi?.who === 'healthy'
      ? { fg: colors.completed, bg: colors.completedSoft, line: 'A healthy weight for your height' }
      : bmi?.who === 'underweight'
        ? { fg: colors.pending, bg: colors.pendingSoft, line: 'A little light for your height' }
        : bmi?.who === 'overweight'
          ? { fg: colors.pending, bg: colors.pendingSoft, line: 'A little heavy for your height' }
          : bmi?.who === 'obese'
            ? { fg: colors.danger, bg: colors.dangerSoft, line: 'Heavy for your height — worth working on' }
            : null;

  const subtitle = [
    person.relation !== 'self' && relationLabel(person) !== person.name ? relationLabel(person) : null,
    age !== null ? `${age} years` : null,
    person.sex ? (person.sex === 'male' ? 'Male' : 'Female') : null,
  ]
    .filter(Boolean)
    .join(' · ');

  const tiles: { key: string; icon: keyof typeof Ionicons.glyphMap; tint: string; value: string | null; label: string; labelColor?: string }[] = [
    { key: 'blood', icon: 'water', tint: colors.accent, value: person.bloodGroup ?? null, label: 'Blood' },
    {
      key: 'height',
      icon: 'resize',
      tint: colors.accent,
      value: person.heightCm ? formatHeight(person.heightCm, person.lengthUnit) : null,
      label: 'Height',
    },
    {
      key: 'weight',
      icon: 'barbell',
      tint: colors.accent,
      value: weight?.value != null ? `${trim(weight.value)} ${weight.unit ?? 'kg'}` : null,
      label: 'Weight',
    },
    bmi && bmiTone
      ? { key: 'bmi', icon: 'speedometer', tint: bmiTone.fg, value: trim(bmi.value), label: 'BMI', labelColor: bmiTone.fg }
      : {
          key: 'waist',
          icon: 'ellipse-outline',
          tint: colors.accent,
          value: person.waistCm ? formatWaist(person.waistCm, person.lengthUnit) : null,
          label: 'Waist',
        },
  ];

  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${person.name}'s profile`}
      style={({ pressed }) => ({ opacity: pressed ? 0.9 : 1 })}
    >
      <LinearGradient
        colors={[colors.surface, colors.surface]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={{
          borderRadius: radius.lg,
          padding: space.md,
          gap: space.md,
          borderWidth: 1,
          borderColor: colors.hairline,
          ...shadow.card,
        }}
      >
        {/* One strip, hairlines between: four facts read left to right. */}
        <View style={{ flexDirection: 'row', paddingTop: space.xs }}>
          {tiles.map((t, index) => (
            <View
              key={t.key}
              style={{
                flex: 1,
                alignItems: 'center',
                gap: 2,
                paddingHorizontal: 2,
                borderLeftWidth: index === 0 ? 0 : 1,
                borderLeftColor: colors.hairline,
              }}
            >
              <Ionicons name={t.icon} size={14} color={t.tint} />
              <Text
                variant="figure"
                color={t.value ? t.labelColor : undefined}
                tone={t.value ? undefined : 'muted'}
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.7}
                style={{ fontVariant: ['tabular-nums'], fontSize: t.value ? 16 : 12 }}
              >
                {t.value ?? 'Not set'}
              </Text>
              <Text variant="caption" tone="secondary" numberOfLines={1} style={{ fontSize: 11 }}>
                {t.label}
              </Text>
            </View>
          ))}
        </View>

        {/* The BMI verdict in words, and the way to edit, on one line. */}
        <Row gap={space.sm} style={{ marginTop: -space.xs }}>
          {bmi && bmiTone ? (
            <Row
              gap={space.sm}
              style={{
                paddingHorizontal: space.sm + 2,
                paddingVertical: 4,
                borderRadius: radius.pill,
                backgroundColor: bmiTone.bg,
              }}
            >
              <Ionicons
                name={bmi.who === 'healthy' ? 'checkmark-circle' : 'alert-circle'}
                size={13}
                color={bmiTone.fg}
              />
              <Text variant="caption" numberOfLines={1} style={{ fontWeight: '700' }}>
                {bmiTone.line}
              </Text>
            </Row>
          ) : (
            <Text variant="caption" tone="secondary" numberOfLines={1}>
              {subtitle || 'Add age, height and blood group'}
            </Text>
          )}
          <View style={{ flex: 1 }} />
          <Row gap={4}>
            <Ionicons name="pencil" size={13} color={colors.accent} />
            <Text variant="caption" tone="accent" style={{ fontWeight: '700' }}>
              Edit
            </Text>
          </Row>
        </Row>

        {person.allergies ? (
          <Row
            gap={space.sm}
            style={{
              paddingHorizontal: space.md,
              paddingVertical: space.sm,
              borderRadius: radius.md,
              backgroundColor: colors.dangerSoft,
            }}
          >
            <Ionicons name="alert-circle" size={16} color={colors.danger} />
            <Text variant="small" numberOfLines={2} style={{ flex: 1 }}>
              <Text variant="small" style={{ fontWeight: '700' }}>
                {'Allergic to: '}
              </Text>
              {person.allergies}
            </Text>
          </Row>
        ) : null}
      </LinearGradient>
    </Pressable>
  );
}

function trim(n: number): string {
  return String(Number(n.toFixed(1)));
}
