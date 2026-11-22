import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import React from 'react';
import { View } from 'react-native';
import { Divider, Label, Row, Surface, Text } from '~/shared/components/ui';
import { useTheme } from '~/shared/theme/ThemeProvider';
import { TOUR, type TourSlide } from '~/features/tour/logic/featureTour';
import { Reveal } from './ScrollReveal';

/**
 * What Dayly does, kept to what fits a glance: the main features as one
 * compact list (a name and one line each), and the add-ons as small chips —
 * they are switched on later, so a name is all anyone needs here.
 *
 * Someone who already uses Dayly sees what is NEW as the list instead, and
 * everything else as chips.
 */
export function FeatureList({ newFirst = false }: { newFirst?: boolean }) {
  const { space } = useTheme();
  const listed = newFirst ? TOUR.filter((s) => s.isNew) : TOUR.filter((s) => !s.addOn);
  const chips = newFirst ? TOUR.filter((s) => !s.isNew) : TOUR.filter((s) => s.addOn);

  return (
    <View style={{ gap: space.xl }}>
      <View style={{ gap: space.sm }}>
        <Reveal>
          <Label>{newFirst ? 'NEW' : 'WHAT IT DOES'}</Label>
        </Reveal>
        <Reveal>
          <Surface padded={false} style={{ overflow: 'hidden' }}>
            {listed.map((slide, i) => (
              <View key={slide.key}>
                {i > 0 ? <Divider /> : null}
                <FeatureRow slide={slide} />
              </View>
            ))}
          </Surface>
        </Reveal>
      </View>

      {chips.length > 0 ? (
        <View style={{ gap: space.sm }}>
          <Reveal>
            <Label>{newFirst ? 'ALSO IN DAYLY' : 'ADD-ONS YOU CAN SWITCH ON'}</Label>
          </Reveal>
          <Reveal>
            <Row gap={space.sm} style={{ flexWrap: 'wrap' }}>
              {chips.map((slide) => (
                <FeatureChip key={slide.key} slide={slide} />
              ))}
            </Row>
          </Reveal>
        </View>
      ) : null}
    </View>
  );
}

function Tile({ slide, size }: { slide: TourSlide; size: number }) {
  const { colors, radius } = useTheme();
  const icon = slide.icon as keyof typeof Ionicons.glyphMap;
  const glyph = Math.round(size * 0.5);
  return slide.ai ? (
    <LinearGradient
      colors={[colors.gradientStart, colors.gradientEnd]}
      start={{ x: 0, y: 0 }}
      end={{ x: 1, y: 1 }}
      style={{ width: size, height: size, borderRadius: size > 30 ? radius.md : radius.sm, alignItems: 'center', justifyContent: 'center' }}
    >
      <Ionicons name={icon} size={glyph} color="#FFFFFF" />
    </LinearGradient>
  ) : (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: size > 30 ? radius.md : radius.sm,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: `${slide.color}22`,
      }}
    >
      <Ionicons name={icon} size={glyph} color={slide.color} />
    </View>
  );
}

function FeatureRow({ slide }: { slide: TourSlide }) {
  const { colors, space } = useTheme();
  return (
    <View
      style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.lg, paddingVertical: space.md }}
      accessible
      accessibilityLabel={`${slide.title}${slide.ai ? ', uses AI if you allow it' : ''}. ${slide.line}`}
    >
      <Tile slide={slide} size={38} />
      <View style={{ flex: 1, gap: 2 }}>
        <Row gap={6} style={{ alignItems: 'center' }}>
          <Text variant="bodyStrong" numberOfLines={1} style={{ flexShrink: 1 }}>
            {slide.title}
          </Text>
          {slide.ai ? <Ionicons name="sparkles" size={12} color={colors.gradientStart} /> : null}
        </Row>
        <Text variant="caption" tone="secondary" numberOfLines={2}>
          {slide.line}
        </Text>
      </View>
    </View>
  );
}

function FeatureChip({ slide }: { slide: TourSlide }) {
  const { colors, radius, space } = useTheme();
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        paddingLeft: 4,
        paddingRight: space.md,
        paddingVertical: 4,
        borderRadius: radius.pill,
        backgroundColor: colors.surface,
        borderWidth: 1,
        borderColor: colors.hairline,
      }}
      accessible
      accessibilityLabel={`${slide.title}${slide.ai ? ', uses AI if you allow it' : ''}. ${slide.line}`}
    >
      <Tile slide={slide} size={24} />
      <Text variant="small" style={{ fontWeight: '600' }}>
        {slide.title}
      </Text>
      {slide.ai ? <Ionicons name="sparkles" size={11} color={colors.gradientStart} /> : null}
    </View>
  );
}
